import { createHash } from "node:crypto";
import { posix } from "node:path";
import { createBuntyId, type BuntyId } from "../../../packages/contracts/src/ids.js";
import { estimateContextTokens } from "../../../packages/context/src/index.js";
import type { CanonicalAcceptanceContract, CanonicalAcceptanceCriterion } from "../../engineering-executor/src/index.js";
import { acceptanceMode, classifyCriterion } from "./acceptance-evidence.js";
import { readAuthority, requiredDependencies } from "./dependency-context.js";
import { protectedMatch, type ProtectedCategory } from "./protected-boundary.js";
import type { ScopeGrant } from "./scope-authorization.js";
import { keywordsOf, type RepoFileEntry, type RepositoryIndex } from "./repo-index.js";
import { requirementIdentity } from "./test-identity.js";
import { inScope, type WorkOrder } from "./work-order.js";

export interface ContextLimits {
  readonly maxFiles: number;
  readonly maxTokens: number;
  readonly maxDocs: number;
  readonly minScore: number;
  /** Read-only pattern examples for approved files that do not exist yet. */
  readonly maxExamples?: number;
}

export const DEFAULT_CONTEXT_LIMITS: ContextLimits = { maxFiles: 8, maxTokens: 24_000, maxDocs: 2, minScore: 3, maxExamples: 4 };

/** Example modules larger than this are not representative patterns and would crowd the token budget. */
const MAX_EXAMPLE_BYTES = 16_000;

export type ContextRole = "EDITABLE" | "READ_ONLY_DEPENDENCY" | "READ_ONLY_TEST" | "REFERENCE_DOC" | "EXAMPLE_PATTERN";

export interface PackageStructure {
  readonly newFile: string;
  readonly directory: string;
  /** Existing files in the directory (names only, capped); no content is included. */
  readonly existingFiles: readonly string[];
}

export interface SelectedContextFile {
  readonly path: string;
  readonly role: ContextRole;
  readonly why: string;
  readonly score: number;
  readonly tokens: number;
  /** The work order builds on this file; without it the model call does not start (DEC-042). */
  readonly REQUIRED?: true;
  /** A write rule protects the file: it is context only and every write layer still rejects edits to it. */
  readonly PROTECTED_FROM_WRITE?: ProtectedCategory;
}

