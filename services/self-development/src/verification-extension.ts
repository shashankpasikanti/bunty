import type { LedgerEntry } from "./audit-ledger.js";
import { workOrderCounters } from "./environment-recovery.js";

export const MAX_HUMAN_VERIFICATION_EXTENSIONS = 1;

export interface VerificationExtensionInput {
  readonly entries: readonly LedgerEntry[];
  readonly workId: string;
  readonly patchId: string;
  readonly status: string;
  readonly actor: string;
  readonly reason: string;
  readonly head: string;
  readonly attestationValid: boolean;
  readonly attestationId?: string;
  readonly maxVerificationRuns: number;
  readonly provenHarnessRecovery?: (code: string) => boolean;
}

export interface VerificationExtensionDecision {
  readonly valid: boolean;
  readonly issues: readonly string[];
  readonly priorRunCount: number;
}

export interface VerificationExtensionRecord {
  readonly HUMAN_ACTOR: string;
  readonly REASON: string;
  readonly WORK_ID: string;
  readonly PATCH_ID: string;
  readonly PRIOR_RUN_COUNT: number;
  readonly ALLOWED_ADDITIONAL_RUNS: 1;
  readonly HEAD: string;
  readonly ATTESTATION_ID: string;
  readonly timestamp: string;
}

const id = (entry: LedgerEntry | undefined, key: "WORK_ID" | "PATCH_ID"): string | undefined => {
  if (!entry) return undefined;
  const value = entry.ids?.[key];
  if (typeof value === "string") return value;
  const data = entry.data as Record<string, unknown> | null;
  return data && typeof data[key] === "string" ? data[key] as string : undefined;
};

const dataOf = (entry: LedgerEntry): Record<string, unknown> => (entry.data && typeof entry.data === "object" ? entry.data as Record<string, unknown> : {});

function implementationFailure(check: Record<string, unknown>): boolean {
  if (check.status !== "FAIL") return false;
  if (check.timedOut === true || check.exitCode === null || check.exitCode === undefined) return false;
  return ["TYPECHECK", "TEST", "FULL_REGRESSION", "NAMED_TESTS", "ACCEPTANCE_EVIDENCE"].includes(String(check.name));
}

function securityFailure(check: Record<string, unknown>): boolean {
  return check.name === "SECURITY" && check.status === "FAIL" && check.timedOut !== true && check.exitCode !== null && check.exitCode !== undefined;
}

function recoveryClassifications(entries: readonly LedgerEntry[], patchIndex: number): readonly { readonly disposition?: string; readonly code?: string }[] {
  return entries.slice(patchIndex + 1).filter((entry) => entry.event === "REPAIR_REFUSED").map((entry) => {
    const data = dataOf(entry);
    return {
      ...(typeof data.disposition === "string" ? { disposition: data.disposition } : {}),
      ...(typeof data.code === "string" ? { code: data.code } : {}),
    };
  });
}

