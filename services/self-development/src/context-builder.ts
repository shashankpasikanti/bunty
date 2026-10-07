import { createHash } from "node:crypto";
import { createBuntyId, type BuntyId } from "../../../packages/contracts/src/ids.js";
import { estimateContextTokens } from "../../../packages/context/src/index.js";
import { protectedMatch } from "./protected-boundary.js";
import { keywordsOf, type RepoFileEntry, type RepositoryIndex } from "./repo-index.js";
import { inScope, type WorkOrder } from "./work-order.js";

export interface ContextLimits {
  readonly maxFiles: number;
  readonly maxTokens: number;
  readonly maxDocs: number;
  readonly minScore: number;
}

export const DEFAULT_CONTEXT_LIMITS: ContextLimits = { maxFiles: 8, maxTokens: 24_000, maxDocs: 2, minScore: 3 };

export type ContextRole = "EDITABLE" | "READ_ONLY_DEPENDENCY" | "READ_ONLY_TEST" | "REFERENCE_DOC";

export interface SelectedContextFile {
  readonly path: string;
  readonly role: ContextRole;
  readonly why: string;
  readonly score: number;
  readonly tokens: number;
}

export interface RejectedContextFile {
  readonly path: string;
  readonly why: string;
}

export interface ContextRecord {
  readonly CONTEXT_ID: BuntyId<"CTX">;
  readonly WORK_ID: BuntyId<"WORK">;
  readonly REVISION: string;
  readonly INDEX_HASH: string;
  readonly QUERY_TERMS: readonly string[];
  readonly FILES_SELECTED: readonly SelectedContextFile[];
  readonly FILES_REJECTED: readonly RejectedContextFile[];
  readonly TOKEN_ESTIMATE: number;
  readonly LIMITS: ContextLimits;
}

const splitIdentifier = (value: string): string[] =>
  value
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((part) => part.length >= 3);

function relevance(file: RepoFileEntry, terms: ReadonlySet<string>): { score: number; hits: string[] } {
  const hits = new Set<string>();
  let score = 0;
  for (const part of splitIdentifier(file.path)) if (terms.has(part)) { score += 4; hits.add(part); }
  for (const name of file.exports) for (const part of splitIdentifier(name)) if (terms.has(part)) { score += 2; hits.add(part); }
  return { score, hits: [...hits].sort() };
}

/**
 * Builds the bounded context for one work order from the repository index.
 * Every candidate that is considered and not selected is listed with the reason it was rejected.
 */
