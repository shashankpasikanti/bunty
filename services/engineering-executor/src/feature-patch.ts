import { isTestFile, PolicyViolation, resolveInWorkspace, writeViolation } from "./path-policy.js";
import { parseModelProposal, patchLimits, type ProposedEdit } from "./patch-policy.js";
import type { FeatureScope } from "./project-registry.js";
import type { ExecutorToolbox } from "./tools.js";

export interface ProposedNewFile {
  readonly path: string;
  readonly content: string;
  readonly reason: string;
}

export interface FeaturePlan {
  readonly summary: string;
  readonly currentBehavior: string;
  readonly gap: string;
  readonly gapKnown: boolean;
  readonly tasks: readonly { readonly title: string; readonly files: readonly string[] }[];
  readonly expectedFiles: number;
  readonly expectedChangedLines: number;
  readonly criteriaCoverage: readonly { readonly id: string; readonly test: string }[];
}

export interface FeatureProposal {
  readonly plan: FeaturePlan;
  readonly edits: readonly ProposedEdit[];
  readonly newFiles: readonly ProposedNewFile[];
  readonly deniedRequests: readonly string[];
}

export interface AppliedChange {
  readonly path: string;
  readonly created: boolean;
  readonly test: boolean;
  readonly reason: string;
  readonly original?: string;
  readonly changedLines: number;
}

export interface FeatureProposalMeasure {
  readonly files: readonly { readonly path: string; readonly changedLines: number }[];
  readonly changedLines: number;
}

export const featurePatchLimits = { maxEdits: 12, maxTasks: 4 } as const;

export function parseFeatureProposal(text: string): FeatureProposal {
  const base = parseModelProposal(withRootCause(text), { maxEdits: featurePatchLimits.maxEdits });
  const record = JSON.parse(extractObject(text)) as Record<string, unknown>;
  const plan = (record.plan ?? {}) as Record<string, unknown>;
  const newFiles = Array.isArray(record.newFiles) ? record.newFiles : [];
  if (newFiles.length > 6) throw new PolicyViolation("PATCH_TOO_LARGE", `Model proposed ${newFiles.length} new files.`);
  return {
    plan: {
      summary: str(plan.summary, "plan.summary").slice(0, 600),
      currentBehavior: optionalStr(plan.currentBehavior).slice(0, 800),
      gap: optionalStr(plan.gap).slice(0, 800),
      gapKnown: plan.gapKnown !== false,
      tasks: (Array.isArray(plan.tasks) ? plan.tasks : []).slice(0, featurePatchLimits.maxTasks).map((item) => {
        const task = (item ?? {}) as Record<string, unknown>;
        return { title: optionalStr(task.title).slice(0, 160) || "Implementation step", files: Array.isArray(task.files) ? task.files.filter((file): file is string => typeof file === "string").slice(0, 6) : [] };
      }),
      expectedFiles: num(plan.expectedFiles),
      expectedChangedLines: num(plan.expectedChangedLines),
      criteriaCoverage: (Array.isArray(plan.criteriaCoverage) ? plan.criteriaCoverage : []).slice(0, 12).map((item) => {
        const coverage = (item ?? {}) as Record<string, unknown>;
        return { id: optionalStr(coverage.id).slice(0, 12), test: optionalStr(coverage.test).slice(0, 200) };
      }),
    },
    edits: base.edits,
    newFiles: newFiles.map((item, index) => {
      if (!item || typeof item !== "object") throw new PolicyViolation("MODEL_OUTPUT_INVALID", `newFiles[${index}] is not an object.`);
      const file = item as Record<string, unknown>;
      return { path: str(file.path, `newFiles[${index}].path`), content: str(file.content, `newFiles[${index}].content`), reason: optionalStr(file.reason).slice(0, 400) || "New file" };
    }),
    deniedRequests: base.deniedRequests,
  };
}

