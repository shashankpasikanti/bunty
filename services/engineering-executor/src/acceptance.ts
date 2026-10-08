import { isConstraintSentence, isDescriptionSentence, isProcessSentence, splitSentences } from "./mission-classifier.js";
import type { AcceptanceCriterion, CanonicalAcceptanceContract, CanonicalAcceptanceCriterion, MissionClassification } from "./types.js";

export const maxBehaviourCriteria = 6;

export interface AcceptanceDerivation {
  readonly criteria: readonly AcceptanceCriterion[];
  readonly clarification?: string;
}

const clauseSplit = /\s+while\s+|\s+whilst\s+|\s+and also\s+|\s+as well as\s+|;\s*/i;

export function acceptanceTestPattern(id: string): RegExp {
  return new RegExp(`(^|[^A-Z0-9-])${id.replace(/-/g, "\\-")}([^0-9]|$)`);
}

export function deriveAcceptanceCriteria(goal: string, classification: MissionClassification): AcceptanceDerivation {
  const requirementSentences = splitSentences(goal).filter((sentence) => !isConstraintSentence(sentence) && !isDescriptionSentence(sentence) && !isProcessSentence(sentence));
  const clauses = requirementSentences
    .flatMap((sentence) => sentence.split(clauseSplit))
    .map(normalizeClause)
    .filter((clause) => clause.split(/\s+/).length >= 3);
  const unique = [...new Set(clauses.map((clause) => clause.toLowerCase()))].map((lower) => clauses.find((clause) => clause.toLowerCase() === lower) ?? lower);
  if (unique.length === 0) {
    return { criteria: [], clarification: "No measurable requirement could be derived from the request. State the behaviour that should exist after the change." };
  }
  if (unique.length > maxBehaviourCriteria) {
    return {
      criteria: [],
      clarification: `The request contains ${unique.length} separate requirements; a bounded mission handles at most ${maxBehaviourCriteria}. Split it into smaller missions or name the first requirement to deliver.`,
    };
  }
  const behaviour: AcceptanceCriterion[] = unique.map((clause, index) => ({
    id: criterionId(index + 1),
    description: clause,
    verification: "NAMED_TEST",
    status: "PENDING",
  }));
  const preserving = classification.type === "REFACTOR" || classification.type === "PERFORMANCE" || classification.constraints.some((item) => /without changing/i.test(item));
  const regression: AcceptanceCriterion = {
    id: criterionId(behaviour.length + 1),
    description: preserving ? "Existing behaviour is preserved: the full regression suite passes with no patch-induced failures." : "No existing behaviour regresses: the full regression suite passes with no patch-induced failures.",
    verification: "FULL_REGRESSION",
    status: "PENDING",
  };
  return { criteria: [...behaviour, regression] };
}

export class AcceptanceContractError extends Error {
  readonly code = "ACCEPTANCE_CONTRACT_INVALID";
  constructor(readonly issues: readonly string[]) {
    super(`Canonical acceptance criteria refused: ${issues.join(" ")}`);
    this.name = "AcceptanceContractError";
  }
}

export const regressionCriterionId = "REGRESSION";
const canonicalId = /^AC-(\d{2,3})$/;
const anyAcToken = /(?<![A-Za-z0-9])AC[-_ ]?\d+/i;

export function canonicalAcceptanceIssues(contract: CanonicalAcceptanceContract): string[] {
  const issues: string[] = [];
  const criteria = Array.isArray(contract?.criteria) ? contract.criteria : [];
  const scope = Array.isArray(contract?.scope) ? contract.scope : undefined;
  if (criteria.length === 0) issues.push("No canonical acceptance criterion was supplied.");
  if (criteria.length > maxBehaviourCriteria) issues.push(`${criteria.length} canonical criteria exceed the bounded-mission limit of ${maxBehaviourCriteria}.`);
  if (!scope) issues.push("Canonical scope criteria must be a list.");
  const seen = new Set<string>();
  let previous = -1;
  criteria.forEach((criterion, position) => {
    const id = typeof criterion?.id === "string" ? criterion.id : "";
    const label = `Criterion ${position + 1} (${id || "no id"})`;
    const match = canonicalId.exec(id);
    if (!match?.[1]) {
      issues.push(`${label}: id must match AC-NN exactly.`);
    } else {
      if (seen.has(id)) issues.push(`${label}: duplicate id.`);
      const number = Number(match[1]);
      if (number <= previous) issues.push(`${label}: ids must keep their strictly ascending Work Order order.`);
      previous = Math.max(previous, number);
      seen.add(id);
    }
    const description = typeof criterion?.description === "string" ? criterion.description.trim() : "";
    if (!description) issues.push(`${label}: description is empty.`);
    else if (anyAcToken.test(description)) issues.push(`${label}: description carries an acceptance id; ids are supplied only in the id field.`);
    if (criterion?.testRequirement !== undefined) {
      const requirement = typeof criterion.testRequirement === "string" ? criterion.testRequirement.trim() : "";
      const rest = id && requirement.startsWith(`${id} `) ? requirement.slice(id.length).trim() : undefined;
      if (rest === undefined || !rest) issues.push(`${label}: test requirement must start with "${id} " followed by its name.`);
      else if (anyAcToken.test(rest)) issues.push(`${label}: test requirement carries a second acceptance id.`);
    }
  });
  (scope ?? []).forEach((entry, position) => {
    const text = typeof entry === "string" ? entry.trim() : "";
    if (!text) issues.push(`Scope criterion ${position + 1} is empty.`);
    else if (anyAcToken.test(text)) issues.push(`Scope criterion ${position + 1} carries an acceptance id; scope criteria are not test requirements.`);
  });
  return issues;
}

export function canonicalAcceptanceCriteria(contract: CanonicalAcceptanceContract, classification: MissionClassification): AcceptanceDerivation {
  const issues = canonicalAcceptanceIssues(contract);
  if (issues.length > 0) throw new AcceptanceContractError(issues);
  const behaviour: AcceptanceCriterion[] = contract.criteria.map((criterion) => ({
    id: criterion.id,
    description: criterion.description.trim(),
    verification: "NAMED_TEST",
    status: "PENDING",
  }));
  return { criteria: [...behaviour, { ...regressionCriterion(classification), id: regressionCriterionId }] };
}

export function canonicalTestName(criterion: CanonicalAcceptanceCriterion): string | undefined {
  return criterion.testRequirement?.trim().slice(criterion.id.length).trim() || undefined;
}

function regressionCriterion(classification: MissionClassification): Omit<AcceptanceCriterion, "id"> {
  const preserving = classification.type === "REFACTOR" || classification.type === "PERFORMANCE" || classification.constraints.some((item) => /without changing/i.test(item));
  return {
    description: preserving ? "Existing behaviour is preserved: the full regression suite passes with no patch-induced failures." : "No existing behaviour regresses: the full regression suite passes with no patch-induced failures.",
    verification: "FULL_REGRESSION",
    status: "PENDING",
  };
}

export function criterionId(index: number): string {
  return `AC-${String(index).padStart(2, "0")}`;
}

function normalizeClause(clause: string): string {
  let text = clause.trim().replace(/[.!?]+$/, "").replace(/\s+/g, " ");
  text = text.replace(/^(?:and|but|then|so)\s+/i, "");
  text = text.replace(/^keeping\b/i, "Keep").replace(/^making\b/i, "Make").replace(/^showing\b/i, "Show").replace(/^adding\b/i, "Add");
  return text.charAt(0).toUpperCase() + text.slice(1);
}
