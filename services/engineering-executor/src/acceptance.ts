import { isConstraintSentence, isDescriptionSentence, isProcessSentence, splitSentences } from "./mission-classifier.js";
import type { AcceptanceCriterion, MissionClassification } from "./types.js";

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

export function criterionId(index: number): string {
  return `AC-${String(index).padStart(2, "0")}`;
}

function normalizeClause(clause: string): string {
  let text = clause.trim().replace(/[.!?]+$/, "").replace(/\s+/g, " ");
  text = text.replace(/^(?:and|but|then|so)\s+/i, "");
  text = text.replace(/^keeping\b/i, "Keep").replace(/^making\b/i, "Make").replace(/^showing\b/i, "Show").replace(/^adding\b/i, "Add");
  return text.charAt(0).toUpperCase() + text.slice(1);
}