export interface RequiredDependencyStatus {
  readonly PATH: string;
  readonly SOURCE: "GOAL_REFERENCE";
  readonly PHRASE: string;
  readonly STATUS: "INCLUDED" | "MISSING";
  readonly REASON: string;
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
  readonly PACKAGE_STRUCTURE: readonly PackageStructure[];
  readonly TOKEN_ESTIMATE: number;
  readonly LIMITS: ContextLimits;
  /** Absent in context records written before DEC-042. */
  readonly REQUIRED_DEPENDENCIES?: readonly RequiredDependencyStatus[];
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

const isTestPath = (path: string): boolean => /\.test\.[cm]?[jt]sx?$/i.test(path);
const baseTerms = (path: string): string[] => splitIdentifier(posix.basename(path).replace(/\.test(?=\.)/i, "").replace(/\.[^.]+$/, ""));
const isContractPath = (path: string): boolean => /(^|\/)contracts?\/|(^|\/)types?\.[cm]?ts$/.test(path);

/**
 * "No implementation file exists yet" is not "no useful context exists". For every approved file that is absent at the
 * revision, selects a few read-only pattern examples: neighbouring utility-like modules (widening from the directory to the
 * package to name-related modules), one contract or type they import, and one test convention. Each selection states why.
 */
function selectNewFileExamples(
  index: RepositoryIndex,
  order: WorkOrder,
  limits: ContextLimits,
  closure: ReadonlyMap<string, string> | undefined,
  selected: SelectedContextFile[],
  rejected: RejectedContextFile[],
  trySelect: (path: string, role: ContextRole, why: string, score: number) => void,
): PackageStructure[] {
  const byPath = new Map(index.files.map((file) => [file.path, file]));
  const newFiles = order.ALLOWED_SCOPE.filter((entry) => !entry.endsWith("/") && !byPath.has(entry)).sort((a, b) => Number(isTestPath(a)) - Number(isTestPath(b)) || a.localeCompare(b));
  const structure: PackageStructure[] = [];
  const maxExamples = limits.maxExamples ?? 0;
  let examples = 0;
  const neighbours: string[] = [];
  const rejectOnce = (path: string, why: string) => {
    if (!rejected.some((item) => item.path === path) && !selected.some((item) => item.path === path)) rejected.push({ path, why });
  };
  const usable = (file: RepoFileEntry): boolean => {
    const reason = protectedMatch(file.path, closure);
    if (reason) {
      rejectOnce(file.path, `example candidate is protected (${reason.category}): ${reason.reason}`);
      return false;
    }
    return !inScope(order, file.path) && !order.PROHIBITED_SCOPE.some((entry) => file.path === entry || file.path.startsWith(entry));
  };
  const example = (path: string, why: string): boolean => {
    if (selected.some((item) => item.path === path)) return false;
    if (examples >= maxExamples) {
      rejectOnce(path, `example cap of ${maxExamples} reached`);
      return false;
    }
    const before = selected.length;
    trySelect(path, "EXAMPLE_PATTERN", why, 0);
    if (selected.length === before) return false;
    examples += 1;
    return true;
  };

  for (const target of newFiles) {
    const directory = posix.dirname(target);
    const targetTerms = new Set(baseTerms(target));
    const overlap = (file: RepoFileEntry) => baseTerms(file.path).filter((term) => targetTerms.has(term)).length;
    structure.push({ newFile: target, directory, existingFiles: index.files.filter((file) => posix.dirname(file.path) === directory).map((file) => file.path).slice(0, 40) });

    if (!isTestPath(target)) {
      const utilityLike = (file: RepoFileEntry) => file.kind === "SOURCE" && file.exports.length > 0 && file.bytes <= MAX_EXAMPLE_BYTES;
      const rank = (a: RepoFileEntry, b: RepoFileEntry) => overlap(b) - overlap(a) || a.imports.length - b.imports.length || a.bytes - b.bytes || a.path.localeCompare(b.path);
      const tiers: [string, (file: RepoFileEntry) => boolean][] = [
        [`neighbouring module in ${directory}/`, (file) => posix.dirname(file.path) === directory],
        [`module in the same package (${byPath.get(target)?.module ?? directory.split("/").slice(0, 2).join("/")})`, (file) => file.path.startsWith(`${directory.split("/").slice(0, 2).join("/")}/`)],
        ["representative utility module with a related name", (file) => overlap(file) > 0 && file.imports.length <= 2],
        [`representative self-contained module in ${directory.split("/")[0] ?? directory}/`, (file) => file.path.startsWith(`${directory.split("/")[0] ?? directory}/`) && file.imports.length <= 1 && file.bytes >= 500 && file.bytes <= 8_000],
      ];
      const chosen: string[] = [];
      for (const [label, inTier] of tiers) {
        if (chosen.length >= 2) break;
        const candidates = index.files.filter((file) => file.kind === "SOURCE" && inTier(file) && !chosen.includes(file.path));
        for (const file of candidates) {
          if (!utilityLike(file) && posix.dirname(file.path) === directory && !protectedMatch(file.path, closure)) rejectOnce(file.path, `not a representative example (${file.bytes} bytes, ${file.exports.length} exports)`);
        }
        for (const file of candidates.filter(utilityLike).filter(usable).sort(rank)) {
          if (chosen.length >= 2) break;
          if (example(file.path, `${label} for new file ${target}: ${file.exports.length} export(s), ${file.imports.length} local import(s), ${file.bytes} bytes; shows module and export conventions (read-only)`)) chosen.push(file.path);
        }
      }
      neighbours.push(...chosen);
      const contract = chosen.flatMap((path) => (byPath.get(path)?.imports ?? []).map((dependency) => ({ path, dependency }))).find(({ dependency }) => isContractPath(dependency) && byPath.get(dependency) && usable(byPath.get(dependency) as RepoFileEntry));
      if (contract) example(contract.dependency, `contract/type imported by example ${contract.path}; one hop only (read-only)`);
      continue;
    }

    const fromNeighbour = neighbours
      .flatMap((path) => (index.testsBySource[path] ?? []).map((test) => ({ path, test })))
      .map((item) => ({ ...item, file: byPath.get(item.test) }))
      .filter((item): item is { path: string; test: string; file: RepoFileEntry } => item.file !== undefined && usable(item.file))
      .sort((a, b) => a.file.bytes - b.file.bytes || a.test.localeCompare(b.test))[0];
    if (fromNeighbour) {
      example(fromNeighbour.test, `test convention for new test ${target}: existing test of example ${fromNeighbour.path} (read-only)`);
      continue;
    }
    const sameDirectory = index.files
      .filter((file) => file.kind === "TEST" && posix.dirname(file.path) === directory && file.bytes <= MAX_EXAMPLE_BYTES)
      .filter(usable)
      .sort((a, b) => overlap(b) - overlap(a) || a.bytes - b.bytes || a.path.localeCompare(b.path))[0];
    if (sameDirectory) example(sameDirectory.path, `test convention for new test ${target}: smallest unprotected test in ${directory}/ (${sameDirectory.bytes} bytes; read-only)`);
  }
  return structure;
}

/**
 * Builds the bounded context for one work order from the repository index.
 * Every candidate that is considered and not selected is listed with the reason it was rejected.
 */
export function buildContextRecord(index: RepositoryIndex, order: WorkOrder, readFile: (path: string) => string | undefined, limits: ContextLimits = DEFAULT_CONTEXT_LIMITS, closure?: ReadonlyMap<string, string>, grant?: ScopeGrant): ContextRecord {
  const terms = new Set(keywordsOf([order.GOAL, ...order.ACCEPTANCE_CRITERIA, ...order.TEST_REQUIREMENTS].join(" "), 40).flatMap(splitIdentifier));
  const selected: SelectedContextFile[] = [];
  const rejected: RejectedContextFile[] = [];
  let tokens = 0;
  const byPath = new Map(index.files.map((file) => [file.path, file]));

  const trySelect = (path: string, role: ContextRole, why: string, score: number, flags: Pick<SelectedContextFile, "REQUIRED" | "PROTECTED_FROM_WRITE"> = {}): void => {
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
    selected.push({ path, role, why, score, tokens: cost, ...flags });
  };

  const required: RequiredDependencyStatus[] = [];
  for (const dependency of requiredDependencies(order, index)) {
    const base = { PATH: dependency.path, SOURCE: dependency.source, PHRASE: dependency.phrase };
    const content = byPath.has(dependency.path) ? readFile(dependency.path) : undefined;
    if (content === undefined) {
      required.push({ ...base, STATUS: "MISSING", REASON: byPath.has(dependency.path) ? "not readable at the indexed revision" : "does not exist at the indexed revision" });
      continue;
    }
    const decision = readAuthority(dependency.path, content, closure);
    if (decision.authority === "READ_DENIED") {
      rejected.push({ path: dependency.path, why: `required dependency, read denied: ${decision.reason}` });
      required.push({ ...base, STATUS: "MISSING", REASON: `read denied: ${decision.reason}` });
      continue;
    }
    trySelect(dependency.path, "READ_ONLY_DEPENDENCY", `required dependency ("${dependency.phrase}" in the work order); ${decision.reason}; read-only, never modify`, 0, { REQUIRED: true, ...(decision.protectedFromWrite ? { PROTECTED_FROM_WRITE: decision.protectedFromWrite } : {}) });
    const included = selected.some((item) => item.path === dependency.path);
    required.push({ ...base, STATUS: included ? "INCLUDED" : "MISSING", REASON: included ? decision.reason : ([...rejected].reverse().find((item) => item.path === dependency.path)?.why ?? "not selected") });
  }

  const scored = index.files
    .filter((file) => file.kind === "SOURCE" || file.kind === "TEST")
    .map((file) => ({ file, ...relevance(file, terms), scoped: inScope(order, file.path) }))
    .filter((item) => item.scoped || item.score >= limits.minScore)
    .sort((a, b) => Number(b.scoped) - Number(a.scoped) || b.score - a.score || a.file.path.localeCompare(b.file.path));

  for (const item of scored) {
    const path = item.file.path;
    const protectedReason = protectedMatch(path, closure, item.scoped ? grant : undefined);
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
      if (inScope(order, dependency)) continue;
      const decision = readAuthority(dependency, readFile(dependency), closure);
      if (decision.authority === "READ_DENIED") rejected.push({ path: dependency, why: `imported by ${editable.path}, read denied: ${decision.reason}` });
      else trySelect(dependency, "READ_ONLY_DEPENDENCY", `imported by ${editable.path}; read-only`, 0, decision.protectedFromWrite ? { PROTECTED_FROM_WRITE: decision.protectedFromWrite } : {});
    }
    for (const test of index.testsBySource[editable.path] ?? []) {
      if (!inScope(order, test)) trySelect(test, "READ_ONLY_TEST", `existing test of ${editable.path}; read-only conventions`, 0);
    }
  }