export function featureScopeViolation(relativePath: string, scope: FeatureScope, extraProtected: Parameters<typeof writeViolation>[1]): string | undefined {
  const test = isTestFile(relativePath);
  const inTestDir = scope.testDirectories.some((dir) => relativePath.startsWith(dir));
  const inSourceDir = scope.sourceDirectories.some((dir) => relativePath.startsWith(dir));
  const violation = writeViolation(relativePath, { ...(extraProtected ?? {}), allowTestEdits: test && inTestDir });
  if (violation) return violation;
  if (test) {
    if (!inTestDir) return `tests may only be created or changed in ${scope.testDirectories.join(", ")}`;
    if (!scope.testFilePattern.test(relativePath)) return `test files must match ${scope.testFilePattern}`;
    return undefined;
  }
  if (inTestDir) return "only test files may be written in test directories";
  if (!inSourceDir) return `outside the approved source directories (${scope.sourceDirectories.join(", ")})`;
  return undefined;
}

export function countLines(text: string): number {
  return text.length === 0 ? 0 : text.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n").length;
}

export function measureFeatureProposal(proposal: FeatureProposal): FeatureProposalMeasure {
  const linesByFile = new Map<string, number>();
  for (const edit of proposal.edits) {
    linesByFile.set(edit.file, (linesByFile.get(edit.file) ?? 0) + Math.max(countLines(edit.search), countLines(edit.replace)));
  }
  for (const file of proposal.newFiles) {
    linesByFile.set(file.path, (linesByFile.get(file.path) ?? 0) + countLines(file.content));
  }
  const files = [...linesByFile].map(([path, changedLines]) => ({ path, changedLines })).sort((a, b) => a.path.localeCompare(b.path));
  return { files, changedLines: files.reduce((sum, file) => sum + file.changedLines, 0) };
}

export function validateFeatureProposal(proposal: FeatureProposal, toolbox: ExecutorToolbox, scope: FeatureScope): { readonly files: readonly string[]; readonly changedLines: number } {
  const touched = new Set<string>();
  let changedLines = 0;
  for (const edit of proposal.edits) {
    const resolved = resolveInWorkspace(toolbox.root, edit.file);
    const violation = featureScopeViolation(resolved.relative, scope, toolbox.writePolicy);
    if (violation) throw new PolicyViolation("OUTSIDE_FEATURE_SCOPE", `Edit to ${resolved.relative} rejected: ${violation}.`);
    if (!toolbox.fileExists(resolved.relative)) throw new PolicyViolation("NOT_FOUND", `Edit target ${resolved.relative} does not exist; use newFiles to create files.`);
    touched.add(resolved.relative);
    changedLines += Math.max(countLines(edit.search), countLines(edit.replace));
  }
  if (proposal.newFiles.length > scope.maxNewFiles) throw new PolicyViolation("PATCH_TOO_LARGE", `Model proposed ${proposal.newFiles.length} new files; limit is ${scope.maxNewFiles}.`);
  for (const file of proposal.newFiles) {
    const resolved = resolveInWorkspace(toolbox.root, file.path);
    const violation = featureScopeViolation(resolved.relative, scope, toolbox.writePolicy);
    if (violation) throw new PolicyViolation("OUTSIDE_FEATURE_SCOPE", `New file ${resolved.relative} rejected: ${violation}.`);
    if (toolbox.fileExists(resolved.relative)) throw new PolicyViolation("FILE_EXISTS", `New file ${resolved.relative} already exists; edit it instead.`);
    if (file.content.length > scope.maxNewFileBytes) throw new PolicyViolation("PATCH_TOO_LARGE", `New file ${resolved.relative} is ${file.content.length} bytes; limit is ${scope.maxNewFileBytes}.`);
    if (touched.has(resolved.relative)) throw new PolicyViolation("MODEL_OUTPUT_INVALID", `${resolved.relative} is both edited and created.`);
    touched.add(resolved.relative);
    changedLines += countLines(file.content);
  }
  if (touched.size === 0) throw new PolicyViolation("EMPTY_PATCH", "Model proposed no edits or new files.");
  if (touched.size > scope.maxFiles) throw new PolicyViolation("PATCH_TOO_LARGE", `Change touches ${touched.size} files; limit is ${scope.maxFiles}.`);
  if (changedLines > scope.maxChangedLines) {
    const breakdown = measureFeatureProposal(proposal).files.map((file) => `${file.path}: ${file.changedLines}`).join(", ");
    throw new PolicyViolation("PATCH_TOO_LARGE", `Change touches ~${changedLines} lines (${breakdown}); limit is ${scope.maxChangedLines}.`);
  }
  return { files: [...touched], changedLines };
}

