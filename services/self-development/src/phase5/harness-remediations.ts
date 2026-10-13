import { existsSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { isBuntyId } from "../../../../packages/contracts/src/ids.js";
import { EXECUTOR_RETRY_GATE_VERSION } from "../repair-gate.js";
import { classifyControllerFailure, isEnvironmentInterruption } from "./error-intelligence.js";

/**
 * Registered harness defects (DEC-035). A blocked slice work order may be replaced only when a remediation names it, the
 * defect it stopped on, and a harness version that this code already carries. The registry is protected: BUNTY cannot
 * add an entry for itself.
 */
export const HARNESS_REMEDIATIONS_PATH = "docs/self-improvement/BUNTY_HARNESS_REMEDIATIONS.json";

export interface HarnessRemediation {
  readonly REMEDIATION_ID: string;
  readonly DECISION: string;
  readonly CODE: string;
  readonly WORK_IDS: readonly string[];
  readonly REQUIRES_HARNESS_VERSION: number;
  readonly SUMMARY: string;
  /** SLICE_RETRY (DEC-035, the default) replaces the work order; REVERIFY_PRESERVED_CANDIDATE (DEC-036) verifies its patch again. */
  readonly ACTION?: "SLICE_RETRY" | "REVERIFY_PRESERVED_CANDIDATE";
  readonly PATCH_ID?: string;
  readonly PRIOR_INCIDENT_ID?: string;
  readonly REMEDIATION_COMMIT?: string;
  readonly BASELINE_ATTESTATION_ID?: string;
  readonly BASELINE_ATTESTATION_PROJECT?: string;
}

export function loadHarnessRemediations(root: string): readonly HarnessRemediation[] {
  const path = join(root, HARNESS_REMEDIATIONS_PATH);
  if (!existsSync(path)) return [];
  const parsed = JSON.parse(readFileSync(path, "utf8")) as { REMEDIATIONS?: unknown };
  if (!Array.isArray(parsed.REMEDIATIONS)) throw new Error(`${HARNESS_REMEDIATIONS_PATH} has no REMEDIATIONS list.`);
  return parsed.REMEDIATIONS.map((item: Partial<HarnessRemediation>) => {
    const valid =
      /^REM-HARNESS-\d{3}$/.test(item.REMEDIATION_ID ?? "") &&
      /^DEC-\d{3}$/.test(item.DECISION ?? "") &&
      typeof item.CODE === "string" &&
      Array.isArray(item.WORK_IDS) &&
      item.WORK_IDS.every((id) => typeof id === "string" && isBuntyId(id) && id.startsWith("WORK-")) &&
      Number.isInteger(item.REQUIRES_HARNESS_VERSION) &&
      typeof item.SUMMARY === "string" &&
      (item.ACTION === undefined || item.ACTION === "SLICE_RETRY" || item.ACTION === "REVERIFY_PRESERVED_CANDIDATE") &&
      (item.PATCH_ID === undefined || (isBuntyId(item.PATCH_ID) && item.PATCH_ID.startsWith("PATCH-"))) &&
      (item.PRIOR_INCIDENT_ID === undefined || (isBuntyId(item.PRIOR_INCIDENT_ID) && item.PRIOR_INCIDENT_ID.startsWith("INC-"))) &&
      (item.ACTION !== "REVERIFY_PRESERVED_CANDIDATE" || item.PATCH_ID !== undefined) &&
      (item.REMEDIATION_COMMIT === undefined || /^[0-9a-f]{40}$/i.test(item.REMEDIATION_COMMIT)) &&
      (item.BASELINE_ATTESTATION_ID === undefined || /^ATTEST-[A-Z0-9]{12}-[A-F0-9]{8}$/.test(item.BASELINE_ATTESTATION_ID)) &&
      (item.BASELINE_ATTESTATION_PROJECT === undefined || /^PRJ-[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(item.BASELINE_ATTESTATION_PROJECT)) &&
      ((item.REMEDIATION_COMMIT === undefined) === (item.BASELINE_ATTESTATION_ID === undefined));
    if (!valid) throw new Error(`${HARNESS_REMEDIATIONS_PATH}: ${item.REMEDIATION_ID ?? "an entry"} is malformed.`);
    return item as HarnessRemediation;
  });
}

/** The remediation that covers this work order's halt, or why none does. */
export function remediationFor(remediations: readonly HarnessRemediation[], workId: string, haltCode: string | null): HarnessRemediation | string {
  if (!haltCode) return `${workId} has no recorded halt code.`;
  if (classifyControllerFailure(haltCode).CLASS !== "HARNESS_DEFECT") return `${workId} stopped on ${haltCode}, which is not a harness defect.`;
  const match = remediations.find((item) => (item.ACTION ?? "SLICE_RETRY") === "SLICE_RETRY" && item.WORK_IDS.includes(workId) && item.CODE === haltCode);
  if (!match) return `No registered harness remediation covers ${workId} (${haltCode}).`;
  if (match.REQUIRES_HARNESS_VERSION > EXECUTOR_RETRY_GATE_VERSION) return `${match.REMEDIATION_ID} needs executor retry-gate version ${match.REQUIRES_HARNESS_VERSION}; this build has ${EXECUTOR_RETRY_GATE_VERSION}.`;
  return match;
}

function canReverifyCode(code: string): boolean {
  return isEnvironmentInterruption(code) || classifyControllerFailure(code).CLASS === "HARNESS_DEFECT";
}

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

export function remediationEvidenceIssues(root: string, remediation: HarnessRemediation): readonly string[] {
  if (!remediation.REMEDIATION_COMMIT && !remediation.BASELINE_ATTESTATION_ID) return [];
  const issues: string[] = [];
  const commit = remediation.REMEDIATION_COMMIT!;
  const projectId = remediation.BASELINE_ATTESTATION_PROJECT ?? "PRJ-PHASE1000";
  try {
    execFileSync("git", ["-C", root, "merge-base", "--is-ancestor", commit, "HEAD"], { windowsHide: true, stdio: "ignore" });
  } catch {
    issues.push(`remediation commit ${commit.slice(0, 12)} is not an ancestor of HEAD`);
  }
  const path = join(root, "artifacts", "self-dev", "attestations", `${projectId}-${commit}.json`);
  if (!existsSync(path)) return [...issues, `baseline attestation for ${projectId} at ${commit.slice(0, 12)} is missing`];
  let attestation: {
    attestationId?: string;
    projectId?: string;
    revision?: string;
    status?: string;
    failures?: readonly string[];
    bodySha256?: string;
    totals?: { tests?: number; fail?: number; shards?: number };
  };
  try {
    attestation = JSON.parse(readFileSync(path, "utf8")) as typeof attestation;
  } catch {
    return [...issues, `baseline attestation for ${commit.slice(0, 12)} is not valid JSON`];
  }
  if (attestation.attestationId !== remediation.BASELINE_ATTESTATION_ID) issues.push(`attestation id ${attestation.attestationId ?? "missing"} does not match ${remediation.BASELINE_ATTESTATION_ID}`);
  if (attestation.projectId !== projectId) issues.push(`attestation project ${attestation.projectId ?? "missing"} does not match ${projectId}`);
  if (attestation.revision !== commit) issues.push(`attestation revision ${attestation.revision ?? "missing"} does not match ${commit}`);
  if (attestation.status !== "PASS") issues.push(`attestation status is ${attestation.status ?? "missing"}, not PASS`);
  if ((attestation.failures ?? []).length > 0) issues.push("attestation records failures");
  if ((attestation.totals?.tests ?? 0) <= 0 || (attestation.totals?.shards ?? 0) <= 0 || (attestation.totals?.fail ?? 0) !== 0) issues.push("attestation totals are not a passing baseline");
  const { bodySha256, ...body } = attestation;
  if (bodySha256 === undefined || sha256(JSON.stringify(body)) !== bodySha256) issues.push("attestation body hash does not match");
  const ledgerPath = join(root, "artifacts", "self-dev", "attestations", "ledger.jsonl");
  if (!existsSync(ledgerPath)) issues.push("attestation ledger is missing");
  else {
    const ledgerText = readFileSync(ledgerPath, "utf8");
    if (!ledgerText.includes(`"attestationId":"${remediation.BASELINE_ATTESTATION_ID}"`) || !ledgerText.includes(`"revision":"${commit}"`) || !ledgerText.includes(`"bodySha256":"${bodySha256}"`)) issues.push("attestation is not recorded in the attestation ledger");
  }
  return issues;
}

/** Remediations that permit re-verifying a preserved candidate, filtered to those this build already carries. */
export function reverifyRemediations(remediations: readonly HarnessRemediation[], root?: string): readonly HarnessRemediation[] {
  return remediations.filter((item) => item.ACTION === "REVERIFY_PRESERVED_CANDIDATE" && canReverifyCode(item.CODE) && item.REQUIRES_HARNESS_VERSION <= EXECUTOR_RETRY_GATE_VERSION && (root === undefined || remediationEvidenceIssues(root, item).length === 0));
}
