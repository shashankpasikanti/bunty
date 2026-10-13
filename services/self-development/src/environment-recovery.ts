import type { BuntyId } from "../../../packages/contracts/src/ids.js";
import type { ChangePackage } from "./change-package.js";
import { detectHistoricalProcessInterruption, detectHistoricalSuspension, type InterruptionEvidence } from "./host-suspend.js";
import { isEnvironmentInterruption } from "./phase5/error-intelligence.js";
import type { HarnessRemediation } from "./phase5/harness-remediations.js";
import { MAX_MISSION_ENVIRONMENT_RECOVERIES } from "./phase5/mission-limits.js";

/**
 * ENVIRONMENT_RECOVERY (DEC-036). A preserved candidate whose verification was interrupted by the host or environment is
 * verified again: same WORK_ID, PATCH_ID, baseline, mission, slice and scope; no new patch and no coding-model call.
 * Three separate counters bound it: implementation repairs, verification runs and environment recoveries.
 */
export const MAX_ENVIRONMENT_RECOVERIES = MAX_MISSION_ENVIRONMENT_RECOVERIES;

interface Entry {
  readonly event: string;
  readonly ids?: Readonly<Record<string, unknown>>;
  readonly data: unknown;
}

export interface WorkOrderCounters {
  /** Coding-model repair calls actually authorized, plus the executor's in-run repair retries. */
  readonly REPAIR_COUNT: number;
  /** BUNTY verification runs that started (VERIFIED entries), excluding stale-base replay verifications. */
  readonly VERIFICATION_RUN_COUNT: number;
  /** Environment recoveries whose re-verification actually started; preflight-blocked ones do not count. */
  readonly ENVIRONMENT_RECOVERY_COUNT: number;
  /** Stale-base replays (DEC-037) whose verification actually started; counted apart from verification runs. */
  readonly STALE_BASE_REPLAY_COUNT: number;
  readonly MODEL_CALLS: number;
}

export function workOrderCounters(entries: readonly Entry[]): WorkOrderCounters {
  let recoveries = 0;
  let replays = 0;
  let verified = 0;
  let open = false;
  let replaying = false;
  for (const entry of entries) {
    if (entry.event === "ENVIRONMENT_RECOVERY_STARTED") open = true;
    if (entry.event === "STALE_BASE_REPLAY_STARTED") replaying = true;
    if (entry.event !== "VERIFIED") continue;
    if (open) {
      recoveries += 1;
      open = false;
    }
    if (replaying) {
      replays += 1;
      replaying = false;
    } else {
      verified += 1;
    }
  }
  return {
    REPAIR_COUNT: entries.filter((entry) => entry.event === "REPAIR_AUTHORIZED").length + entries.filter((entry) => entry.event === "EXECUTOR_RUN").reduce((sum, entry) => sum + ((entry.data as { budget?: { retries?: number } }).budget?.retries ?? 0), 0),
    VERIFICATION_RUN_COUNT: verified,
    ENVIRONMENT_RECOVERY_COUNT: recoveries,
    STALE_BASE_REPLAY_COUNT: replays,
    MODEL_CALLS:
      entries.filter((entry) => entry.event === "USAGE_RECORDED").reduce((sum, entry) => sum + ((entry.data as { modelCalls?: number }).modelCalls ?? 0), 0) +
      entries.filter((entry) => entry.event === "RUN_INTERRUPTED").reduce((sum, entry) => sum + ((entry.data as { executorModelCalls?: number }).executorModelCalls ?? 0), 0),
  };
}

export function environmentRecoveryCountFor(entries: readonly Entry[], code: string, remediationId?: string): number {
  let count = 0;
  let open = false;
  for (const entry of entries) {
    if (entry.event === "ENVIRONMENT_RECOVERY_STARTED") {
      const data = entry.data as { code?: string; remediationId?: string | null };
      open = data.code === code && (data.remediationId ?? null) === (remediationId ?? null);
      continue;
    }
    if (entry.event === "VERIFIED" && open) {
      count += 1;
      open = false;
    }
  }
  return count;
}

