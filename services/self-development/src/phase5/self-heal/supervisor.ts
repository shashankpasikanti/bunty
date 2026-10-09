import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { BuntyId } from "../../../../../packages/contracts/src/ids.js";
import type { AutopilotResult } from "../autopilot/autopilot.js";
import type { FailureClass, FailureLayer } from "../error-intelligence.js";
import { FailurePatternStore, loadSelfHealPatterns, resolvedPatternIdFor, type PatternEnvironment } from "../failure-patterns.js";
import { SELF_HEAL_AUTHORITY, type SafeAutoFix } from "./classes.js";
import { DevelopmentCheckpointError, DevelopmentCheckpointStore, reconcileCheckpoint, stateHashes, type CandidateStatus, type DevelopmentCheckpoint, type RepoFacts } from "./dev-checkpoint.js";
import { diagnose, type Diagnosis, type IncidentFacts, type MissionFacts, type WorkFacts } from "./diagnosis.js";
import { bottlenecks, PerformanceStore, type BottleneckReport, type LedgerMetrics, type PerformanceRecord, type PerformanceRecorder, type ResourceSample } from "./performance.js";
import { authorizeRepair, gateDecision, modelCallAllowed } from "./self-heal-policy.js";
import { CLOSED_STATES, SelfHealStateError, SelfHealStore, type SelfHealCycle, type SelfHealState } from "./self-heal-state.js";

/**
 * DEC-043 self-heal supervisor. It loops the certified autopilot (which stays single-shot and unchanged), diagnoses every
 * technical stop deterministically, and acts only under the owner's standing policy: approve a proposal that passed every
 * gate, merge accepted work without force, replan a slice whose failure is PROVEN, wait out resources or a provider, and
 * complete a mission after parent verification passed. Everything else stops with HUMAN_REQUIRED and the evidence.
 * The supervisor never holds the project lease while the autopilot runs; the environment takes it around each action.
 * A repair that would change the certified core is never applied here (the policy stops for a human), so the successor
 * exact-HEAD gate is always run by a human.
 */
export interface ActionOutcome {
  readonly ok: boolean;
  readonly code: string;
  readonly detail: string;
  /** The action had already happened (ALREADY_MERGED, already accepted, already superseded): nothing was repeated. */
  readonly idempotent?: boolean;
  readonly commit?: string;
}

export interface GatheredEvidence {
  readonly head: string;
  readonly incident?: IncidentFacts & { readonly INCIDENT_ID?: string };
  readonly work?: WorkFacts;
  readonly mission?: MissionFacts;
  readonly resources?: { readonly ok: boolean; readonly issues: readonly string[] };
  readonly parentVerificationPassed: boolean;
  readonly acceptedCommits: readonly string[];
}

export interface ProposalCheck {
  readonly valid: boolean;
  readonly kind: string;
  readonly issues: readonly string[];
}

export interface SelfHealEnvironment {
  readonly root: string;
  readonly projectId: BuntyId<"PRJ">;
  readonly owner: string;
  readonly now: () => string;
  readonly environment: PatternEnvironment;
  /** Frozen-core and protected paths (a repair touching one is only proposed). */
  readonly protectedPaths: readonly string[];
  readonly recorder: PerformanceRecorder;
  runAutopilot(): Promise<AutopilotResult>;
  gather(result: AutopilotResult): Promise<GatheredEvidence>;
  repoFacts(): Promise<RepoFacts>;
  validateProposal(workId: string): Promise<ProposalCheck>;
  approveWork(workId: string, reason: string): Promise<ActionOutcome>;
  merge(workId: string): Promise<ActionOutcome>;
  replan(missionId: string, reason: string): Promise<ActionOutcome>;
  complete(missionId: string): Promise<ActionOutcome>;
  resources(): Promise<{ readonly ok: boolean; readonly issues: readonly string[]; readonly sample: ResourceSample }>;
  sleep(ms: number): Promise<void>;
  /** Work-ledger metrics for the performance record (optional). */
  workMetrics?(workId: string, since: string): LedgerMetrics | undefined;
}

export interface SelfHealOptions {
  readonly maxIterations?: number;
  readonly waitMs?: number;
  readonly maxWaits?: number;
  readonly runId?: string;
  readonly log?: (line: string) => void;
}

