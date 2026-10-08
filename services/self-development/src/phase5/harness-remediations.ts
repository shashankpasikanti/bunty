import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isBuntyId } from "../../../../packages/contracts/src/ids.js";
import { EXECUTOR_RETRY_GATE_VERSION } from "../repair-gate.js";
import { classifyControllerFailure } from "./error-intelligence.js";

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
      typeof item.SUMMARY === "string";
    if (!valid) throw new Error(`${HARNESS_REMEDIATIONS_PATH}: ${item.REMEDIATION_ID ?? "an entry"} is malformed.`);
    return item as HarnessRemediation;
  });
}

/** The remediation that covers this work order's halt, or why none does. */
export function remediationFor(remediations: readonly HarnessRemediation[], workId: string, haltCode: string | null): HarnessRemediation | string {
  if (!haltCode) return `${workId} has no recorded halt code.`;
  if (classifyControllerFailure(haltCode).CLASS !== "HARNESS_DEFECT") return `${workId} stopped on ${haltCode}, which is not a harness defect.`;
  const match = remediations.find((item) => item.WORK_IDS.includes(workId) && item.CODE === haltCode);
  if (!match) return `No registered harness remediation covers ${workId} (${haltCode}).`;
  if (match.REQUIRES_HARNESS_VERSION > EXECUTOR_RETRY_GATE_VERSION) return `${match.REMEDIATION_ID} needs executor retry-gate version ${match.REQUIRES_HARNESS_VERSION}; this build has ${EXECUTOR_RETRY_GATE_VERSION}.`;
  return match;
}
