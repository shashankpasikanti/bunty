import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ChangePackage } from "./change-package.js";
import { acceptanceIdTokens, requirementIdentity, testIdOf, titleIdentity, type RequirementMatching } from "./test-identity.js";
import type { WorkOrder } from "./work-order.js";

/**
 * Structured acceptance evidence. A work order whose criteria or test requirements carry acceptance IDs is STRUCTURED:
 * every criterion is either BEHAVIORAL (it starts with an ID and is proven by exactly one test bound to that ID) or
 * SCOPE (one of a fixed set of sentence forms, proven by the diff itself, never by a test). Anything else fails closed.
 * Work orders without any IDs keep the LEGACY named-test rule. Everything here is lexical and deterministic.
 */

export type Literal = { readonly kind: "string"; readonly value: string } | { readonly kind: "number"; readonly value: number } | { readonly kind: "keyword"; readonly value: "true" | "false" | "null" };

/** `call(literal, ...) returns <literal>`: the only form from which an expected observable is taken. */
export interface Observable {
  readonly call: string;
  readonly expected: Literal;
}

export type ScopeRule =
  | { readonly type: "CREATE"; readonly path: string }
  | { readonly type: "MODIFY"; readonly path: string }
  | { readonly type: "KEEP_EXISTING"; readonly which: "ALL" | "IMPLEMENTATION" | "TEST" }
  | { readonly type: "DO_NOT_TOUCH"; readonly path: string };

export type CriterionClass =
  | { readonly kind: "BEHAVIORAL"; readonly text: string; readonly id: string; readonly observable?: Observable }
  | { readonly kind: "SCOPE"; readonly text: string; readonly rule: ScopeRule }
  | { readonly kind: "MALFORMED"; readonly text: string; readonly detail: string }
  | { readonly kind: "UNCLASSIFIED"; readonly text: string };