/** The engine's own environment halt (DEC-036 and later), or its repeated-interruption and verification-run limits. */
export function environmentHaltCode(entries: readonly Entry[]): string | null {
  const halted = entries.filter((entry) => entry.event === "HALTED").at(-1)?.data as { disposition?: string; code?: string } | undefined;
  if (typeof halted?.code !== "string") return null;
  if (halted.disposition === "ENVIRONMENT_RECOVERY" && isEnvironmentInterruption(halted.code)) return halted.code;
  return ["ENVIRONMENT_RECOVERY_EXHAUSTED", "VERIFICATION_RUN_LIMIT"].includes(halted.code) ? halted.code : null;
}

const STAGE_4_RESOURCE_HALT = "ENVIRONMENT_RESOURCE_BLOCKED before the full regression";
/** Any of these after the patch means verification did run or the candidate moved on, so the halt is not a clean resource stop. */
const AFTER_PATCH_CONFLICTS = ["VERIFIED", "REVIEWED", "PROPOSED", "PATCH_REFUSED", "PATCH_CREATED", "CANDIDATE_PRESERVED", "ENVIRONMENT_RECOVERY_STARTED", "STALE_BASE_REPLAY_STARTED", "REVERIFY_REFUSED", "REPAIR_AUTHORIZED", "REPAIR_REFUSED"];

/**
 * DEC-043 R1. The engine's first verification of a packaged patch stopped at the STAGE_4 resource preflight writes a
 * HALTED entry without a code (orchestrator, frozen), so the full regression never ran. This reads that stop from the
 * ledger alone: true when, after the last PATCH_CREATED, a measured STAGE_4 preflight was blocked, the engine recorded
 * ENVIRONMENT_RESOURCE_BLOCKED at STAGE_4 and then halted that same patch, in that order, with nothing else recorded for
 * the patch. false when the ledger does not describe a STAGE_4 resource halt at all; a reason when it claims one but the
 * evidence conflicts (fail closed).
 */
function stage4ResourceHalt(entries: readonly Entry[], patchIndex: number, patchId: string): boolean | string {
  const after = entries.slice(patchIndex + 1).map((entry, offset) => ({ entry, index: patchIndex + 1 + offset }));
  const haltedAt = entries.map((entry) => entry.event).lastIndexOf("HALTED");
  const halted = haltedAt > patchIndex ? (entries[haltedAt]!.data as { reason?: unknown; code?: unknown; disposition?: unknown }) : undefined;
  if (typeof halted?.reason !== "string" || !halted.reason.startsWith(STAGE_4_RESOURCE_HALT)) return false;
  if (halted.code !== undefined || halted.disposition !== undefined) return `the STAGE_4 resource halt carries an unexpected code or disposition; it is not re-verified.`;
  if (entries[haltedAt]!.ids?.PATCH_ID !== patchId) return `the STAGE_4 resource halt names ${String(entries[haltedAt]!.ids?.PATCH_ID ?? "no patch")}, not ${patchId}; the evidence conflicts.`;
  const conflict = after.find(({ entry }) => AFTER_PATCH_CONFLICTS.includes(entry.event));
  if (conflict) return `${conflict.entry.event} is recorded after ${patchId}, so its STAGE_4 resource halt is not a clean stop; the evidence conflicts.`;
  const stage4 = (event: string, status?: string) =>
    after.find(({ entry }) => entry.event === event && (entry.data as { stage?: unknown }).stage === "STAGE_4" && (status === undefined || (entry.data as { status?: unknown }).status === status))?.index ?? -1;
  const preflightAt = stage4("RESOURCE_PREFLIGHT", "ENVIRONMENT_RESOURCE_BLOCKED");
  const blockedAt = stage4("ENVIRONMENT_RESOURCE_BLOCKED");
  if (preflightAt === -1 || blockedAt === -1) return `the STAGE_4 resource halt of ${patchId} has no measured blocked STAGE_4 preflight in the ledger; the evidence is insufficient.`;
  if (!(preflightAt < blockedAt && blockedAt < haltedAt)) return `the STAGE_4 preflight, block and halt of ${patchId} are out of order; the evidence conflicts.`;
  return true;
}

export interface PreservedCandidate {
  readonly changePackage: ChangePackage;
  readonly runId: BuntyId<"RUN">;
  readonly code: string;
  readonly interruption?: InterruptionEvidence;
  readonly remediationId?: string;
  readonly priorIncidentId?: string;
  readonly priorTestRunId?: string;
}

