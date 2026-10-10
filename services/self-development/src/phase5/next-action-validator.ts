import type { WorkOrderStatus } from "../work-order.js";
import { humanCommand, referencedCommands, HUMAN_PLACEHOLDER } from "./human-actions.js";
import { activeWorkIds, MISSION_TRANSITIONS, parentVerified, type Mission } from "./mission-contract.js";
import type { ProposalGateResult } from "./proposal-gate.js";

export interface NextActionValidationInput {
  readonly mission: Mission;
  readonly nextAction: string;
  readonly workOrderStatuses?: Readonly<Record<string, WorkOrderStatus>>;
  readonly proposalGate?: ProposalGateResult;
}

export interface NextActionValidation {
  readonly ok: boolean;
  readonly issues: readonly string[];
}

export function missionCompletionAction(missionId: string): string {
  return `Human completion required: ${humanCommand("COMPLETE", { as: HUMAN_PLACEHOLDER, mission: missionId })}`;
}

export function completionCommandIssues(mission: Mission, workOrderStatuses: Readonly<Record<string, WorkOrderStatus>> = {}): readonly string[] {
  const issues: string[] = [];
  if (!MISSION_TRANSITIONS[mission.STATUS].includes("COMPLETE")) issues.push(`Mission ${mission.MISSION_ID} is ${mission.STATUS}; COMPLETE is legal only from HUMAN_APPROVAL.`);
  const required = activeWorkIds(mission);
  const notAccepted = required.filter((id) => workOrderStatuses[id] !== "ACCEPTED");
  if (required.length === 0) issues.push("Mission has no active governed work order.");
  if (notAccepted.length > 0) issues.push(`Mission cannot complete: work order(s) not ACCEPTED: ${notAccepted.join(", ")}.`);
  if (mission.SLICE_PLAN !== undefined) {
    const unlinked = mission.SLICE_PLAN.SLICES.filter((slice) => slice.WORK_ID === undefined).map((slice) => `SLICE-${String(slice.INDEX).padStart(2, "0")}`);
    if (unlinked.length > 0) issues.push(`Mission cannot complete: slice(s) ${unlinked.join(", ")} have no ACCEPTED work order.`);
    if (!parentVerified(mission)) issues.push("Mission cannot complete: parent-level verification of the full acceptance contract has not passed.");
  }
  return issues;
}

export function validateNextAction(input: NextActionValidationInput): NextActionValidation {
  const first = referencedCommands(input.nextAction)[0];
  if (!first) return { ok: true, issues: [] };
  const issues: string[] = [];
  if (first.cli === "bunty" && first.command === "complete") issues.push(...completionCommandIssues(input.mission, input.workOrderStatuses));
  if ((first.cli === "bunty" || first.cli === "self-dev") && first.command === "decide" && input.proposalGate && !input.proposalGate.valid) {
    issues.push(`DEC-041 blocks work-order decision: ${input.proposalGate.kind}: ${input.proposalGate.issues.join(" ")}`);
  }
  if (first.cli === "bunty" && first.command === "verify" && input.mission.SLICE_PLAN !== undefined && input.mission.STATUS !== "VERIFYING") {
    issues.push(`Mission ${input.mission.MISSION_ID} is ${input.mission.STATUS}; parent verification runs only from VERIFYING.`);
  }
  return { ok: issues.length === 0, issues };
}

export function explainInvalidNextAction(input: NextActionValidationInput): string | null {
  const validation = validateNextAction(input);
  return validation.ok ? null : `NEXT_ACTION_BLOCKED: ${validation.issues.join(" ")}`;
}