const pathToken = String.raw`([\w.@-]+(?:/[\w.@-]+)*/?)`;
const createForm = new RegExp(String.raw`^(?:create|add)\s+(?:the\s+)?(?:new\s+)?(?:file\s+)?${pathToken}\.?$`, "i");
const modifyForm = new RegExp(String.raw`^(?:modify|change|update|edit)\s+(?:the\s+)?(?:file\s+)?${pathToken}\.?$`, "i");
const keepExistingForm = /^(?:do not|don't|never)\s+(?:modify|change|edit|delete|touch)\s+(?:any\s+)?existing\s+(?:(implementation|source|test)\s+)?files\.?$/i;
const doNotTouchForm = new RegExp(String.raw`^(?:do not|don't|never)\s+(?:modify|change|edit|delete|touch)\s+(?:the\s+)?(?:file\s+)?${pathToken}\.?$`, "i");
const literalSource = String.raw`"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|-?\d+(?:\.\d+)?|true|false|null`;
const observableForm = new RegExp(String.raw`(?:^|\s)([A-Za-z_$][\w$.]*\((?:\s*(?:${literalSource})\s*(?:,\s*(?:${literalSource})\s*)*)?\))\s+(?:returns|return|equals|yields|outputs|gives)\s+(${literalSource})\s*\.?$`);

const isPath = (value: string) => value.includes("/") || /\.[A-Za-z0-9]+$/.test(value);

function parseLiteral(source: string): Literal {
  if (source === "true" || source === "false" || source === "null") return { kind: "keyword", value: source };
  if (/^-?\d/.test(source)) return { kind: "number", value: Number(source) };
  return { kind: "string", value: decodeString(source.slice(1, -1)) };
}

export function classifyCriterion(criterion: string): CriterionClass {
  const text = criterion.trim();
  const identity = requirementIdentity(text);
  if (identity.kind === "MALFORMED_ID") return { kind: "MALFORMED", text, detail: identity.detail };
  if (identity.kind === "ID") {
    const match = observableForm.exec(text.slice(identity.id.length));
    return match?.[1] && match[2] ? { kind: "BEHAVIORAL", text, id: identity.id, observable: { call: match[1].replace(/\s+/g, ""), expected: parseLiteral(match[2]) } } : { kind: "BEHAVIORAL", text, id: identity.id };
  }
  const keep = keepExistingForm.exec(text);
  if (keep) return { kind: "SCOPE", text, rule: { type: "KEEP_EXISTING", which: keep[1] === undefined ? "ALL" : keep[1].toLowerCase() === "test" ? "TEST" : "IMPLEMENTATION" } };
  for (const [form, type] of [[createForm, "CREATE"], [modifyForm, "MODIFY"], [doNotTouchForm, "DO_NOT_TOUCH"]] as const) {
    const path = form.exec(text)?.[1];
    if (path && isPath(path)) return { kind: "SCOPE", text, rule: { type, path } };
  }
  return { kind: "UNCLASSIFIED", text };
}

export type AcceptanceMode = "STRUCTURED" | "LEGACY";

export function acceptanceMode(order: Pick<WorkOrder, "ACCEPTANCE_CRITERIA" | "TEST_REQUIREMENTS">): AcceptanceMode {
  const carriesId = (text: string) => acceptanceIdTokens(text).length > 0 || requirementIdentity(text).kind !== "EXACT_STRING";
  return [...(order.ACCEPTANCE_CRITERIA ?? []), ...(order.TEST_REQUIREMENTS ?? [])].some(carriesId) ? "STRUCTURED" : "LEGACY";
}

const inScope = (path: string, scope: readonly string[]) => scope.some((entry) => path === entry || (entry.endsWith("/") && path.startsWith(entry)));

/** Plan-time contract of a STRUCTURED work order. LEGACY orders return no issues. */
export function acceptanceContractIssues(order: Pick<WorkOrder, "ACCEPTANCE_CRITERIA" | "TEST_REQUIREMENTS" | "ALLOWED_SCOPE"> & Partial<Pick<WorkOrder, "SLICE">>, isTest: (path: string) => boolean): string[] {
  if (acceptanceMode(order) === "LEGACY") return [];
  const issues: string[] = [];
  const classes = (order.ACCEPTANCE_CRITERIA ?? []).map(classifyCriterion);
  const behavioral = classes.filter((item): item is Extract<CriterionClass, { kind: "BEHAVIORAL" }> => item.kind === "BEHAVIORAL");
  const scope = classes.filter((item): item is Extract<CriterionClass, { kind: "SCOPE" }> => item.kind === "SCOPE");
  for (const item of classes) {
    if (item.kind === "MALFORMED") issues.push(`ACCEPTANCE_CRITERIA entry is malformed: ${item.detail}.`);
    if (item.kind === "UNCLASSIFIED") issues.push(`ACCEPTANCE_CRITERIA entry "${item.text}" is neither a behavioural criterion (it must start with an acceptance ID such as AC-01) nor a recognised scope criterion (Create <path>, Modify <path>, Do not modify <path>, Do not modify existing [implementation|test] files).`);
  }
  if (behavioral.length === 0) issues.push("A structured work order needs at least one behavioural acceptance criterion with an ID.");
  const ids = behavioral.map((item) => item.id);
  for (const id of new Set(ids)) if (ids.filter((other) => other === id).length > 1) issues.push(`ACCEPTANCE_CRITERIA uses ${id} more than once.`);
  const required = (order.TEST_REQUIREMENTS ?? []).map((text) => ({ text, identity: requirementIdentity(text) }));
  for (const item of required) if (item.identity.kind === "EXACT_STRING") issues.push(`TEST_REQUIREMENTS entry "${item.text}" has no acceptance ID; in a structured work order every test requirement proves one behavioural criterion, and scope criteria are proven by the diff, not by tests.`);
  const requiredIds = required.flatMap((item) => (item.identity.kind === "ID" ? [item.identity.id] : []));
  for (const id of ids) if (!requiredIds.includes(id)) issues.push(`Behavioural criterion ${id} has no TEST_REQUIREMENTS entry with the same ID.`);
  for (const id of requiredIds) if (!ids.includes(id)) issues.push(`TEST_REQUIREMENTS entry ${id} has no behavioural ACCEPTANCE_CRITERIA entry with the same ID.`);
  for (const id of order.SLICE?.INHERITED_ACCEPTANCE_IDS ?? []) if (ids.includes(id) || requiredIds.includes(id)) issues.push(`${id} is inherited from an earlier accepted slice; it cannot be re-proven or re-specified by this slice.`);
  for (const item of scope) {
    const { rule } = item;
    if ((rule.type === "CREATE" || rule.type === "MODIFY") && !inScope(rule.path, order.ALLOWED_SCOPE ?? [])) issues.push(`Scope criterion "${item.text}" names ${rule.path}, which is not in ALLOWED_SCOPE.`);
    if (rule.type === "DO_NOT_TOUCH" && inScope(rule.path, order.ALLOWED_SCOPE ?? [])) issues.push(`Scope criterion "${item.text}" forbids ${rule.path}, which ALLOWED_SCOPE permits.`);
  }
  const keep = scope.flatMap((item) => (item.rule.type === "KEEP_EXISTING" ? [item.rule.which] : []));
  for (const item of scope) {
    if (item.rule.type !== "MODIFY") continue;
    const path = item.rule.path;
    if (keep.some((which) => which === "ALL" || (which === "TEST") === isTest(path))) issues.push(`Scope criteria conflict: "${item.text}" modifies an existing file that another criterion keeps unchanged.`);
  }
  return issues;
}

export interface ScopeEvidence {
  readonly criterion: string;
  readonly rule: ScopeRule;
  readonly met: boolean;
  readonly detail: string;
}

/** Proves scope criteria from the change package alone. The review recomputes this independently. */
export function scopeEvidence(order: Pick<WorkOrder, "ACCEPTANCE_CRITERIA">, changePackage: Pick<ChangePackage, "FILES_CHANGED">, isTest: (path: string) => boolean): ScopeEvidence[] {
  const files = changePackage.FILES_CHANGED;
  const touched = files.flatMap((file) => [file.path, ...(file.from ? [file.from] : [])]);
  return (order.ACCEPTANCE_CRITERIA ?? []).map(classifyCriterion).flatMap((item): ScopeEvidence[] => {
    if (item.kind !== "SCOPE") return [];
    const { rule } = item;
    const result = (met: boolean, detail: string): ScopeEvidence[] => [{ criterion: item.text, rule, met, detail }];
    if (rule.type === "CREATE") {
      const file = files.find((entry) => entry.path === rule.path);
      return result(file?.status === "A", file ? `${rule.path} is ${file.status === "A" ? "added" : `status ${file.status}, not added`}` : `${rule.path} is not in the diff`);
    }
    if (rule.type === "MODIFY") {
      const file = files.find((entry) => entry.path === rule.path);
      return result(file?.status === "M", file ? `${rule.path} has status ${file.status}` : `${rule.path} is not in the diff`);
    }
    if (rule.type === "DO_NOT_TOUCH") {
      const hit = touched.filter((path) => path === rule.path || (rule.path.endsWith("/") && path.startsWith(rule.path)));
      return result(hit.length === 0, hit.length ? `touched: ${hit.join(", ")}` : `${rule.path} untouched`);
    }
    const applies = (path: string) => rule.which === "ALL" || (rule.which === "TEST") === isTest(path);
    const changedExisting = files.filter((file) => file.status !== "A" && (applies(file.path) || (file.from !== undefined && applies(file.from)))).map((file) => `${file.from ?? file.path} (${file.status})`);
    return result(changedExisting.length === 0, changedExisting.length ? `existing ${rule.which === "ALL" ? "" : `${rule.which.toLowerCase()} `}files changed: ${changedExisting.join(", ")}` : `only new files: ${files.map((file) => file.path).join(", ")}`);
  });
}

// ---- Test source scanning -------------------------------------------------------------------------------------------

interface StringToken {
  readonly start: number;
  readonly end: number;
  readonly value: string;
}

interface Lexed {
  /** 0 = code, 1 = string, 2 = comment. */
  readonly mask: Uint8Array;
  readonly strings: readonly StringToken[];
}

function decodeString(raw: string): string {
  return raw.replace(/\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|[\s\S])/g, (_, escape: string) => {
    if (escape.startsWith("u{")) return String.fromCodePoint(parseInt(escape.slice(2, -1), 16));
    if (escape.startsWith("u") && escape.length === 5) return String.fromCharCode(parseInt(escape.slice(1), 16));
    if (escape.startsWith("x") && escape.length === 3) return String.fromCharCode(parseInt(escape.slice(1), 16));
    return ({ n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", v: "\v", "0": "\0", "\n": "" } as Record<string, string>)[escape] ?? escape;
  });
}

function lex(source: string): Lexed {
  const mask = new Uint8Array(source.length);
  const strings: StringToken[] = [];
  let index = 0;
  while (index < source.length) {
    const char = source[index];
    const next = source[index + 1];
    if (char === "/" && next === "/") {
      const end = source.indexOf("\n", index);
      const stop = end === -1 ? source.length : end;
      mask.fill(2, index, stop);
      index = stop;
    } else if (char === "/" && next === "*") {
      const end = source.indexOf("*/", index + 2);
      const stop = end === -1 ? source.length : end + 2;
      mask.fill(2, index, stop);
      index = stop;
    } else if (char === '"' || char === "'" || char === "`") {
      let cursor = index + 1;
      while (cursor < source.length && source[cursor] !== char) cursor += source[cursor] === "\\" ? 2 : 1;
      const stop = Math.min(cursor + 1, source.length);
      mask.fill(1, index, stop);
      const raw = source.slice(index + 1, cursor);
      if (char !== "`" || !raw.includes("${")) strings.push({ start: index, end: stop, value: decodeString(raw) });
      index = stop;
    } else index += 1;
  }
  return { mask, strings };
}

function matchingParen(source: string, lexed: Lexed, open: number): number {
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (lexed.mask[index] !== 0) continue;
    if (source[index] === "(") depth += 1;
    else if (source[index] === ")" && --depth === 0) return index;
  }
  return -1;
}

export interface AssertionEvidence {
  readonly method: string;
  readonly text: string;
  readonly literals: readonly Literal[];
}

export interface SourceTestCase {
  readonly file: string;
  readonly title?: string;
  readonly body: string;
  readonly assertions: readonly AssertionEvidence[];
}

const testCall = /(?<![\w$.])(?:it|test)(?:\.(?:only|skip|todo))?\s*\(/g;
const assertionCall = /(?<![\w$.])(assert(?:\.(\w+))?|expect)\s*\(/g;

/** Every `it(...)` / `test(...)` call in a test file with its literal title, body and assertion calls. */
export function extractTestCases(file: string, source: string): SourceTestCase[] {
  const lexed = lex(source);
  const cases: SourceTestCase[] = [];
  for (const call of source.matchAll(testCall)) {
    const start = call.index ?? 0;
    if (lexed.mask[start] !== 0) continue;
    const open = start + call[0].length - 1;
    const close = matchingParen(source, lexed, open);
    if (close === -1) continue;
    let cursor = open + 1;
    while (cursor < close && /\s/.test(source[cursor] ?? "")) cursor += 1;
    const titleToken = lexed.strings.find((token) => token.start === cursor);
    const bodyStart = titleToken ? titleToken.end : cursor;
    const assertions: AssertionEvidence[] = [];
    for (const assertion of source.slice(bodyStart, close).matchAll(assertionCall)) {
      const at = bodyStart + (assertion.index ?? 0);
      if (lexed.mask[at] !== 0) continue;
      let end = matchingParen(source, lexed, at + assertion[0].length - 1);
      if (end === -1 || end > close) continue;
      for (;;) {
        const chained = /^\s*\.\s*[\w$]+\s*\(/.exec(source.slice(end + 1, close));
        if (!chained) break;
        const next = matchingParen(source, lexed, end + chained[0].length);
        if (next === -1 || next > close) break;
        end = next;
      }
      const text = source.slice(at, end + 1);
      const literals: Literal[] = lexed.strings.filter((token) => token.start >= at && token.end <= end + 1).map((token) => ({ kind: "string", value: token.value }));
      const code = [...text].map((char, offset) => (lexed.mask[at + offset] === 0 ? char : " ")).join("");
      for (const number of code.matchAll(/(?<![\w$.])-?\d+(?:\.\d+)?(?![\w.])/g)) literals.push({ kind: "number", value: Number(number[0]) });
      for (const keyword of code.matchAll(/(?<![\w$.])(true|false|null)(?![\w$])/g)) literals.push({ kind: "keyword", value: keyword[1] as "true" | "false" | "null" });
      assertions.push({ method: assertion[1] === "expect" ? "expect" : (assertion[2] ?? "ok"), text, literals });
    }
    cases.push({ file, ...(titleToken ? { title: titleToken.value } : {}), body: source.slice(bodyStart, close), assertions });
  }
  return cases;
}

// ---- Verification-time evidence -------------------------------------------------------------------------------------

export type BehavioralCode = "BOUND" | "NAMED_TEST_UNMATCHED" | "SOURCE_NOT_FOUND" | "DUPLICATE_SOURCE_TEST" | "TITLE_MISMATCH" | "NO_ASSERTION" | "OBSERVABLE_CALL_ABSENT" | "OBSERVABLE_NOT_ASSERTED";

export interface BehavioralEvidence {
  readonly id: string;
  readonly criterion: string;
  readonly code: BehavioralCode;
  readonly evidenceType: "OBSERVABLE_ASSERTION" | "ASSERTION";
  readonly testFile?: string;
  readonly testTitle?: string;
  readonly assertionMethods?: readonly string[];
  readonly observable?: Observable;
  readonly detail: string;
}

export interface AcceptanceEvidence {
  readonly mode: AcceptanceMode;
  readonly behavioral: readonly BehavioralEvidence[];
  readonly scope: readonly ScopeEvidence[];
  readonly issues: readonly string[];
  readonly passed: boolean;
}

const sameLiteral = (a: Literal, b: Literal) => a.kind === b.kind && a.value === b.value;
const describeLiteral = (literal: Literal) => (literal.kind === "string" ? JSON.stringify(literal.value) : String(literal.value));
const tapTitle = (title: string) => title.replace(/\\#/g, "#").replace(/\\\\/g, "\\").replace(/\s+/g, " ").trim();
const sourceTitle = (title: string) => title.replace(/\s+/g, " ").trim();

export interface AcceptanceEvidenceInput {
  readonly order: WorkOrder;
  readonly changePackage: Pick<ChangePackage, "FILES_CHANGED">;
  readonly matching: RequirementMatching;
  readonly isTest: (path: string) => boolean;
  /** Reads a changed file of the patch; returns undefined when it is absent. */
  readonly readFile: (path: string) => string | undefined;
  /** Reads a changed file at the patch base revision; needed only for a slice that inherits acceptance IDs. */
  readonly readBaseFile?: (path: string) => string | undefined;
}

/**
 * DEC-033: a later slice may extend a test file that already holds an earlier slice's accepted tests. Those tests may carry
 * an inherited acceptance ID only if they are byte-identical (title and body) to the base revision: never changed or weakened.
 */
function inheritedTestIssue(testCase: SourceTestCase, readBaseFile: AcceptanceEvidenceInput["readBaseFile"]): string | undefined {
  const base = readBaseFile?.(testCase.file);
  const original = base === undefined ? [] : extractTestCases(testCase.file, base).filter((item) => item.title === testCase.title);
  if (original.length !== 1) return `${testCase.file}: test "${testCase.title}" carries an inherited acceptance ID but is not exactly one unchanged test of the base revision`;
  if (original[0]!.body !== testCase.body) return `${testCase.file}: inherited test "${testCase.title}" was changed; tests of earlier accepted slices must stay byte-identical`;
  return undefined;
}

export function collectAcceptanceEvidence(input: AcceptanceEvidenceInput): AcceptanceEvidence {
  const { order, changePackage, matching, isTest } = input;
  if (acceptanceMode(order) === "LEGACY") return { mode: "LEGACY", behavioral: [], scope: [], issues: [], passed: true };
  const issues = acceptanceContractIssues(order, isTest);
  const classes = order.ACCEPTANCE_CRITERIA.map(classifyCriterion);
  const behavioralCriteria = classes.filter((item): item is Extract<CriterionClass, { kind: "BEHAVIORAL" }> => item.kind === "BEHAVIORAL");
  const ids = new Set(behavioralCriteria.map((item) => item.id));
  const inherited = new Set(order.SLICE?.INHERITED_ACCEPTANCE_IDS ?? []);
  const cases = changePackage.FILES_CHANGED.filter((file) => file.status !== "D" && isTest(file.path)).flatMap((file) => {
    const source = input.readFile(file.path);
    if (source === undefined) {
      issues.push(`changed test file ${file.path} could not be read`);
      return [];
    }
    return extractTestCases(file.path, source);
  });
  for (const testCase of cases) {
    if (testCase.title === undefined) continue;
    const identity = titleIdentity(testCase.title);
    if (identity.kind === "MULTIPLE") issues.push(`${testCase.file}: test "${testCase.title}" carries more than one acceptance ID (${identity.ids.join(", ")})`);
    if (identity.kind === "MISPLACED") issues.push(`${testCase.file}: test "${testCase.title}" carries ${identity.ids.join(", ")} but does not begin with it`);
    if (identity.kind === "SINGLE" && !ids.has(identity.id)) {
      const issue = inherited.has(identity.id) ? inheritedTestIssue(testCase, input.readBaseFile) : `${testCase.file}: test "${testCase.title}" carries ${identity.id}, which is not a behavioural criterion of this work order`;
      if (issue) issues.push(issue);
    }
  }
  const behavioral = behavioralCriteria.map((criterion): BehavioralEvidence => {
    const { id, text, observable } = criterion;
    const evidenceType = observable ? "OBSERVABLE_ASSERTION" : "ASSERTION";
    const base = { id, criterion: text, evidenceType, ...(observable ? { observable } : {}) } as const;
    const match = matching.matches.find((item) => item.id === id && item.mode === "ID");
    if (!match || match.code !== "MATCHED" || match.test === undefined) return { ...base, code: "NAMED_TEST_UNMATCHED", detail: match ? `${match.code}: ${match.detail}` : `no test requirement for ${id}` };
    const bound = cases.filter((testCase) => testCase.title !== undefined && testIdOf(testCase.title) === id);
    if (bound.length === 0) return { ...base, code: "SOURCE_NOT_FOUND", detail: `no test in the changed test files begins with ${id}` };
    if (bound.length > 1) return { ...base, code: "DUPLICATE_SOURCE_TEST", detail: `${bound.length} tests in the changed test files begin with ${id}: ${bound.map((item) => `${item.file}: ${item.title}`).join("; ")}` };
    const testCase = bound[0]!;
    const located = { ...base, testFile: testCase.file, testTitle: testCase.title!, assertionMethods: testCase.assertions.map((item) => item.method) };
    if (sourceTitle(testCase.title!) !== tapTitle(match.test)) return { ...located, code: "TITLE_MISMATCH", detail: `the passing test "${match.test}" is not the source test "${testCase.title}"` };
    if (testCase.assertions.length === 0) return { ...located, code: "NO_ASSERTION", detail: `${testCase.file}: "${testCase.title}" makes no assertion` };
    if (observable) {
      const code = testCase.body.replace(/\s+/g, "");
      if (!code.includes(observable.call)) return { ...located, code: "OBSERVABLE_CALL_ABSENT", detail: `"${testCase.title}" never calls ${observable.call}` };
      if (!testCase.assertions.some((assertion) => assertion.literals.some((literal) => sameLiteral(literal, observable.expected)))) return { ...located, code: "OBSERVABLE_NOT_ASSERTED", detail: `"${testCase.title}" asserts no expected value ${describeLiteral(observable.expected)} for ${observable.call}` };
    }
    return { ...located, code: "BOUND", detail: observable ? `${testCase.file}: "${testCase.title}" calls ${observable.call} and asserts ${describeLiteral(observable.expected)}` : `${testCase.file}: "${testCase.title}" (${testCase.assertions.length} assertion(s): ${[...new Set(located.assertionMethods)].join(", ")})` };
  });
  const scope = scopeEvidence(order, changePackage, isTest);
  const passed = issues.length === 0 && behavioral.every((item) => item.code === "BOUND") && scope.every((item) => item.met);
  return { mode: "STRUCTURED", behavioral, scope, issues, passed };
}

export function describeAcceptanceFailures(evidence: AcceptanceEvidence): string {
  return [
    ...evidence.issues,
    ...evidence.behavioral.filter((item) => item.code !== "BOUND").map((item) => `${item.id} [${item.code}: ${item.detail}]`),
    ...evidence.scope.filter((item) => !item.met).map((item) => `scope "${item.criterion}" not met: ${item.detail}`),
  ].join("; ");
}

/** Reads a file of the patch from the change worktree. */
export function worktreeReader(worktree: string): (path: string) => string | undefined {
  return (path) => {
    const full = join(worktree, path);
    return existsSync(full) ? readFileSync(full, "utf8") : undefined;
  };
}
