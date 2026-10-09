import { candidateSentence, type RunFacts } from "../../run-facts.js";

/**
 * Operator-facing wording for the autopilot. Plain, short sentences; routine success may sound light, security and
 * failure stops stay serious. Internal IDs are never required to read these lines; they stay in the evidence block.
 */
const CLASS_WORDS: Readonly<Record<string, string>> = {
  CODE_DEFECT: "code",
  TEST_DEFECT: "test",
  HARNESS_DEFECT: "test-harness",
  CONTRACT_DEFECT: "work-order contract",
  MODEL_DEFECT: "model output",
  CONTEXT_DEFECT: "context",
  DEPENDENCY_FAILURE: "dependency",
  RESOURCE_EXHAUSTION: "resource",
  TIMEOUT: "timeout",
  NETWORK_FAILURE: "network",
  AUTH_FAILURE: "authentication",
  POLICY_DENIAL: "policy",
  SECURITY_EVENT: "security",
  DATA_QUALITY: "data-quality",
  EXTERNAL_PROVIDER: "provider",
  CONFIGURATION: "configuration",
  ENVIRONMENT: "environment",
  UNKNOWN: "unrecognised",
};

export const classWord = (failureClass: string): string => CLASS_WORDS[failureClass] ?? "unrecognised";

/** "SLICE-01" reads as "Slice 1" in conversation; the ID stays in the evidence. */
export const humanSlice = (label: string): string => label.replace(/^SLICE-0*(\d+)$/, "Slice $1");

export const DECIDE_COMMAND = "node scripts/bunty.mjs decide --as USR-<YOU> --decision APPROVE|REJECT";
export const AUTOPILOT_COMMAND = "node scripts/bunty.mjs autopilot --as USR-<YOU>";

const REVERIFY_AFTER_SUSPEND = "The previous verification was interrupted because the host was suspended. The candidate patch is preserved. I am verifying the same patch again; no model call is needed.";