/**
 * Why the interrupted candidate of this work order may be verified again, or why not. Engine-recorded interruptions
 * qualify on their own; a pre-DEC-036 work order qualifies only through a protected remediation entry that names it and
 * its patch AND ledger evidence that proves the suspend (both are required).
 */
export function preservedCandidateFor(input: { readonly workId: string; readonly status: string; readonly entries: readonly Entry[]; readonly remediations: readonly HarnessRemediation[]; readonly commandTimeoutMs: number }): PreservedCandidate | { readonly reason: string } {
  const { workId, status, entries } = input;
  if (status !== "HUMAN_REVIEW_REQUIRED") return { reason: `${workId} is ${status}; only a stopped work order is re-verified.` };
  if (entries.some((entry) => entry.event === "PATCH_REFUSED" && (((entry.data as { status?: string }).status === "REJECTED_SECRET_CONTENT") || ((entry.data as { redactions?: readonly string[] }).redactions ?? []).length > 0))) return { reason: `${workId} refused secret content; that is a security event, never an environment recovery.` };
  const patchIndex = entries.map((entry) => entry.event).lastIndexOf("PATCH_CREATED");
  if (patchIndex === -1) {
    const produced = entries.filter((entry) => entry.event === "CANDIDATE_PRODUCED").length;
    return { reason: produced > 0 ? `${workId} produced ${produced} candidate patch${produced === 1 ? "" : "es"}, all reverted; no packaged patch survived to verify again.` : `${workId} has no packaged candidate patch (no PATCH_CREATED) to verify again.` };
  }
  const changePackage = entries[patchIndex]!.data as ChangePackage;
  const run = entries.slice(0, patchIndex).filter((entry) => entry.event === "EXECUTOR_RUN").at(-1)?.data as { runId?: string } | undefined;
  if (typeof run?.runId !== "string" || !/^RUN-[A-Z0-9]{10,}$/.test(run.runId)) return { reason: `${workId} has no executor run for ${changePackage.PATCH_ID}.` };
  const lastVerified = entries.filter((entry) => entry.event === "VERIFIED").at(-1)?.data as { TEST_RUN_ID?: string; PATCH_ID?: string; checks?: readonly { name?: string; status?: string; exitCode?: number | null; timedOut?: boolean; durationMs?: number; detail?: string }[] } | undefined;
  const base = { changePackage, runId: run.runId as BuntyId<"RUN">, ...(lastVerified?.TEST_RUN_ID ? { priorTestRunId: lastVerified.TEST_RUN_ID } : {}) };
  const engineCode = environmentHaltCode(entries);
  if (engineCode && isEnvironmentInterruption(engineCode)) return { ...base, code: engineCode };
  if (engineCode) return { reason: `${workId} stopped at ${engineCode}; a human decides how to continue.` };
  const resourceHalt = stage4ResourceHalt(entries, patchIndex, changePackage.PATCH_ID);
  if (resourceHalt === true) return { ...base, code: "VERIFICATION_NOT_RUN" };
  if (resourceHalt !== false) return { reason: `${workId}: ${resourceHalt}` };
  const remediation = input.remediations.find((item) => item.ACTION === "REVERIFY_PRESERVED_CANDIDATE" && item.WORK_IDS.includes(workId));
  if (!remediation) return { reason: `${workId} did not stop on an environment interruption, and no registered remediation names it.` };
  if (remediation.PATCH_ID !== changePackage.PATCH_ID) return { reason: `${remediation.REMEDIATION_ID} names ${remediation.PATCH_ID ?? "no patch"}, not ${changePackage.PATCH_ID}.` };
  if (lastVerified?.PATCH_ID !== changePackage.PATCH_ID) return { reason: `${workId} has no verification record for ${changePackage.PATCH_ID}.` };
  const interruption = detectHistoricalSuspension(lastVerified, input.commandTimeoutMs) ?? detectHistoricalProcessInterruption(lastVerified, input.commandTimeoutMs);
  if (!interruption) return { reason: `${remediation.REMEDIATION_ID} is registered, but the ledger of ${workId} does not prove an interrupted verification.` };
  return { ...base, code: remediation.CODE, interruption, remediationId: remediation.REMEDIATION_ID, ...(remediation.PRIOR_INCIDENT_ID ? { priorIncidentId: remediation.PRIOR_INCIDENT_ID } : {}) };
}
