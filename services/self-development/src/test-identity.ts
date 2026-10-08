/**
 * Stable acceptance-test identity. A requirement that begins with an ID such as `AC-01` is satisfied by exactly one
 * passing test whose title begins with the same ID token and carries no other acceptance ID; the English remainder of
 * either title is not compared. Requirements without an ID keep the original exact-string rule. Matching is purely
 * lexical and deterministic.
 */

/** `AC-` followed by two or three digits, then whitespace or the end of the title. */
const leadingId = /^(AC-\d{2,3})(?=\s|$)/;
/** Something that tries to be an acceptance ID but does not follow the grammar: `AC-1`, `ac-01`, `AC01`, `AC_01`, `AC-0001`, `AC-01x`. */
const idAttempt = /^ac[-_ ]?\d/i;
/** Every acceptance-ID-like token anywhere in a text, well-formed or not. */
const idToken = /(?<![A-Za-z0-9])AC[-_]?\d+[A-Za-z]*(?![0-9])/gi;

/** All acceptance-ID-like tokens in a text, in order of appearance. */
export function acceptanceIdTokens(text: string): string[] {
  return [...text.matchAll(idToken)].map((match) => match[0]);
}

export type RequirementIdentity =
  | { readonly kind: "ID"; readonly id: string }
  | { readonly kind: "EXACT_STRING" }
  | { readonly kind: "MALFORMED_ID"; readonly detail: string };

export function requirementIdentity(requirement: string): RequirementIdentity {
  const text = requirement.trim();
  const id = leadingId.exec(text)?.[1];
  const tokens = acceptanceIdTokens(text);
  if (id && tokens.length > 1) return { kind: "MALFORMED_ID", detail: `"${text}" carries more than one acceptance ID (${tokens.join(", ")}); exactly one is allowed` };
  if (id) return { kind: "ID", id };
  if (idAttempt.test(text)) return { kind: "MALFORMED_ID", detail: `"${text.split(/\s/)[0] ?? text}" is not a valid acceptance ID (expected AC- followed by 2 or 3 digits, then a space)` };
  if (tokens.length > 0) return { kind: "MALFORMED_ID", detail: `"${text}" carries an acceptance ID (${tokens.join(", ")}) that is not at the start` };
  return { kind: "EXACT_STRING" };
}

export type TitleIdentity =
  | { readonly kind: "NONE" }
  | { readonly kind: "SINGLE"; readonly id: string }
  | { readonly kind: "MULTIPLE"; readonly ids: readonly string[] }
  | { readonly kind: "MISPLACED"; readonly ids: readonly string[] };

/** A test title is evidence for an acceptance ID only when it begins with that ID and carries no other ID-like token. */
export function titleIdentity(title: string): TitleIdentity {
  const text = title.trim();
  const tokens = acceptanceIdTokens(text);
  if (tokens.length === 0) return { kind: "NONE" };
  if (tokens.length > 1) return { kind: "MULTIPLE", ids: tokens };
  const id = leadingId.exec(text)?.[1];
  return id ? { kind: "SINGLE", id } : { kind: "MISPLACED", ids: tokens };
}

/** The acceptance ID a test title starts with, if it starts with a well-formed one and carries no other. */
export function testIdOf(title: string): string | undefined {
  const identity = titleIdentity(title);
  return identity.kind === "SINGLE" ? identity.id : undefined;
}

/** Whether a title mentions the exact ID token anywhere, however it is placed. */
function mentions(title: string, id: string): boolean {
  return acceptanceIdTokens(title).includes(id);
}

/** Plan-time problems with the requirement IDs themselves. */
export function requirementIdIssues(requirements: readonly string[]): string[] {
  const issues: string[] = [];
  const seen = new Map<string, number>();
  for (const requirement of requirements) {
    const identity = requirementIdentity(requirement);
    if (identity.kind === "MALFORMED_ID") issues.push(`TEST_REQUIREMENTS entry has a malformed ID: ${identity.detail}.`);
    if (identity.kind === "ID") seen.set(identity.id, (seen.get(identity.id) ?? 0) + 1);
  }
  for (const [id, count] of seen) if (count > 1) issues.push(`TEST_REQUIREMENTS uses ${id} ${count} times; each acceptance ID must be unique.`);
  return issues;
}

/** Passing and failing test titles of one test-runner invocation. */
export interface TestRunNames {
  readonly passing: readonly string[];
  readonly failing: readonly string[];
}