  const structure = selectNewFileExamples(index, order, limits, closure, selected, rejected, trySelect);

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
    FILES_REJECTED: rejected.filter((item) => !selected.some((chosen) => chosen.path === item.path)).sort((a, b) => a.path.localeCompare(b.path)),
    PACKAGE_STRUCTURE: structure,
    TOKEN_ESTIMATE: tokens,
    LIMITS: limits,
    REQUIRED_DEPENDENCIES: required,
  };
}

/** Structured work orders tell the model which IDs are behavioural (one test each) and which criteria the diff alone proves. */
function acceptanceRestrictions(order: WorkOrder): string[] {
  if (acceptanceMode(order) === "LEGACY") return [];
  const classes = order.ACCEPTANCE_CRITERIA.map(classifyCriterion);
  const behavioral = classes.flatMap((item) => (item.kind === "BEHAVIORAL" ? [item.text] : []));
  const scope = classes.flatMap((item) => (item.kind === "SCOPE" ? [item.text] : []));
  return [
    `BUNTY acceptance IDs: write exactly one test per behavioural criterion, its title beginning with that criterion's ID and containing no other AC-number, and asserting that criterion's own expected result: ${behavioral.join("; ")}. A title that carries two AC-numbers, or a test that asserts a different criterion, is rejected.`,
    ...(scope.length ? [`Scope criteria are proven by the change itself, not by tests; do not write tests for them: ${scope.join("; ")}`] : []),
  ];
}