export const operatorMessages = {
  resumedFrom: (stage: string) => `Picking up where I left off (I was at ${stage.toLowerCase().replaceAll("_", " ")}).`,
  continuing: (capability: string, backlog: string) => `Continuing ${capability} (${backlog}).`,
  newMission: (capability: string) => `I picked the next mission: ${capability}. It needs your approval before anything runs.`,
  sliced: (criteria: number, slices: number) => `This mission has ${criteria} acceptance criteria, too many for one bounded work order, so I cut it into ${slices} ordered slices.`,
  supersededKept: (count: number) => `${count} earlier refused work order${count === 1 ? " stays" : "s stay"} on record as historical evidence; ${count === 1 ? "it is" : "they are"} never retried.`,
  sliceReady: (label: string, first: string, last: string) => `${humanSlice(label)} (${first}..${last}) is ready.`,
  baselineRefreshed: (missing: boolean) => `Baseline was ${missing ? "missing" : "stale"}, so I refreshed it.`,
  preflightPassed: () => "All preflight checks passed.",
  plannedAndLinked: () => "Planned the work order and linked it to the mission.",
  relinked: () => "Found the work order I planned last time and linked it, so nothing was planned twice.",
  startingRun: () => "Starting governed implementation.",
  runFinished: (status: string, modelCalls: number) => `The governed run finished at ${status} (${modelCalls} model call${modelCalls === 1 ? "" : "s"}).`,
  synced: () => "Mission state is synchronised with the engine's evidence.",
  decisionGate: () => `The change is ready for your review. Approve or reject it with: ${DECIDE_COMMAND}`,
  mergeGate: (label: string, branch: string, workId: string) => `${humanSlice(label)} is accepted on ${branch}. Merging it is your call (BUNTY never merges on its own): node scripts/bunty.mjs merge --as USR-<YOU> --work ${workId}. Then run the autopilot again.`,
  parentPassed: () => "Parent verification passed: every slice together satisfies the full acceptance contract.",
  completionGate: () => "The mission is ready for your completion decision: node scripts/bunty.mjs complete --as USR-<YOU>",
  approvalGate: (missionId: string) => `Approve it with: node scripts/bunty.mjs approve --as USR-<YOU> --mission ${missionId}`,
  waiting: (detail: string) => `Waiting: ${detail}`,
  idle: (detail: string) => `Nothing to run right now. ${detail}`,
  environmentBlocked: () => "This machine is short on memory, disk or Docker capacity right now. I saved my place; run the autopilot again when there is room.",
  repeatedFailure: (failureClass: string) => `Build stopped because the same ${classWord(failureClass)} failure occurred twice. I will not retry blindly. Evidence is saved. Human review is required.`,
  budgetExhausted: () => "Build stopped: the automatic recovery budget is spent. Evidence is saved. Human review is required.",
  securityStop: (detail: string) => `SECURITY STOP. ${detail} Nothing further was run. Evidence is saved and a human must review it before BUNTY continues.`,
  policyStop: (detail: string) => `Stopped at a governance boundary: ${detail} This needs a human decision; BUNTY will not widen its own authority.`,
  humanDecision: (detail: string) => `A human decision is needed: ${detail}`,
  failure: (failureClass: string, detail: string) => `Build stopped on a ${classWord(failureClass)} failure: ${detail} Evidence is saved. Human review is required.`,
  blockedMission: (detail: string) => `The mission is blocked and waits for a human decision. ${detail}`,
  sliceRetried: (modelCalls: number) => `The blocked slice stopped on a known test-harness defect that is now fixed, not on the code. Its old work order (${modelCalls} model call${modelCalls === 1 ? "" : "s"}) stays on record as a failure; I am planning a fresh work order for the same slice with the same approval and scope.`,
  replacementPlanned: (label: string, workId: string) => `${humanSlice(label)} has a fresh work order (${workId}). I stopped before running it; run the autopilot again to start it.`,
  reverifying: () => REVERIFY_AFTER_SUSPEND,
  reverifyingAfter: (code: string) => (code === "HOST_SUSPENDED" ? REVERIFY_AFTER_SUSPEND : "The previous verification did not run to completion. The candidate patch is preserved. I am verifying the same patch again; no model call is needed."),
  processInterrupted: (patchId: string) => `BUNTY stopped after the candidate patch ${patchId} was created and before it was verified. The patch is preserved; I will verify the same patch again. No model call is needed.`,
  environmentRepeated: () => "Your machine is repeatedly interrupting verification. Work is saved.",
  staleBaseReplay: () => "The proposal was built on an older version of BUNTY. I am applying the same patch to the current version and verifying it again; no model call is needed.",
  staleBaseConflict: (reason: string) => `The proposal was built on an older version of BUNTY and cannot be replayed safely: ${reason} No model call was made. You decide: plan a fresh work order with node scripts/bunty.mjs replan --as USR-<YOU> --mission <MISSION_ID> --reason "...", or node scripts/bunty.mjs cancel --as USR-<YOU> --mission <MISSION_ID>.`,
  /** With the run's facts (DEC-042) the text says what happened to its candidates instead of assuming it. */
  disposition: (disposition: string, facts?: RunFacts) => {
    const base = DISPOSITION_WORDS[disposition] ?? `The run ended as ${disposition}.`;
    if (!facts) return base;
    if (disposition === "HARNESS_RECOVERY" && facts.CANDIDATES_PRODUCED > 0) return `The run stopped on a test-harness problem recorded in the focused-test evidence. ${candidateSentence(facts)}`;
    return `${base.replace(/ No model repair was attempted\.$/, "")} ${candidateSentence(facts)}`;
  },
};

const DISPOSITION_WORDS: Readonly<Record<string, string>> = {
  IMPLEMENTATION_REPAIR_REQUIRED: "The change failed a concrete check; a repair needs that evidence and the repair budget.",
  VERIFICATION_CONTINUE: "Verification found nothing a model repair could fix.",
  HARNESS_RECOVERY: "The run stopped on a test-harness problem, not on the code. No model repair was attempted.",
  ENVIRONMENT_RECOVERY: "The run stopped because this machine lacked resources or interrupted verification. No model repair was attempted.",
  POLICY_BLOCK: "The run stopped at a policy boundary. No model repair was attempted.",
  HUMAN_DECISION: "The run needs a human decision before anything else is tried.",
};