/** DEC-044: validates a human's one-run extension without changing any ledger or work-order state. */
export function validateVerificationExtension(input: VerificationExtensionInput): VerificationExtensionDecision {
  const issues: string[] = [];
  const priorRunCount = workOrderCounters(input.entries).VERIFICATION_RUN_COUNT;
  const extensionEntries = input.entries.filter((entry) => entry.event === "VERIFICATION_EXTENSION_AUTHORIZED");
  const patchIndex = input.entries.map((entry) => entry.event).lastIndexOf("PATCH_CREATED");
  const patch = patchIndex >= 0 ? id(input.entries[patchIndex]!, "PATCH_ID") : undefined;
  const verified = input.entries.filter((entry) => entry.event === "VERIFIED");

  if (!/^USR-[A-Z0-9]{10,}$/.test(input.actor)) issues.push("the extension actor must be a named USR human");
  if (input.status !== "HUMAN_REVIEW_REQUIRED") issues.push(`the work order is ${input.status}, not HUMAN_REVIEW_REQUIRED`);
  if (!input.reason.trim()) issues.push("a non-empty human reason is required");
  if (!/^WORK-[A-Z0-9]{10,}$/.test(input.workId)) issues.push("the WORK_ID is invalid");
  if (!/^PATCH-[A-Z0-9]{10,}$/.test(input.patchId)) issues.push("the PATCH_ID is invalid");
  if (!/^[0-9a-f]{40}$/.test(input.head)) issues.push("the current HEAD is not a full commit revision");
  if (!input.attestationValid) issues.push("the current HEAD does not have a valid baseline attestation");
  if (!input.attestationId) issues.push("the current HEAD baseline attestation ID is missing");
  if (extensionEntries.length >= MAX_HUMAN_VERIFICATION_EXTENSIONS) issues.push("the work order already used its one human verification extension");
  if (patchIndex < 0) issues.push("no preserved PATCH_CREATED record exists");
  else if (patch !== input.patchId) issues.push(`the preserved patch is ${patch ?? "missing"}, not ${input.patchId}`);
  if (priorRunCount !== input.maxVerificationRuns) issues.push(`the work order has ${priorRunCount} of ${input.maxVerificationRuns} verification runs, so its normal limit is not exhausted`);
  if (verified.some((entry) => id(entry, "WORK_ID") !== input.workId)) issues.push("verification history does not name this work order on every run");
  if (verified.some((entry) => id(entry, "PATCH_ID") !== input.patchId)) issues.push("verification history does not name this patch on every run");

  if (patchIndex >= 0) {
    const classifications = recoveryClassifications(input.entries, patchIndex);
    if (classifications.length < priorRunCount) issues.push("every exhausted verification run must have a recorded environment or proven harness classification");
    for (const item of classifications.slice(-priorRunCount)) {
      if (item.disposition === "ENVIRONMENT_RECOVERY") continue;
      if (item.disposition === "HARNESS_RECOVERY" && item.code && input.provenHarnessRecovery?.(item.code) === true) continue;
      issues.push(`verification recovery ${item.code ?? "unknown"} is not an eligible environment or proven harness recovery`);
    }
  }

  for (const entry of verified) {
    const checks = dataOf(entry).checks;
    if (!Array.isArray(checks)) continue;
    for (const check of checks) {
      if (!check || typeof check !== "object") continue;
      const item = check as Record<string, unknown>;
      if (securityFailure(item)) issues.push("a prior verification recorded a security failure");
      else if (implementationFailure(item)) issues.push(`a prior verification recorded an executed ${String(item.name)} failure`);
    }
  }
  if (input.entries.some((entry) => entry.event === "REPAIR_AUTHORIZED")) issues.push("a model implementation repair was authorized; this is not an environment extension");

  return { valid: issues.length === 0, issues, priorRunCount };
}

function recordOf(entry: LedgerEntry): VerificationExtensionRecord | undefined {
  if (entry.event !== "VERIFICATION_EXTENSION_AUTHORIZED") return undefined;
  const data = dataOf(entry);
  if (typeof data.HUMAN_ACTOR !== "string" || typeof data.REASON !== "string" || typeof data.WORK_ID !== "string" || typeof data.PATCH_ID !== "string" || typeof data.PRIOR_RUN_COUNT !== "number" || data.ALLOWED_ADDITIONAL_RUNS !== 1 || typeof data.HEAD !== "string" || typeof data.ATTESTATION_ID !== "string" || typeof data.timestamp !== "string") return undefined;
  return data as unknown as VerificationExtensionRecord;
}

/** Returns the single authorized extension only while it still names the current HEAD and preserved candidate. */
export function verificationExtensionFor(entries: readonly LedgerEntry[], workId: string, head: string, maxVerificationRuns: number): VerificationExtensionRecord | undefined {
  const records = entries.map(recordOf).filter((item): item is VerificationExtensionRecord => item !== undefined);
  if (records.length !== 1) return undefined;
  const record = records[0]!;
  const runCount = workOrderCounters(entries).VERIFICATION_RUN_COUNT;
  const latestPatch = entries.filter((entry) => entry.event === "PATCH_CREATED").at(-1);
  if (record.WORK_ID !== workId || record.PATCH_ID !== id(latestPatch!, "PATCH_ID") || record.HEAD !== head || record.PRIOR_RUN_COUNT !== maxVerificationRuns || runCount > maxVerificationRuns + 1) return undefined;
  return record;
}

export function verificationExtensionLimit(entries: readonly LedgerEntry[], workId: string, head: string, maxVerificationRuns: number): number {
  return verificationExtensionFor(entries, workId, head, maxVerificationRuns) ? maxVerificationRuns + 1 : maxVerificationRuns;
}