/** The Work Order is the only authority for acceptance IDs: structured orders hand their criteria to the executor verbatim, in order. */
export function canonicalAcceptanceFor(order: WorkOrder): CanonicalAcceptanceContract | undefined {
  if (acceptanceMode(order) === "LEGACY") return undefined;
  const requirementFor = (id: string) => order.TEST_REQUIREMENTS.find((item) => {
    const identity = requirementIdentity(item);
    return identity.kind === "ID" && identity.id === id;
  });
  const criteria: CanonicalAcceptanceCriterion[] = [];
  const scope: string[] = [];
  for (const item of order.ACCEPTANCE_CRITERIA.map(classifyCriterion)) {
    if (item.kind === "BEHAVIORAL") {
      const testRequirement = requirementFor(item.id);
      criteria.push({ id: item.id, description: item.text.slice(item.id.length).trim(), ...(testRequirement ? { testRequirement: testRequirement.trim() } : {}) });
    } else if (item.kind === "SCOPE") {
      scope.push(item.text);
    } else {
      criteria.push({ id: "", description: item.text });
    }
  }
  return { criteria, scope };
}

/** The executor receives the work order as a goal plus restrictions; the context record names the files it should read first. */
export function executorGoalFor(order: WorkOrder, context: ContextRecord): { readonly goal: string; readonly restrictions: readonly string[]; readonly acceptance?: CanonicalAcceptanceContract } {
  const editable = context.FILES_SELECTED.filter((item) => item.role === "EDITABLE").map((item) => item.path);
  const readOnly = context.FILES_SELECTED.filter((item) => item.role !== "EDITABLE" && item.role !== "EXAMPLE_PATTERN").map((item) => item.path);
  const examples = context.FILES_SELECTED.filter((item) => item.role === "EXAMPLE_PATTERN").map((item) => item.path);
  const acceptance = canonicalAcceptanceFor(order);
  const goal = acceptance
    ? order.GOAL
    : [
        order.GOAL,
        "",
        "Acceptance criteria:",
        ...order.ACCEPTANCE_CRITERIA.map((item, position) => `${position + 1}. ${item}`),
      ].join("\n");
  const restrictions = [
    `Only change files inside: ${order.ALLOWED_SCOPE.join(", ")}`,
    `Create or change exactly these paths and no others (entries ending in / are directories): ${order.ALLOWED_SCOPE.join(", ")}. Any other path, rename or deletion is rejected automatically before it is applied.`,
    `Test names must include: ${order.TEST_REQUIREMENTS.join("; ")}`,
    ...acceptanceRestrictions(order),
    ...(order.PROHIBITED_SCOPE.length ? [`Never change: ${order.PROHIBITED_SCOPE.join(", ")}`] : []),
    `Change at most ${order.MAX_FILES} files.`,
    ...(editable.length ? [`Start with: ${editable.join(", ")}`] : []),
    ...(readOnly.length ? [`Read-only context: ${readOnly.join(", ")}`] : []),
    ...(examples.length ? [`Pattern examples for the new files (read-only, never modify): ${examples.join(", ")}`] : []),
    "Do not modify, delete or weaken existing tests; add new tests for new behaviour.",
    "Do not touch security, authentication, approval, audit, secrets, configuration or frozen files.",
  ];
  return { goal, restrictions, ...(acceptance ? { acceptance } : {}) };
}