export type RequirementMatchCode = "MATCHED" | "MISSING_ID" | "DUPLICATE_TEST_ID" | "DUPLICATE_REQUIREMENT_ID" | "MALFORMED_ID" | "MULTIPLE_TEST_IDS" | "MISPLACED_TEST_ID" | "FAILING" | "NOT_FOUND";

export interface RequirementMatch {
  readonly requirement: string;
  readonly mode: "ID" | "EXACT_STRING";
  readonly id?: string;
  readonly code: RequirementMatchCode;
  /** The passing test title that satisfied the requirement. */
  readonly test?: string;
  readonly detail: string;
}

export interface RequirementMatching {
  readonly satisfied: readonly string[];
  readonly missing: readonly string[];
  readonly matches: readonly RequirementMatch[];
}

/**
 * Resolves each requirement against the test runs. An ID requirement passes only when exactly one distinct passing
 * title carries the ID, that title begins with it and carries no other ID, no run reports two passing tests with it,
 * and no failing test carries it.
 */
export function matchTestRequirements(required: readonly string[], runs: readonly TestRunNames[]): RequirementMatching {
  const idCounts = new Map<string, number>();
  for (const requirement of required) {
    const identity = requirementIdentity(requirement);
    if (identity.kind === "ID") idCounts.set(identity.id, (idCounts.get(identity.id) ?? 0) + 1);
  }
  const allPassing = runs.flatMap((run) => run.passing);
  const matches = required.map((requirement): RequirementMatch => {
    const identity = requirementIdentity(requirement);
    if (identity.kind === "MALFORMED_ID") return { requirement, mode: "ID", code: "MALFORMED_ID", detail: identity.detail };
    if (identity.kind === "EXACT_STRING") {
      const test = allPassing.find((passing) => passing.toLowerCase().includes(requirement.toLowerCase()));
      return test !== undefined ? { requirement, mode: "EXACT_STRING", code: "MATCHED", test, detail: "passing test title contains the requirement" } : { requirement, mode: "EXACT_STRING", code: "NOT_FOUND", detail: "no passing test title contains the requirement" };
    }
    const { id } = identity;
    if ((idCounts.get(id) ?? 0) > 1) return { requirement, mode: "ID", id, code: "DUPLICATE_REQUIREMENT_ID", detail: `${id} is required more than once` };
    const failing = [...new Set(runs.flatMap((run) => run.failing.filter((title) => mentions(title, id))))];
    if (failing.length > 0) return { requirement, mode: "ID", id, code: "FAILING", detail: `failing test(s) carry ${id}: ${failing.join("; ")}` };
    const mentioning = [...new Set(allPassing.filter((title) => mentions(title, id)))];
    const multiple = mentioning.filter((title) => titleIdentity(title).kind === "MULTIPLE");
    if (multiple.length > 0) return { requirement, mode: "ID", id, code: "MULTIPLE_TEST_IDS", detail: `test title(s) carry ${id} together with another acceptance ID: ${multiple.join("; ")}` };
    const misplaced = mentioning.filter((title) => titleIdentity(title).kind === "MISPLACED");
    if (misplaced.length > 0) return { requirement, mode: "ID", id, code: "MISPLACED_TEST_ID", detail: `test title(s) carry ${id} but do not begin with it: ${misplaced.join("; ")}` };
    const passingPerRun = runs.map((run) => run.passing.filter((title) => testIdOf(title) === id));
    const distinct = [...new Set(passingPerRun.flat())];
    if (passingPerRun.some((titles) => titles.length > 1) || distinct.length > 1) return { requirement, mode: "ID", id, code: "DUPLICATE_TEST_ID", detail: `more than one passing test carries ${id}: ${distinct.join("; ")}` };
    const test = distinct[0];
    if (test === undefined) return { requirement, mode: "ID", id, code: "MISSING_ID", detail: `no passing test title begins with ${id}` };
    return { requirement, mode: "ID", id, code: "MATCHED", test, detail: `matched by ID ${id}` };
  });
  return {
    satisfied: matches.filter((match) => match.code === "MATCHED").map((match) => match.requirement),
    missing: matches.filter((match) => match.code !== "MATCHED").map((match) => match.requirement),
    matches,
  };
}

export function describeUnmatched(matching: RequirementMatching): string {
  return matching.matches.filter((match) => match.code !== "MATCHED").map((match) => `${match.requirement} [${match.code}: ${match.detail}]`).join("; ");
}