export type SelfHealStatus = "COMPLETE" | "HUMAN_REQUIRED" | "PAUSED" | "IDLE" | "STATE_DIVERGENCE";

export interface SelfHealReport {
  readonly status: SelfHealStatus;
  readonly messages: readonly string[];
  readonly actions: readonly string[];
  readonly diagnosis: Diagnosis | null;
  readonly reasons: readonly string[];
  readonly cycleId: string | null;
  readonly modelCalls: number;
  readonly recovered: string | null;
  readonly lastResult: AutopilotResult | null;
  readonly performance: PerformanceRecord;
  readonly bottlenecks: BottleneckReport;
  readonly nextAction: string;
  readonly exitCode: 0 | 2 | 3;
}

const REPAIR_PATH: readonly SelfHealState[] = ["TECHNICAL_BLOCKED", "DIAGNOSING", "ROOT_CAUSE_ASSESSED", "REPAIR_AUTHORIZED", "REPAIRING"];
const SELF_HEAL_COMMAND = "node scripts/bunty.mjs autopilot --as USR-<YOU> --project PRJ-BUNTY --self-heal";

export async function runSelfHeal(env: SelfHealEnvironment, options: SelfHealOptions = {}): Promise<SelfHealReport> {
  const maxIterations = options.maxIterations ?? 24;
  const waitMs = options.waitMs ?? 60_000;
  const maxWaits = options.maxWaits ?? 10;
  const runId = options.runId ?? `RUN-SH${Date.parse(env.now()).toString(36).toUpperCase().padStart(10, "0")}`;
  const log = options.log ?? (() => undefined);
  const recorder = env.recorder;
  const messages: string[] = [];
  const actions: string[] = [];
  const say = (line: string) => {
    messages.push(line);
    log(line);
  };

  const store = new SelfHealStore(env.root, env.projectId, env.now);
  const checkpoints = new DevelopmentCheckpointStore(env.root, env.projectId, env.now);
  const patterns = FailurePatternStore.forProject(env.root, env.projectId);
  const performance = new PerformanceStore(env.root, env.projectId, env.now);
  patterns.seed(loadSelfHealPatterns(env.root, env.projectId));
  recordHistoricalGates(env.root, performance);

  let modelCalls = 0;
  let lastResult: AutopilotResult | null = null;
  let diagnosis: Diagnosis | null = null;
  let reasons: string[] = [];
  let cycleId: string | null = null;
  let recovered: string | null = null;
  let current: { missionId: string | null; sliceId: string | null; workId: string | null } = { missionId: null, sliceId: null, workId: null };

  const checkpoint = async (reason: string, candidateStatus?: CandidateStatus): Promise<DevelopmentCheckpoint> => {
    const facts = await env.repoFacts();
    const cp = lastResult?.checkpoint;
    return recorder.timeSync("CHECKPOINT_WRITE_MS", () =>
      checkpoints.write({
        projectId: env.projectId,
        reason,
        facts,
        hashes: stateHashes(env.root, env.projectId),
        missionId: cp?.CURRENT_MISSION ?? current.missionId,
        sliceId: cp?.CURRENT_SLICE ?? current.sliceId,
        workId: cp?.CURRENT_WORK_ID ?? current.workId,
        stage: cp?.CURRENT_STAGE ?? null,
        lastSafeStage: cp?.LAST_SUCCESSFUL_STAGE ?? null,
        acceptedCommits: cp?.LAST_ACCEPTED_COMMIT ? [cp.LAST_ACCEPTED_COMMIT] : [],
        modelState: { MODEL_CALLS: modelCalls, COST_USD: 0 },
        ...(candidateStatus ? { candidateStatus } : {}),
      }),
    );
  };

  const finish = async (status: SelfHealStatus, nextAction: string): Promise<SelfHealReport> => {
    const exitCode: 0 | 2 | 3 = status === "COMPLETE" || status === "IDLE" ? 0 : status === "PAUSED" ? 3 : 2;
    try {
      await checkpoint(`STOP: ${status}`);
    } catch {
      // the stop is reported even when the final checkpoint cannot be written
    }
    const ledger = current.workId && env.workMetrics ? env.workMetrics(current.workId, recorder.startedAt) : undefined;
    const record = recorder.finish({ runId, missionId: current.missionId, sliceId: current.sliceId, workId: current.workId, repairCycle: cycleId, ...(ledger ? { ledger } : {}) });
    performance.record(record);
    const report = bottlenecks([record]);
    store.event("SUPERVISOR_STOPPED", { RUN_ID: runId, STATUS: status, MODEL_CALLS: modelCalls, CYCLE_ID: cycleId, ACTIONS: actions, NEXT_ACTION: nextAction }, current.missionId ? { MISSION_ID: current.missionId } : {});
    say(`SELF_HEAL: ${status} after ${actions.length} action(s), ${modelCalls} model call(s); active ${Math.round(record.ACTIVE_EXECUTION_MS / 1000)}s of ${Math.round(record.TOTAL_ELAPSED_MS / 1000)}s.`);
    if (report.SLOWEST_STAGE) say(`SLOWEST_STAGE: ${report.SLOWEST_STAGE.METRIC} ${Math.round(report.SLOWEST_STAGE.MS / 1000)}s`);
    return { status, messages, actions, diagnosis, reasons, cycleId, modelCalls, recovered, lastResult, performance: record, bottlenecks: report, nextAction, exitCode };
  };

  const close = (cycle: SelfHealCycle, to: SelfHealState, reason: string) => {
    let state = store.cycle(cycle.CYCLE_ID).STATE;
    if (CLOSED_STATES.includes(state)) return;
    if (state === "PAUSED" && to === "RUNNING") {
      store.transition(cycle.CYCLE_ID, "RESUME", reason);
      state = "RESUME";
    }
    store.transition(cycle.CYCLE_ID, to, reason);
  };

  // 1. Restart: never trust the checkpoint blindly.
  store.event("SUPERVISOR_STARTED", { RUN_ID: runId, OWNER: env.owner, AUTHORITY: SELF_HEAL_AUTHORITY });
  let previous: DevelopmentCheckpoint | null;
  try {
    previous = recorder.timeSync("CHECKPOINT_LOAD_MS", () => checkpoints.latest());
  } catch (error) {
    if (!(error instanceof DevelopmentCheckpointError) && !(error instanceof SelfHealStateError)) throw error;
    reasons = [error.message];
    say(`STATE_DIVERGENCE: ${error.message}`);
    return finish("STATE_DIVERGENCE", "Human decision: the self-heal checkpoint failed verification; inspect artifacts/phase5/<PRJ>/self-heal/ before any further run.");
  }
  if (previous) {
    const started = Date.now();
    const reconciliation = reconcileCheckpoint(previous, await env.repoFacts(), stateHashes(env.root, env.projectId));
    recorder.recovery.CRASH_RECOVERY_MS += Date.now() - started;
    if (reconciliation.divergences.length > 0) {
      reasons = [...reconciliation.divergences];
      store.event("STATE_DIVERGENCE", { DIVERGENCES: reconciliation.divergences });
      for (const line of reconciliation.divergences) say(`STATE_DIVERGENCE: ${line}`);
      return finish("STATE_DIVERGENCE", "Human decision: recorded state disagrees with Git or the stable tags; nothing was guessed or changed. Inspect the divergence above before any further run.");
    }
    current = { missionId: previous.MISSION_ID, sliceId: previous.SLICE_ID, workId: previous.WORK_ID };
    const unfinished = store.unfinishedActions();
    if (previous.MISSION_ID) {
      recovered = `Recovered mission ${previous.MISSION_ID}. Last verified stage: ${previous.LAST_SAFE_STAGE ?? "none"}. Resuming from: ${previous.STAGE ?? "the next safe stage"}. No model call repeated.`;
      say(recovered);
    }
    for (const key of unfinished) say(`An interrupted action (${key}) is checked before it could run again; a completed one is never repeated.`);
  }
  const open = store.openCycle();
  let pending: SelfHealCycle | undefined = open && open.STATE === "REPAIRING" && open.FACTS.REPAIR_ACTION === "AUTO_REPLAN" ? open : undefined;
  if (open?.STATE === "PAUSED") close(open, "RUNNING", "Resumed after a safe pause.");

  // 2. Freeze before any change.
  await checkpoint("FREEZE_BEFORE_CHANGE");

  let waits = 0;
  let lastKey = "";
  let repeats = 0;
  let acted = false;

  const runOnce = async <T>(key: string, act: () => Promise<ActionOutcome>): Promise<ActionOutcome> => {
    if (store.actionCompleted(key)) {
      recorder.count("TESTS_AVOIDED_BY_SAFE_RESUME");
      return { ok: true, code: "ALREADY_DONE", detail: `${key} was completed before; it is not repeated.`, idempotent: true };
    }
    store.actionStarted(key);
    const outcome = await act();
    if (outcome.ok) store.actionCompletedNow(key, { CODE: outcome.code, ...(outcome.commit ? { COMMIT: outcome.commit } : {}), IDEMPOTENT: outcome.idempotent === true });
    return outcome;
  };

  const resolvePending = (cycle: SelfHealCycle, proposal: ProposalCheck, workId: string) => {
    const facts = cycle.FACTS as { DIAGNOSIS?: Diagnosis; STOPPED_WORK?: WorkFacts; INCIDENT?: GatheredEvidence["incident"] };
    store.transition(cycle.CYCLE_ID, "FOCUSED_VERIFY", `${workId}: focused acceptance tests passed (proposal gate ${proposal.kind}).`);
    store.transition(cycle.CYCLE_ID, "FULL_VERIFY", `${workId}: full regression passed.`);
    store.transition(cycle.CYCLE_ID, "SECURITY_VERIFY", `${workId}: security check passed.`);
    store.transition(cycle.CYCLE_ID, "RECERTIFY_IF_REQUIRED", facts.DIAGNOSIS?.RECERTIFICATION_REQUIRED ? "Recertification required." : "The repair stayed inside the approved mission scope; no certified-core change, no recertification.");
    store.transition(cycle.CYCLE_ID, "RESUME", `Replacement ${workId} verified.`);
    store.transition(cycle.CYCLE_ID, "RUNNING", "Self-heal cycle resolved.");
    const d = facts.DIAGNOSIS;
    if (!d) return;
    const at = env.now();
    if (d.KNOWN_PATTERN) {
      patterns.recordReuse(d.KNOWN_PATTERN as BuntyId<"PAT">, "SUCCESS", at);
    } else {
      const stopped = facts.STOPPED_WORK;
      patterns.recordResolution(
        {
          PATTERN_ID: resolvedPatternIdFor(env.projectId, d.FAILURE_SIGNATURE),
          PROJECT_ID: env.projectId,
          LESSON_ID: cycle.CYCLE_ID,
          INCIDENT_IDS: facts.INCIDENT?.INCIDENT_ID ? [facts.INCIDENT.INCIDENT_ID as BuntyId<"INC">] : [],
          CLASSES: facts.INCIDENT ? [facts.INCIDENT.CLASS as FailureClass] : [],
          LAYERS: facts.INCIDENT ? [facts.INCIDENT.LAYER as FailureLayer] : [],
          FAILURE_PATTERN: `${stopped?.workId ?? "A work order"} stopped with ${d.FAILURE_CODE}: ${d.ROOT_CAUSE}`,
          REMEDIATION: `AUTO_REPLAN under ${SELF_HEAL_AUTHORITY}; replacement ${workId}.`,
          VERIFICATION: `${workId} passed the proposal gate at HEAD (focused, full regression, security).`,
          EVIDENCE: [...d.EVIDENCE],
          SCOPE: "PROJECT",
          STATUS: "ACTIVE",
          SOURCE: "RESOLVED_INCIDENT",
          FAILURE_SIGNATURE: d.FAILURE_SIGNATURE,
          ROOT_CAUSE_CLASS: d.ROOT_CAUSE_CLASS,
          ROOT_CAUSE: d.ROOT_CAUSE,
          ENVIRONMENT: [env.environment],
          APPLICABILITY_RULE: { ...(stopped ? { WORK_IDS: [stopped.workId] } : {}), ...(stopped?.haltCode ? { HALT_CODES: [stopped.haltCode] } : {}), ...(stopped?.disposition ? { DISPOSITIONS: [stopped.disposition] } : {}) },
          REPAIR: { ACTION: "AUTO_REPLAN", DESCRIPTION: "Supersede the stopped work order and plan a fresh one for the same slice at HEAD." },
          DO_NOT_RETRY_RULE: { MAX_FAILED_REUSE: 1, DESCRIPTION: "A failed reuse means the remembered cause no longer explains the failure." },
        },
        at,
      );
    }
    say(`Self-heal cycle ${cycle.CYCLE_ID} resolved: ${workId} passed focused, full regression and security verification.`);
  };

  const failPending = (cycle: SelfHealCycle, reason: string) => {
    if (CLOSED_STATES.includes(store.cycle(cycle.CYCLE_ID).STATE)) return;
    store.transition(cycle.CYCLE_ID, "UNRESOLVED", reason);
    const known = (cycle.FACTS.DIAGNOSIS as Diagnosis | undefined)?.KNOWN_PATTERN;
    if (known) patterns.recordReuse(known as BuntyId<"PAT">, "FAILED", env.now());
    say(`Self-heal cycle ${cycle.CYCLE_ID} did not resolve the failure: ${reason}`);
  };

  for (let iteration = 0; iteration < maxIterations; iteration += 1) {
    const result = await env.runAutopilot();
    lastResult = result;
    modelCalls += result.modelCalls;
    for (const action of result.actions) if (action === "REVERIFY" || action === "REPLAY") recorder.count("MODEL_CALLS_AVOIDED_BY_RECOVERY");
    const cp = result.checkpoint;
    current = { missionId: cp?.CURRENT_MISSION ?? current.missionId, sliceId: cp?.CURRENT_SLICE ?? current.sliceId, workId: cp?.CURRENT_WORK_ID ?? current.workId };
    await checkpoint(`AFTER_AUTOPILOT: ${result.outcome}${result.gate ? ` ${result.gate}` : ""}`);

    const key = JSON.stringify([result.outcome, result.gate, cp?.CURRENT_STAGE ?? null, cp?.CURRENT_WORK_ID ?? null, cp?.PENDING_APPROVAL?.REF ?? null, result.incident?.ERROR_ID ?? null]);
    repeats = key === lastKey && !acted ? repeats + 1 : 0;
    lastKey = key;
    acted = false;
    if (repeats >= 2 && result.outcome !== "WAITING") {
      reasons = ["Repeated non-progress: the autopilot stopped at the same point three times without a self-heal action in between."];
      say(reasons[0]!);
      return finish("HUMAN_REQUIRED", result.nextAction);
    }

    const workId = cp?.PENDING_APPROVAL?.REF ?? cp?.CURRENT_WORK_ID ?? null;
    if (pending && result.outcome === "HUMAN_GATE" && result.gate === "WORK_ORDER_DECISION" && workId && workId !== pending.WORK_ID) {
      const proposal = await env.validateProposal(workId);
      if (proposal.valid) resolvePending(pending, proposal, workId);
      else failPending(pending, `Replacement ${workId} did not pass the proposal gate: ${proposal.issues.join(" ")}`);
      pending = undefined;
    } else if (pending && (result.outcome === "BLOCKED" || result.outcome === "ENVIRONMENT_BLOCKED")) {
      failPending(pending, `The run stopped again (${result.outcome}${result.gate ? ` ${result.gate}` : ""}).`);
      pending = undefined;
    }

    if (result.outcome === "IDLE") {
      return finish(actions.includes("COMPLETE") ? "COMPLETE" : "IDLE", result.nextAction);
    }
    if (result.outcome === "WAITING") {
      waits += 1;
      if (waits > maxWaits) {
        reasons = [`Still waiting after ${maxWaits} checks: ${result.nextAction}`];
        return finish("PAUSED", `Run ${SELF_HEAL_COMMAND} again later; state is checkpointed.`);
      }
      say(`Waiting (${waits}/${maxWaits}): ${result.messages.at(-1) ?? result.nextAction}`);
      await env.sleep(waitMs);
      recorder.wait("QUEUE", waitMs);
      continue;
    }

    if (result.outcome === "HUMAN_GATE") {
      const gate = result.gate ?? "HUMAN_DECISION";
      if (gate === "WORK_ORDER_RUN") {
        say("The replacement work order is planned; the run continues.");
        acted = true;
        continue;
      }
      if (gate === "WORK_ORDER_DECISION" && workId) {
        const proposal = await env.validateProposal(workId);
        const decision = gateDecision(gate, { proposalValid: proposal.valid, acceptanceUnchanged: true, scopeUnchanged: true });
        if (!decision.auto) {
          reasons = [decision.reason, ...proposal.issues];
          say(`HUMAN_REQUIRED at ${gate}: ${decision.reason}`);
          return finish("HUMAN_REQUIRED", result.nextAction);
        }
        const outcome = await runOnce(`APPROVE:${workId}`, () => env.approveWork(workId, `${decision.reason} Approved under ${SELF_HEAL_AUTHORITY}.`));
        if (!outcome.ok) {
          reasons = [outcome.detail];
          say(`HUMAN_REQUIRED: approving ${workId} was refused (${outcome.code}): ${outcome.detail}`);
          return finish("HUMAN_REQUIRED", result.nextAction);
        }
        actions.push(`APPROVE ${workId}`);
        store.event("AUTO_DECIDE", { WORK_ID: workId, DECISION: "APPROVE", AUTHORITY: SELF_HEAL_AUTHORITY, CODE: outcome.code, IDEMPOTENT: outcome.idempotent === true }, { WORK_ID: workId });
        say(`Approved ${workId}: ${decision.reason}`);
        acted = true;
        continue;
      }
      if (gate === "MERGE" && workId) {
        const decision = gateDecision(gate);
        const outcome = await runOnce(`MERGE:${workId}`, () => env.merge(workId));
        if (!outcome.ok) {
          reasons = [outcome.detail];
          const conflict = outcome.code === "MERGE_CONFLICT";
          say(`HUMAN_REQUIRED: ${conflict ? "the merge conflicts; it was aborted and is never forced or resolved by a model" : `the merge was refused (${outcome.code})`}: ${outcome.detail}`);
          return finish("HUMAN_REQUIRED", result.nextAction);
        }
        actions.push(`MERGE ${workId}`);
        store.event("AUTO_MERGE", { WORK_ID: workId, AUTHORITY: SELF_HEAL_AUTHORITY, CODE: outcome.code, COMMIT: outcome.commit ?? null, IDEMPOTENT: outcome.idempotent === true, REASON: decision.reason }, { WORK_ID: workId });
        say(outcome.idempotent ? `${workId} was already merged; nothing was merged twice.` : `Merged ${workId} (${outcome.code}) under ${SELF_HEAL_AUTHORITY}.`);
        await checkpoint(`MERGED ${workId}`, "MERGED");
        acted = true;
        continue;
      }
      if (gate === "MISSION_COMPLETION" && cp?.CURRENT_MISSION) {
        const evidence = await env.gather(result);
        const decision = gateDecision(gate, { parentVerificationPassed: evidence.parentVerificationPassed });
        if (!decision.auto) {
          reasons = [decision.reason];
          say(`HUMAN_REQUIRED at ${gate}: ${decision.reason}`);
          return finish("HUMAN_REQUIRED", result.nextAction);
        }
        const missionId = cp.CURRENT_MISSION;
        const outcome = await runOnce(`COMPLETE:${missionId}`, () => env.complete(missionId));
        if (!outcome.ok) {
          reasons = [outcome.detail];
          say(`HUMAN_REQUIRED: completing ${missionId} was refused (${outcome.code}): ${outcome.detail}`);
          return finish("HUMAN_REQUIRED", result.nextAction);
        }
        actions.push("COMPLETE");
        store.event("AUTO_COMPLETE", { MISSION_ID: missionId, AUTHORITY: SELF_HEAL_AUTHORITY, CODE: outcome.code }, { MISSION_ID: missionId });
        say(`Mission ${missionId} completed after parent verification passed.`);
        return finish("COMPLETE", "Run continue to select the next mission; it waits for human approval.");
      }
      reasons = [gateDecision(gate).reason];
      say(`HUMAN_REQUIRED at ${gate}: ${reasons[0]}`);
      return finish("HUMAN_REQUIRED", result.nextAction);
    }

    // BLOCKED or ENVIRONMENT_BLOCKED: a technical stop.
    const evidence = await env.gather(result);
    const d = diagnose({
      outcome: result.outcome,
      gate: result.gate,
      head: evidence.head,
      ...(evidence.incident ? { incident: evidence.incident } : {}),
      ...(evidence.work ? { work: evidence.work } : {}),
      ...(evidence.mission ? { mission: evidence.mission } : {}),
      ...(evidence.resources ? { resources: evidence.resources } : {}),
      patterns: patterns.list(),
      environment: env.environment,
      inHead: (await env.repoFacts()).inHead,
      protectedPaths: env.protectedPaths,
    });
    diagnosis = d;
    for (const line of d.EVIDENCE) log(`    ${line}`);
    const reopened = store.openCycle();
    let cycle: SelfHealCycle;
    if (reopened && reopened.FAILURE_SIGNATURE === d.FAILURE_SIGNATURE && REPAIR_PATH.indexOf(reopened.STATE) >= 0 && REPAIR_PATH.indexOf(reopened.STATE) <= REPAIR_PATH.indexOf("REPAIR_AUTHORIZED")) {
      cycle = reopened;
    } else {
      if (reopened && !CLOSED_STATES.includes(reopened.STATE) && reopened.STATE !== "PAUSED") store.transition(reopened.CYCLE_ID, "UNRESOLVED", "Superseded by a different failure after a restart.");
      cycle = store.start({ signature: d.FAILURE_SIGNATURE, evidenceKey: d.EVIDENCE_KEY, missionId: evidence.mission?.missionId ?? current.missionId, sliceId: evidence.work?.sliceId ?? current.sliceId, workId: evidence.work?.workId ?? current.workId, reason: `${result.outcome}${result.gate ? ` ${result.gate}` : ""}: ${d.FAILURE_CODE}` });
    }
    cycleId = cycle.CYCLE_ID;
    const walk = (to: SelfHealState, reason: string) => {
      const state = store.cycle(cycle.CYCLE_ID).STATE;
      if (REPAIR_PATH.indexOf(state) < REPAIR_PATH.indexOf(to)) store.transition(cycle.CYCLE_ID, to, reason);
    };
    walk("DIAGNOSING", "Collecting deterministic evidence.");
    store.fact(cycle.CYCLE_ID, "DIAGNOSIS", d);
    if (evidence.work) store.fact(cycle.CYCLE_ID, "STOPPED_WORK", evidence.work);
    if (evidence.incident) store.fact(cycle.CYCLE_ID, "INCIDENT", evidence.incident);
    walk("ROOT_CAUSE_ASSESSED", `${d.ROOT_CAUSE_CLASS} ${d.ROOT_CAUSE_STATUS}: ${d.ROOT_CAUSE}`);
    say(`Diagnosis: ${d.ROOT_CAUSE_CLASS} (${d.ROOT_CAUSE_STATUS})${d.KNOWN_PATTERN ? ` matching ${d.KNOWN_PATTERN}` : ""} — ${d.ROOT_CAUSE}`);

    const earlier = store.cyclesFor(d.FAILURE_SIGNATURE).filter((item) => item.CYCLE_ID !== cycle.CYCLE_ID);
    const authorization = authorizeRepair(d, { cycles: earlier.length, evidenceKeys: earlier.map((item) => item.EVIDENCE_KEY) }, { replanEligible: evidence.mission?.replanEligible ?? false });
    store.fact(cycle.CYCLE_ID, "AUTHORIZATION", authorization);
    if (!authorization.authorized) {
      reasons = [...authorization.reasons];
      store.transition(cycle.CYCLE_ID, authorization.stop, authorization.reasons.join(" "));
      for (const line of authorization.reasons) say(`${authorization.stop}: ${line}`);
      if (d.PROPOSED_REPAIR) say(`PROPOSED_REPAIR: ${d.PROPOSED_REPAIR}`);
      return finish(authorization.stop, authorization.stop === "PAUSED" ? `Run ${SELF_HEAL_COMMAND} again later; state is checkpointed.` : result.nextAction);
    }
    walk("REPAIR_AUTHORIZED", authorization.reasons.join(" "));
    recorder.repairCycles += 1;
    await checkpoint(`FREEZE_BEFORE_REPAIR ${cycle.CYCLE_ID}`);
    const action: SafeAutoFix = authorization.action;
    store.fact(cycle.CYCLE_ID, "REPAIR_ACTION", action);
    acted = true;

    if (action === "WAIT_FOR_RESOURCES" || action === "WAIT_FOR_PROVIDER") {
      walk("REPAIRING", action === "WAIT_FOR_RESOURCES" ? "Waiting for resources; no model call, no code change." : "Waiting for the provider; state preserved, no code change.");
      let ready = false;
      for (let attempt = 1; attempt <= maxWaits; attempt += 1) {
        await env.sleep(waitMs);
        recorder.wait(action === "WAIT_FOR_RESOURCES" ? "RESOURCE" : "PROVIDER", waitMs);
        const probe = await env.resources();
        recorder.sample(probe.sample);
        if (action === "WAIT_FOR_PROVIDER" || probe.ok) {
          ready = true;
          break;
        }
        say(`Resources still low (${attempt}/${maxWaits}): ${probe.issues.join("; ")}`);
      }
      if (!ready) {
        store.transition(cycle.CYCLE_ID, "PAUSED", `Resources did not recover after ${maxWaits} checks.`);
        reasons = [`Resources did not recover after ${maxWaits} checks.`];
        return finish("PAUSED", `Free memory or disk, then run ${SELF_HEAL_COMMAND}; state is checkpointed.`);
      }
      store.transition(cycle.CYCLE_ID, "RESUME", "No code changed; verification is unchanged and the same run continues.");
      store.transition(cycle.CYCLE_ID, "RUNNING", "Resumed.");
      actions.push(action);
      say(action === "WAIT_FOR_RESOURCES" ? "Resources recovered; resuming the same run." : "Resuming after the provider wait; no model call was repeated.");
      continue;
    }
    if (action === "ENGINE_RECOVERY") {
      walk("REPAIRING", "The certified autopilot recovers on its own (re-verify or replay of the preserved candidate).");
      store.transition(cycle.CYCLE_ID, "RESUME", "No code changed by the supervisor.");
      store.transition(cycle.CYCLE_ID, "RUNNING", "Resumed.");
      actions.push(action);
      continue;
    }
    // AUTO_REPLAN
    const missionId = evidence.mission?.missionId;
    const stopped = evidence.work?.workId;
    if (!missionId || !stopped || !modelCallAllowed(d, authorization)) {
      reasons = ["The replan target or the model-call authorization is missing."];
      store.transition(cycle.CYCLE_ID, "HUMAN_REQUIRED", reasons[0]!);
      return finish("HUMAN_REQUIRED", result.nextAction);
    }
    const reason = `AUTO_REPLAN_BY=${SELF_HEAL_AUTHORITY}: ${d.ROOT_CAUSE_CLASS} ${d.ROOT_CAUSE_STATUS}${d.KNOWN_PATTERN ? ` (${d.KNOWN_PATTERN})` : ""}; cycle ${cycle.CYCLE_ID}; ${stopped} stays history.`;
    const outcome = await runOnce(`REPLAN:${stopped}`, () => env.replan(missionId, reason));
    if (!outcome.ok) {
      reasons = [outcome.detail];
      store.transition(cycle.CYCLE_ID, "HUMAN_REQUIRED", `Replan refused (${outcome.code}): ${outcome.detail}`);
      say(`HUMAN_REQUIRED: the replan was refused (${outcome.code}): ${outcome.detail}`);
      return finish("HUMAN_REQUIRED", result.nextAction);
    }
    walk("REPAIRING", `${stopped} superseded; a fresh work order for the same slice is planned at HEAD (${outcome.code}).`);
    store.event("AUTO_REPLAN", { MISSION_ID: missionId, SUPERSEDED_WORK_ID: stopped, AUTO_REPLAN_BY: SELF_HEAL_AUTHORITY, CYCLE_ID: cycle.CYCLE_ID, KNOWN_PATTERN: d.KNOWN_PATTERN, IDEMPOTENT: outcome.idempotent === true }, { MISSION_ID: missionId, WORK_ID: stopped });
    actions.push(`REPLAN ${stopped}`);
    say(`Replanned: ${stopped} stays as history; the slice gets a fresh work order at HEAD.`);
    pending = store.cycle(cycle.CYCLE_ID);
  }
  reasons = [`The self-heal iteration budget (${maxIterations}) was used up.`];
  return finish("PAUSED", `Run ${SELF_HEAL_COMMAND} again; state is checkpointed.`);
}

/** Records the step timings of every committed-to-disk certification gate log once, as historical evidence. */
function recordHistoricalGates(root: string, performance: PerformanceStore): void {
  const dir = join(root, "artifacts", "certification");
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir).filter((item) => /^gate-v\d+-[0-9a-f]{40}\.log$/.test(item)).sort()) {
    try {
      performance.recordHistoricalGate(`artifacts/certification/${name}`, readFileSync(join(dir, name), "utf8"));
    } catch {
      // a gate log that cannot be read is simply not historical evidence
    }
  }
}