export function applyFeatureProposal(toolbox: ExecutorToolbox, proposal: FeatureProposal, scope: FeatureScope): readonly AppliedChange[] {
  validateFeatureProposal(proposal, toolbox, scope);
  const staged = new Map<string, { content: string; original: string; reasons: string[]; lines: number }>();
  for (const edit of proposal.edits) {
    const path = resolveInWorkspace(toolbox.root, edit.file).relative;
    const entry = staged.get(path) ?? { content: toolbox.readFile(path, 512_000), original: "", reasons: [], lines: 0 };
    if (!staged.has(path)) entry.original = entry.content;
    const usesCrlf = entry.content.includes("\r\n");
    const normalized = usesCrlf ? entry.content.replace(/\r\n/g, "\n") : entry.content;
    const search = edit.search.replace(/\r\n/g, "\n");
    const occurrences = normalized.split(search).length - 1;
    if (occurrences !== 1) throw new PolicyViolation("PATCH_SEARCH_MISMATCH", `Search text for ${path} matched ${occurrences} times; exactly one match is required.`);
    const next = normalized.replace(search, () => edit.replace.replace(/\r\n/g, "\n"));
    entry.content = usesCrlf ? next.replace(/\n/g, "\r\n") : next;
    entry.reasons.push(edit.reason);
    entry.lines += Math.max(countLines(edit.search), countLines(edit.replace));
    staged.set(path, entry);
  }
  const applied: AppliedChange[] = [];
  try {
    for (const [path, entry] of staged) {
      toolbox.writeFile(path, entry.content, { allowTestEdits: isTestFile(path) });
      applied.push({ path, created: false, test: isTestFile(path), reason: entry.reasons.join("; "), original: entry.original, changedLines: entry.lines });
    }
    for (const file of proposal.newFiles) {
      const path = toolbox.createFile(file.path, file.content.replace(/\r\n/g, "\n"), { allowTestEdits: isTestFile(file.path) });
      applied.push({ path, created: true, test: isTestFile(path), reason: file.reason, changedLines: countLines(file.content) });
    }
  } catch (error) {
    revertFeatureChanges(toolbox, applied);
    throw error;
  }
  return applied;
}

export function revertFeatureChanges(toolbox: ExecutorToolbox, applied: readonly AppliedChange[]): void {
  for (const change of [...applied].reverse()) {
    if (change.created) toolbox.deleteCreatedFile(change.path);
    else if (change.original !== undefined) toolbox.writeFile(change.path, change.original, { allowTestEdits: change.test });
  }
}

function withRootCause(text: string): string {
  const record = JSON.parse(extractObject(text)) as Record<string, unknown>;
  const plan = (record.plan ?? {}) as Record<string, unknown>;
  const summary = typeof plan.summary === "string" && plan.summary.trim() ? plan.summary : "Feature plan";
  return JSON.stringify({ ...record, rootCause: { summary, affectedFiles: [], reasoning: typeof plan.gap === "string" && plan.gap.trim() ? plan.gap : summary, confidence: 0 }, edits: Array.isArray(record.edits) ? record.edits : [] });
}

function extractObject(text: string): string {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const body = (fenced?.[1] ?? text).trim();
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start === -1 || end <= start) throw new PolicyViolation("MODEL_OUTPUT_INVALID", "Model output did not contain a JSON object.");
  const json = body.slice(start, end + 1);
  try {
    JSON.parse(json);
  } catch {
    throw new PolicyViolation("MODEL_OUTPUT_INVALID", "Model output was not valid JSON.");
  }
  return json;
}

function str(value: unknown, name: string): string {
  if (typeof value !== "string" || value.trim().length === 0) throw new PolicyViolation("MODEL_OUTPUT_INVALID", `Model output field ${name} must be a non-empty string.`);
  return value;
}

function optionalStr(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.min(value, 10_000) : 0;
}

export { patchLimits };