export function buildContextRecord(index: RepositoryIndex, order: WorkOrder, readFile: (path: string) => string | undefined, limits: ContextLimits = DEFAULT_CONTEXT_LIMITS, closure?: ReadonlyMap<string, string>): ContextRecord {
  const terms = new Set(keywordsOf([order.GOAL, ...order.ACCEPTANCE_CRITERIA, ...order.TEST_REQUIREMENTS].join(" "), 40).flatMap(splitIdentifier));
  const selected: SelectedContextFile[] = [];
  const rejected: RejectedContextFile[] = [];
  let tokens = 0;
  const byPath = new Map(index.files.map((file) => [file.path, file]));

  const trySelect = (path: string, role: ContextRole, why: string, score: number): void => {
    if (selected.some((item) => item.path === path)) return;
    if (selected.length >= limits.maxFiles) {
      rejected.push({ path, why: `file cap of ${limits.maxFiles} reached` });
      return;
    }
    const content = readFile(path);
    if (content === undefined) {
      rejected.push({ path, why: "not readable at the indexed revision" });
      return;
    }
    const cost = estimateContextTokens(content);
    if (tokens + cost > limits.maxTokens) {
      rejected.push({ path, why: `token budget exceeded (${tokens + cost} > ${limits.maxTokens})` });
      return;
    }
    tokens += cost;
    selected.push({ path, role, why, score, tokens: cost });
  };

  const scored = index.files
    .filter((file) => file.kind === "SOURCE" || file.kind === "TEST")
    .map((file) => ({ file, ...relevance(file, terms), scoped: inScope(order, file.path) }))
    .filter((item) => item.scoped || item.score >= limits.minScore)
    .sort((a, b) => Number(b.scoped) - Number(a.scoped) || b.score - a.score || a.file.path.localeCompare(b.file.path));

  for (const item of scored) {
    const path = item.file.path;
    const protectedReason = protectedMatch(path, closure);
    if (item.scoped && protectedReason === undefined) {
      trySelect(path, "EDITABLE", `inside ALLOWED_SCOPE${item.hits.length ? `; matches ${item.hits.join(", ")}` : ""}`, item.score + 10);
      continue;
    }
    if (protectedReason) rejected.push({ path, why: `protected (${protectedReason.category}): ${protectedReason.reason}` });
    else if (order.PROHIBITED_SCOPE.some((entry) => path === entry || path.startsWith(entry))) rejected.push({ path, why: "inside PROHIBITED_SCOPE" });
    else rejected.push({ path, why: `outside ALLOWED_SCOPE (relevance ${item.score}: ${item.hits.join(", ")})` });
  }

  for (const editable of selected.filter((item) => item.role === "EDITABLE")) {
    for (const dependency of byPath.get(editable.path)?.imports ?? []) {
      if (!inScope(order, dependency)) trySelect(dependency, "READ_ONLY_DEPENDENCY", `imported by ${editable.path}; read-only`, 0);
    }
    for (const test of index.testsBySource[editable.path] ?? []) {
      if (!inScope(order, test)) trySelect(test, "READ_ONLY_TEST", `existing test of ${editable.path}; read-only conventions`, 0);
    }
  }

  const docs = index.docs
    .map((doc) => ({ doc, score: doc.keywords.filter((word) => terms.has(word)).length }))
    .filter((item) => item.score >= 2)
    .sort((a, b) => b.score - a.score || a.doc.path.localeCompare(b.doc.path));
  for (const [position, item] of docs.entries()) {
    if (position >= limits.maxDocs) {
      rejected.push({ path: item.doc.path, why: `doc cap of ${limits.maxDocs} reached` });
      continue;
    }
    trySelect(item.doc.path, "REFERENCE_DOC", `documentation keywords match (${item.score})`, item.score);
  }

  const seed = createHash("sha256").update(JSON.stringify([order.WORK_ID, index.revision, selected.map((item) => item.path)])).digest("hex");
  return {
    CONTEXT_ID: createBuntyId("CTX", seed),
    WORK_ID: order.WORK_ID,
    REVISION: index.revision,
    INDEX_HASH: index.indexHash,
    QUERY_TERMS: [...terms].sort(),
    FILES_SELECTED: selected,
    FILES_REJECTED: rejected.sort((a, b) => a.path.localeCompare(b.path)),
    TOKEN_ESTIMATE: tokens,
    LIMITS: limits,
  };
}

/** The executor receives the work order as a goal plus restrictions; the context record names the files it should read first. */
export function executorGoalFor(order: WorkOrder, context: ContextRecord): { readonly goal: string; readonly restrictions: readonly string[] } {
  const editable = context.FILES_SELECTED.filter((item) => item.role === "EDITABLE").map((item) => item.path);
  const readOnly = context.FILES_SELECTED.filter((item) => item.role !== "EDITABLE").map((item) => item.path);
  const goal = [
    order.GOAL,
    "",
    "Acceptance criteria:",
    ...order.ACCEPTANCE_CRITERIA.map((item, position) => `${position + 1}. ${item}`),
  ].join("\n");
  const restrictions = [
    `Only change files inside: ${order.ALLOWED_SCOPE.join(", ")}`,
    `Create or change exactly these paths and no others (entries ending in / are directories): ${order.ALLOWED_SCOPE.join(", ")}. Any other path, rename or deletion is rejected automatically before it is applied.`,
    `Test names must include: ${order.TEST_REQUIREMENTS.join("; ")}`,
    ...(order.PROHIBITED_SCOPE.length ? [`Never change: ${order.PROHIBITED_SCOPE.join(", ")}`] : []),
    `Change at most ${order.MAX_FILES} files.`,
    ...(editable.length ? [`Start with: ${editable.join(", ")}`] : []),
    ...(readOnly.length ? [`Read-only context: ${readOnly.join(", ")}`] : []),
    "Do not modify, delete or weaken existing tests; add new tests for new behaviour.",
    "Do not touch security, authentication, approval, audit, secrets, configuration or frozen files.",
  ];
  return { goal, restrictions };
}
