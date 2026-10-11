import type { BuntyId } from "../../../../packages/contracts/src/ids.js";
import { acceptanceReadiness, proposeAcceptanceSpecDraft } from "./acceptance-spec-readiness.js";
import { CANONICAL_REGISTRY_PATHS, type CanonicalRegistries, type Candidate, type ControllerContext, missionFromCandidate, selectNextMission } from "./continue-controller.js";

export type CampaignStop =
  | "COUNT_REACHED"
  | "NO_ELIGIBLE_CAPABILITY"
  | "HUMAN_ACCEPTANCE_DECISION"
  | "HUMAN_MISSION_DECISION"
  | "HUMAN_WORK_DECISION"
  | "HUMAN_MERGE_DECISION"
  | "HUMAN_CAPABILITY_STATE_DECISION"
  | "HUMAN_DOCS_DECISION"
  | "SECURITY_EXCEPTION"
  | "DESTRUCTIVE_OR_PROD_ACTION"
  | "CREDENTIAL_REQUIRED"
  | "STALE_BASE_CONFLICT"
  | "RESOURCE_BLOCK"
  | "UNKNOWN_DEFECT"
  | "BUDGET_LIMIT";

export interface CampaignApprovals {
  readonly acceptanceSpec?: readonly string[];
  readonly mission?: readonly string[];
  readonly workOrder?: readonly string[];
  readonly merge?: readonly string[];
  readonly capabilityState?: readonly string[];
}

export interface CampaignStep {
  readonly stage: string;
  readonly capabilityId: string | null;
  readonly detail: string;
}

export interface CampaignPlan {
  readonly status: "STOPPED";
  readonly stop: CampaignStop;
  readonly completed: readonly string[];
  readonly steps: readonly CampaignStep[];
  readonly modelCalls: 0;
  readonly missionPersisted: false;
}

const approved = (ids: readonly string[] | undefined, id: string) => ids?.includes(id) === true;
const step = (stage: string, capabilityId: string | null, detail: string): CampaignStep => ({ stage, capabilityId, detail });

function registriesWithCompleted(registries: CanonicalRegistries, completed: readonly string[]): CanonicalRegistries {
  const completedSet = new Set(completed);
  return {
    ...registries,
    capabilities: registries.capabilities.map((capability) => completedSet.has(capability.CAPABILITY_ID) ? { ...capability, STATUS: "COMPLETE", VERIFICATION_LEVEL: "PROVEN" } : capability),
  };
}

function candidateStop(candidate: Candidate): CampaignStop | null {
  const text = [...candidate.executionReasons, candidate.backlog.TITLE].join(" ").toLowerCase();
  if (text.includes("credential")) return "CREDENTIAL_REQUIRED";
  if (text.includes("production") || text.includes("deploy") || text.includes("destructive")) return "DESTRUCTIVE_OR_PROD_ACTION";
  if (text.includes("security")) return "SECURITY_EXCEPTION";
  return null;
}

/** Deterministic campaign proof. It persists no mission and runs no implementation; human gates are explicit stops. */
export function planBoundedCampaign(context: ControllerContext, registries: CanonicalRegistries, input: { readonly count: number; readonly approvals?: CampaignApprovals; readonly now?: () => string }): CampaignPlan {
  const steps: CampaignStep[] = [];
  const completed: string[] = [];
  const max = Math.max(0, Math.floor(input.count));
  for (let index = 0; index < max; index += 1) {
    const view = registriesWithCompleted(registries, completed);
    const selection = selectNextMission(view, { root: context.root, projectId: context.projectId ?? view.policy.project_id });
    if (selection.kind !== "SELECTED") return { status: "STOPPED", stop: selection.kind === "NONE" ? "NO_ELIGIBLE_CAPABILITY" : "HUMAN_DOCS_DECISION", completed, steps, modelCalls: 0, missionPersisted: false };
    const cap = selection.candidate.capability.CAPABILITY_ID;
    steps.push(step("recommend", cap, selection.whySelected));
    const hardStop = candidateStop(selection.candidate);
    if (hardStop) return { status: "STOPPED", stop: hardStop, completed, steps, modelCalls: 0, missionPersisted: false };
    const mission = missionFromCandidate(selection.candidate, selection.whySelected, view, input.now?.() ?? new Date().toISOString());
    const readiness = acceptanceReadiness(context.root, mission, view, { canonicalRegistryPaths: Object.values(CANONICAL_REGISTRY_PATHS) });
    if (!readiness.ready) {
      const draft = proposeAcceptanceSpecDraft(context.root, mission, view, { canonicalRegistryPaths: Object.values(CANONICAL_REGISTRY_PATHS) });
      if (draft.kind !== "DRAFT") return { status: "STOPPED", stop: "HUMAN_DOCS_DECISION", completed, steps: [...steps, step("readiness", cap, draft.missing.join(" "))], modelCalls: 0, missionPersisted: false };
      steps.push(step("acceptance_proposal", cap, `${draft.spec.CRITERIA.length} source-backed criteria; human approval required`));
      if (!approved(input.approvals?.acceptanceSpec, cap)) return { status: "STOPPED", stop: "HUMAN_ACCEPTANCE_DECISION", completed, steps, modelCalls: 0, missionPersisted: false };
    } else {
      steps.push(step("readiness", cap, "committed acceptance spec validates"));
    }
    steps.push(step("mission", cap, `${mission.MISSION_ID} would be created only after human approval`));
    if (!approved(input.approvals?.mission, cap)) return { status: "STOPPED", stop: "HUMAN_MISSION_DECISION", completed, steps, modelCalls: 0, missionPersisted: false };
    steps.push(step("build_lifecycle_simulation", cap, "plan -> run -> verify -> review"));
    if (!approved(input.approvals?.workOrder, cap)) return { status: "STOPPED", stop: "HUMAN_WORK_DECISION", completed, steps, modelCalls: 0, missionPersisted: false };
    steps.push(step("merge_ordering", cap, "accepted work must be merged before final capability state"));
    if (!approved(input.approvals?.merge, cap)) return { status: "STOPPED", stop: "HUMAN_MERGE_DECISION", completed, steps, modelCalls: 0, missionPersisted: false };
    steps.push(step("capability_state_proposal", cap, "evidence-based proposal; human approval required"));
    if (!approved(input.approvals?.capabilityState, cap)) return { status: "STOPPED", stop: "HUMAN_CAPABILITY_STATE_DECISION", completed, steps, modelCalls: 0, missionPersisted: false };
    completed.push(cap);
  }
  return { status: "STOPPED", stop: "COUNT_REACHED", completed, steps, modelCalls: 0, missionPersisted: false };
}
