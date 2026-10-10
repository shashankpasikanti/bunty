import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { BuntyId } from "../../../../packages/contracts/src/ids.js";
import { ledgerPath, readLedger } from "../audit-ledger.js";
import { writeFileAtomicSync } from "../atomic-file.js";
import type { WorkOrder } from "../work-order.js";
import { phase5Dir } from "./incident-registry.js";
import type { Mission } from "./mission-contract.js";

export const CAPABILITY_REGISTRY_PATH = "docs/roadmap/BUNTY_CAPABILITY_REGISTRY.json";

export type ProposedCapabilityStatus = "IMPLEMENTED" | "COMPLETE";
export type ProposedVerificationLevel = "NONE" | "IMPLEMENTED" | "SUBSYSTEM_VERIFIED" | "INTEGRATION_VERIFIED" | "FULL_REGRESSION_VERIFIED" | "SECURITY_VERIFIED" | "END_TO_END_CERTIFIED" | "PROVEN";

export interface CapabilityStateProposal {
  readonly SCHEMA: 1;
  readonly KIND: "CAPABILITY_STATE_UPDATE_PROPOSAL";
  readonly STATUS: "DRAFT_HUMAN_REVIEW_REQUIRED";
  readonly CAPABILITY_ID: string;
  readonly BACKLOG_ID: string;
  readonly MISSION_ID: string;
  readonly TARGET: typeof CAPABILITY_REGISTRY_PATH;
  readonly PROPOSED: { readonly STATUS: ProposedCapabilityStatus; readonly VERIFICATION_LEVEL: ProposedVerificationLevel };
  readonly EVIDENCE: readonly string[];
  readonly MISSING_FOR_PROVEN: readonly string[];
  readonly NOTES: string;
  readonly HUMAN_DECISION: { readonly APPROVE: string; readonly REJECT: string };
  readonly MODEL_CALLS: 0;
}

type Entry = { readonly seq: number; readonly event: string; readonly ids: Readonly<Record<string, string | undefined>>; readonly data: unknown };

const uniq = (items: readonly (string | null | undefined)[]) => [...new Set(items.filter((item): item is string => typeof item === "string" && item.trim() !== ""))];
const idValues = (entries: readonly Entry[], key: string) => entries.flatMap((entry) => entry.ids[key] ?? []);
const checkPassed = (entry: Entry | undefined, name: string) => ((entry?.data as { checks?: readonly { name?: string; status?: string }[] } | undefined)?.checks ?? []).some((check) => check.name === name && check.status === "PASS");
const attestationId = (entry: Entry | undefined) => {
  const full = (entry?.data as { fullRegression?: { attestationId?: string } } | undefined)?.fullRegression?.attestationId;
  if (full) return full;
  const detail = ((entry?.data as { checks?: readonly { name?: string; detail?: string }[] } | undefined)?.checks ?? []).find((check) => check.name === "FULL_REGRESSION")?.detail ?? "";
  return /ATTEST-[A-Z0-9-]+/.exec(detail)?.[0] ?? null;
};

export function capabilityStateProposalPath(root: string, projectId: BuntyId<"PRJ">, missionId: string): string {
  return join(phase5Dir(root, projectId), "drafts", `${missionId}.capability-state-proposal.json`);
}

function workOrder(root: string, workId: string): WorkOrder | null {
  const file = join(root, "artifacts", "self-dev", workId, "work-order.json");
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, "utf8")) as WorkOrder;
}

