/**
 * Stable acceptance-test identity. A requirement that begins with an ID such as `AC-01` is satisfied by exactly one
 * passing test whose title begins with the same ID token; the English remainder of either title is not compared.
 * Requirements without an ID keep the original exact-string rule. Matching is purely lexical and deterministic.
 */

/** `AC-` followed by two or three digits, then whitespace or the end of the title. */
const leadingId = /^(AC-\d{2,3})(?=\s|$)/;
/** Something that tries to be an acceptance ID but does not follow the grammar: `AC-1`, `ac-01`, `AC01`, `AC_01`, `AC-0001`, `AC-01x`. */
const idAttempt = /^ac[-_ ]?\d/i;

export type RequirementIdentity =
  | { readonly kind: "ID"; readonly id: string }
  | { readonly kind: "EXACT_STRING" }
  | { readonly kind: "MALFORMED_ID"; readonly detail: string };

export function requirementIdentity(requirement: string): RequirementIdentity {
  const text = requirement.trim();
  const id = leadingId.exec(text)?.[1];
  if (id) return { kind: "ID", id };
  if (idAttempt.test(text)) return { kind: "MALFORMED_ID", detail: `"${text.split(/\s/)[0] ?? text}" is not a valid acceptance ID (expected AC- followed by 2 or 3 digits, then a space)` };
  return { kind: "EXACT_STRING" };
}

/** The acceptance ID a test title starts with, if it starts with a well-formed one. */
export function testIdOf(title: string): string | undefined {
  return leadingId.exec(title.trim())?.[1];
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

export type RequirementMatchCode = "MATCHED" | "MISSING_ID" | "DUPLICATE_TEST_ID" | "DUPLICATE_REQUIREMENT_ID" | "MALFORMED_ID" | "FAILING" | "NOT_FOUND";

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
 * title carries the ID, no run reports two passing tests with it, and no failing test carries it.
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
    const failing = [...new Set(runs.flatMap((run) => run.failing.filter((title) => testIdOf(title) === id)))];
    if (failing.length > 0) return { requirement, mode: "ID", id, code: "FAILING", detail: `failing test(s) carry ${id}: ${failing.join("; ")}` };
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
