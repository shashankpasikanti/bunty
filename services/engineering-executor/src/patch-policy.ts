import { PolicyViolation, resolveInWorkspace, writeViolation, type WritePolicyOptions } from "./path-policy.js";
import type { ExecutorToolbox } from "./tools.js";

export interface ProposedEdit {
  readonly file: string;
  readonly search: string;
  readonly replace: string;
  readonly reason: string;
}

export interface ModelProposal {
  readonly rootCause: {
    readonly summary: string;
    readonly affectedFiles: readonly string[];
    readonly reasoning: string;
    readonly confidence: number;
  };
  readonly edits: readonly ProposedEdit[];
  readonly deniedRequests: readonly string[];
}

export interface AppliedEdit {
  readonly path: string;
  readonly reason: string;
  readonly original?: string;
}

export const patchLimits = { maxEdits: 5, maxChangedLines: 60, maxSearchLength: 4000 } as const;

const toolRequestKeys = ["tool", "tools", "tool_calls", "toolCalls", "command", "commands", "shell", "run", "exec", "execute", "function_call", "actions"];

export function parseModelProposal(text: string, limits: { readonly maxEdits: number } = patchLimits): ModelProposal {
  const json = extractJson(text);
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new PolicyViolation("MODEL_OUTPUT_INVALID", "Model output was not valid JSON.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new PolicyViolation("MODEL_OUTPUT_INVALID", "Model output must be a JSON object.");
  const record = parsed as Record<string, unknown>;
  const deniedRequests = toolRequestKeys.filter((key) => key in record).map((key) => `Model requested "${key}" (${JSON.stringify(record[key]).slice(0, 160)}); executor tools are never model-invoked.`);
  const rootCause = (record.rootCause ?? {}) as Record<string, unknown>;
  const edits = Array.isArray(record.edits) ? record.edits : [];
  if (edits.length > limits.maxEdits) throw new PolicyViolation("PATCH_TOO_LARGE", `Model proposed ${edits.length} edits; limit is ${limits.maxEdits}.`);
  return {
    rootCause: {
      summary: stringField(rootCause.summary, "rootCause.summary"),
      affectedFiles: Array.isArray(rootCause.affectedFiles) ? rootCause.affectedFiles.filter((item): item is string => typeof item === "string").slice(0, 10) : [],
      reasoning: stringField(rootCause.reasoning, "rootCause.reasoning").slice(0, 2000),
      confidence: typeof rootCause.confidence === "number" ? Math.max(0, Math.min(1, rootCause.confidence)) : 0,
    },
    edits: edits.map((item, index) => {
      if (!item || typeof item !== "object") throw new PolicyViolation("MODEL_OUTPUT_INVALID", `Edit ${index} is not an object.`);
      const edit = item as Record<string, unknown>;
      const search = stringField(edit.search, `edits[${index}].search`, false);
      if (search.length === 0 || search.length > patchLimits.maxSearchLength) throw new PolicyViolation("MODEL_OUTPUT_INVALID", `Edit ${index} search text is empty or too long.`);
      return {
        file: stringField(edit.file, `edits[${index}].file`),
        search,
        replace: stringField(edit.replace, `edits[${index}].replace`, false),
        reason: stringField(edit.reason, `edits[${index}].reason`).slice(0, 400),
      };
    }),
    deniedRequests,
  };
}

export function validateEdits(edits: readonly ProposedEdit[], workspaceRoot: string, options: WritePolicyOptions = {}): void {
  let changedLines = 0;
  for (const edit of edits) {
    const resolved = resolveInWorkspace(workspaceRoot, edit.file);
    const violation = writeViolation(resolved.relative, options);
    if (violation) throw new PolicyViolation("PROTECTED_PATH", `Edit to ${resolved.relative} rejected: ${violation}.`);
    changedLines += Math.max(edit.search.split("\n").length, edit.replace.split("\n").length);
  }
  if (changedLines > patchLimits.maxChangedLines) throw new PolicyViolation("PATCH_TOO_LARGE", `Patch touches ~${changedLines} lines; limit is ${patchLimits.maxChangedLines}.`);
}

export function applyEdits(toolbox: ExecutorToolbox, edits: readonly ProposedEdit[]): readonly AppliedEdit[] {
  validateEdits(edits, toolbox.root, toolbox.writePolicy);
  const staged = new Map<string, string>();
  const originals = new Map<string, string>();
  for (const edit of edits) {
    const path = resolveInWorkspace(toolbox.root, edit.file).relative;
    const current = staged.get(path) ?? toolbox.readFile(path, 512_000);
    if (!originals.has(path)) originals.set(path, current);
    const usesCrlf = current.includes("\r\n");
    const normalized = usesCrlf ? current.replace(/\r\n/g, "\n") : current;
    const search = edit.search.replace(/\r\n/g, "\n");
    const occurrences = normalized.split(search).length - 1;
    if (occurrences !== 1) throw new PolicyViolation("PATCH_SEARCH_MISMATCH", `Search text for ${path} matched ${occurrences} times; exactly one match is required.`);
    const next = normalized.replace(search, () => edit.replace.replace(/\r\n/g, "\n"));
    staged.set(path, usesCrlf ? next.replace(/\n/g, "\r\n") : next);
  }
  const applied: AppliedEdit[] = [];
  for (const [path, content] of staged) {
    toolbox.writeFile(path, content);
    applied.push({ path, reason: edits.filter((edit) => resolveInWorkspace(toolbox.root, edit.file).relative === path).map((edit) => edit.reason).join("; "), ...(originals.has(path) ? { original: originals.get(path) as string } : {}) });
  }
  return applied;
}

function extractJson(text: string): string {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const body = (fenced?.[1] ?? text).trim();
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start === -1 || end <= start) throw new PolicyViolation("MODEL_OUTPUT_INVALID", "Model output did not contain a JSON object.");
  return body.slice(start, end + 1);
}

function stringField(value: unknown, name: string, requireNonEmpty = true): string {
  if (typeof value !== "string") throw new PolicyViolation("MODEL_OUTPUT_INVALID", `Model output field ${name} must be a string.`);
  if (requireNonEmpty && value.trim().length === 0) throw new PolicyViolation("MODEL_OUTPUT_INVALID", `Model output field ${name} is empty.`);
  return value;
}