function evidenceForWork(root: string, workId: string): { readonly evidence: readonly string[]; readonly missing: readonly string[]; readonly fullRegression: boolean; readonly security: boolean; readonly endToEnd: boolean } {
  const entries = readLedger(ledgerPath(root, workId as BuntyId<"WORK">)) as unknown as Entry[];
  const verified = entries.filter((entry) => entry.event === "VERIFIED").at(-1);
  const reviewed = entries.filter((entry) => entry.event === "REVIEWED").at(-1);
  const approved = entries.filter((entry) => entry.event === "DECISION_APPROVED").at(-1);
  const order = workOrder(root, workId);
  const deliverables = (order?.ALLOWED_SCOPE ?? []).filter((path) => /\.(?:ts|tsx|js|jsx)$/.test(path));
  const patchIds = idValues(entries, "PATCH_ID");
  const testRunIds = idValues(entries, "TEST_RUN_ID");
  const reviewIds = idValues(entries, "REVIEW_ID");
  const approvalIds = idValues(entries, "APPROVAL_ID");
  const commitIds = idValues(entries, "COMMIT_ID");
  const attest = attestationId(verified);
  const evidence = uniq([workId, ...deliverables, ...patchIds, ...testRunIds, ...reviewIds, ...approvalIds, ...commitIds, attest]);
  const missing: string[] = [];
  if (deliverables.length === 0) missing.push(`${workId}: implementation/test path evidence is missing.`);
  if (patchIds.length === 0) missing.push(`${workId}: PATCH evidence is missing.`);
  if (testRunIds.length === 0) missing.push(`${workId}: TRUN evidence is missing.`);
  if (!checkPassed(verified, "FULL_REGRESSION")) missing.push(`${workId}: FULL_REGRESSION PASS is missing.`);
  if (!checkPassed(verified, "SECURITY")) missing.push(`${workId}: SECURITY PASS is missing.`);
  if (!checkPassed(verified, "NAMED_TESTS")) missing.push(`${workId}: NAMED_TESTS PASS is missing.`);
  if (reviewIds.length === 0 || (reviewed?.data as { verdict?: string } | undefined)?.verdict !== "PASS") missing.push(`${workId}: REV PASS evidence is missing.`);
  if (approvalIds.length === 0 || !approved) missing.push(`${workId}: APP approval evidence is missing.`);
  if (commitIds.length === 0) missing.push(`${workId}: accepted/merged commit evidence is missing.`);
  if (!attest) missing.push(`${workId}: attestation evidence is missing.`);
  return {
    evidence,
    missing,
    fullRegression: checkPassed(verified, "FULL_REGRESSION"),
    security: checkPassed(verified, "SECURITY"),
    endToEnd: patchIds.length > 0 && testRunIds.length > 0 && reviewIds.length > 0 && approvalIds.length > 0,
  };
}

export function buildCapabilityStateProposal(root: string, mission: Mission, input: { readonly completedBy: string; readonly missionCompletedSeq: number }): CapabilityStateProposal {
  const work = mission.WORK_IDS.map((workId) => evidenceForWork(root, workId));
  const evidence = uniq([
    ...work.flatMap((item) => item.evidence),
    mission.MISSION_ID,
    `MISSION_COMPLETED seq ${input.missionCompletedSeq}`,
    `CLOSED_BY ${input.completedBy}`,
  ]);
  const missing = [
    ...(mission.STATUS === "COMPLETE" ? [] : [`${mission.MISSION_ID}: mission is ${mission.STATUS}, not COMPLETE.`]),
    ...(input.completedBy.startsWith("USR-") ? [] : [`${mission.MISSION_ID}: CLOSED_BY is not a human USR identity.`]),
    ...work.flatMap((item) => item.missing),
  ];
  const fullRegression = work.length > 0 && work.every((item) => item.fullRegression);
  const security = work.length > 0 && work.every((item) => item.security);
  const endToEnd = work.length > 0 && work.every((item) => item.endToEnd);
  const level: ProposedVerificationLevel = missing.length === 0 && fullRegression && security && endToEnd ? "PROVEN" : security ? "SECURITY_VERIFIED" : fullRegression ? "FULL_REGRESSION_VERIFIED" : "IMPLEMENTED";
  return {
    SCHEMA: 1,
    KIND: "CAPABILITY_STATE_UPDATE_PROPOSAL",
    STATUS: "DRAFT_HUMAN_REVIEW_REQUIRED",
    CAPABILITY_ID: mission.CAPABILITY_ID,
    BACKLOG_ID: mission.BACKLOG_ID,
    MISSION_ID: mission.MISSION_ID,
    TARGET: CAPABILITY_REGISTRY_PATH,
    PROPOSED: { STATUS: level === "PROVEN" ? "COMPLETE" : "IMPLEMENTED", VERIFICATION_LEVEL: level },
    EVIDENCE: evidence,
    MISSING_FOR_PROVEN: missing,
    NOTES: level === "PROVEN" ? `Promote ${mission.CAPABILITY_ID} to PROVEN after accepted work, full regression PASS, security PASS, end-to-end evidence and human mission completion by ${input.completedBy}.` : `Do not mark ${mission.CAPABILITY_ID} PROVEN yet; missing governed evidence is listed in MISSING_FOR_PROVEN.`,
    HUMAN_DECISION: {
      APPROVE: `Review this proposal and update ${CAPABILITY_REGISTRY_PATH} only if the evidence is sufficient.`,
      REJECT: "Leave the capability registry unchanged and record the missing evidence or governance decision.",
    },
    MODEL_CALLS: 0,
  };
}

export function writeCapabilityStateProposal(root: string, mission: Mission, input: { readonly completedBy: string; readonly missionCompletedSeq: number }): { readonly path: string; readonly proposal: CapabilityStateProposal } {
  const proposal = buildCapabilityStateProposal(root, mission, input);
  const path = capabilityStateProposalPath(root, mission.PROJECT_ID, mission.MISSION_ID);
  mkdirSync(join(phase5Dir(root, mission.PROJECT_ID), "drafts"), { recursive: true });
  writeFileAtomicSync(path, `${JSON.stringify(proposal, null, 2)}\n`);
  return { path, proposal };
}
