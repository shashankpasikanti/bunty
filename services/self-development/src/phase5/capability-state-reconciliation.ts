import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { BuntyId } from "../../../../packages/contracts/src/ids.js";
import { ledgerPath, readLedger } from "../audit-ledger.js";
import { writeFileAtomicSync } from "../atomic-file.js";
import type { WorkOrder } from "../work-order.js";
import { humanCommand } from "./human-actions.js";
import { phase5Dir } from "./incident-registry.js";
import type { Mission } from "./mission-contract.js";

export const CAPABILITY_REGISTRY_PATH = "docs/roadmap/BUNTY_CAPABILITY_REGISTRY.json";

export type ProposedCapabilityStatus = "PARTIAL" | "IMPLEMENTED" | "COMPLETE";
export type ProposedVerificationLevel = "NONE" | "IMPLEMENTED" | "SUBSYSTEM_VERIFIED" | "INTEGRATION_VERIFIED" | "FULL_REGRESSION_VERIFIED" | "SECURITY_VERIFIED" | "END_TO_END_CERTIFIED" | "PROVEN";

export interface CapabilityStateProposal {
  readonly SCHEMA: 1;
  readonly KIND: "CAPABILITY_STATE_UPDATE_PROPOSAL";
  readonly STATUS: "DRAFT_HUMAN_REVIEW_REQUIRED";
  readonly CAPABILITY_ID: string;
  readonly BACKLOG_ID: string;
  readonly MISSION_ID: string;
  readonly TARGET: typeof CAPABILITY_REGISTRY_PATH;
  readonly REGISTRY_SHA256: string;
  readonly PROPOSED: { readonly STATUS: ProposedCapabilityStatus; readonly VERIFICATION_LEVEL: ProposedVerificationLevel };
  readonly EVIDENCE: readonly string[];
  readonly MISSING_FOR_PROVEN: readonly string[];
  readonly NOTES: string;
  readonly HUMAN_DECISION: { readonly APPROVE: string; readonly REJECT: string };
  readonly MODEL_CALLS: 0;
}

type Entry = { readonly seq: number; readonly event: string; readonly ids: Readonly<Record<string, string | undefined>>; readonly data: unknown };

const uniq = (items: readonly (string | null | undefined)[]) => [...new Set(items.filter((item): item is string => typeof item === "string" && item.trim() !== ""))];
const sha256 = (text: string) => createHash("sha256").update(text.replace(/\r\n/g, "\n")).digest("hex");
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

export function buildCapabilityStateProposal(root: string, mission: Mission, input: { readonly completedBy: string; readonly missionCompletedSeq: number; readonly preserveCurrentState?: boolean }): CapabilityStateProposal {
  const registryText = readFileSync(join(root, CAPABILITY_REGISTRY_PATH), "utf8");
  const registry = JSON.parse(registryText) as { readonly capabilities?: readonly { readonly CAPABILITY_ID?: string; readonly STATUS?: string; readonly VERIFICATION_LEVEL?: string }[] };
  const current = registry.capabilities?.find((item) => item.CAPABILITY_ID === mission.CAPABILITY_ID);
  const work = mission.WORK_IDS.map((workId) => evidenceForWork(root, workId));
  const evidence = uniq([
    ...work.flatMap((item) => item.evidence),
    mission.MISSION_ID,
    `${mission.STATUS === "COMPLETE" ? "MISSION_COMPLETED" : "MISSION_CANCELLED"} seq ${input.missionCompletedSeq}`,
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
  if (input.preserveCurrentState && current?.STATUS !== "PARTIAL" && current?.STATUS !== "IMPLEMENTED") throw new Error(`Cannot preserve ${mission.CAPABILITY_ID}: canonical STATUS is ${current?.STATUS ?? "missing"}.`);
  if (input.preserveCurrentState && !(["NONE", "IMPLEMENTED", "SUBSYSTEM_VERIFIED", "INTEGRATION_VERIFIED", "FULL_REGRESSION_VERIFIED", "SECURITY_VERIFIED", "END_TO_END_CERTIFIED", "PROVEN"] as readonly string[]).includes(current?.VERIFICATION_LEVEL ?? "")) throw new Error(`Cannot preserve ${mission.CAPABILITY_ID}: canonical VERIFICATION_LEVEL is ${current?.VERIFICATION_LEVEL ?? "missing"}.`);
  const proposedStatus: ProposedCapabilityStatus = input.preserveCurrentState
    ? current!.STATUS as ProposedCapabilityStatus
    : level === "PROVEN" ? "COMPLETE" : "IMPLEMENTED";
  const proposedVerificationLevel: ProposedVerificationLevel = input.preserveCurrentState
    ? current!.VERIFICATION_LEVEL as ProposedVerificationLevel
    : level;
  return {
    SCHEMA: 1,
    KIND: "CAPABILITY_STATE_UPDATE_PROPOSAL",
    STATUS: "DRAFT_HUMAN_REVIEW_REQUIRED",
    CAPABILITY_ID: mission.CAPABILITY_ID,
    BACKLOG_ID: mission.BACKLOG_ID,
    MISSION_ID: mission.MISSION_ID,
    TARGET: CAPABILITY_REGISTRY_PATH,
    REGISTRY_SHA256: sha256(registryText),
    PROPOSED: { STATUS: proposedStatus, VERIFICATION_LEVEL: proposedVerificationLevel },
    EVIDENCE: evidence,
    MISSING_FOR_PROVEN: missing,
    NOTES: input.preserveCurrentState
      ? `Preserve ${mission.CAPABILITY_ID} at ${proposedStatus}/${proposedVerificationLevel} after ${mission.STATUS} mission ${mission.MISSION_ID}; no completion or PROVEN claim is made. Future verification may propose a higher governed state.`
      : level === "PROVEN" ? `Promote ${mission.CAPABILITY_ID} to PROVEN after accepted work, full regression PASS, security PASS, end-to-end evidence and human mission completion by ${input.completedBy}.` : `Do not mark ${mission.CAPABILITY_ID} PROVEN yet; missing governed evidence is listed in MISSING_FOR_PROVEN.`,
    HUMAN_DECISION: {
      APPROVE: `Review this proposal, then apply it with ${humanCommand("CAPABILITY_STATE_APPLY", { as: "USR-<YOU>", proposal: "PATH", decision: "APPROVE" })}.`,
      REJECT: `Leave the capability registry unchanged and record the decision with ${humanCommand("CAPABILITY_STATE_APPLY", { as: "USR-<YOU>", proposal: "PATH", decision: "REJECT", reason: "..." })}.`,
    },
    MODEL_CALLS: 0,
  };
}

export function writeCapabilityStateProposal(root: string, mission: Mission, input: { readonly completedBy: string; readonly missionCompletedSeq: number; readonly preserveCurrentState?: boolean }): { readonly path: string; readonly proposal: CapabilityStateProposal } {
  const proposal = buildCapabilityStateProposal(root, mission, input);
  const path = capabilityStateProposalPath(root, mission.PROJECT_ID, mission.MISSION_ID);
  mkdirSync(join(phase5Dir(root, mission.PROJECT_ID), "drafts"), { recursive: true });
  writeFileAtomicSync(path, `${JSON.stringify(proposal, null, 2)}\n`);
  return { path, proposal };
}

export type CapabilityStateApplyResult =
  | { readonly status: "APPLIED"; readonly capabilityId: string; readonly registryPath: typeof CAPABILITY_REGISTRY_PATH; readonly before: { readonly STATUS: string; readonly VERIFICATION_LEVEL: string; readonly EVIDENCE: readonly string[]; readonly NOTES?: string; readonly LAST_UPDATED?: string }; readonly after: { readonly STATUS: string; readonly VERIFICATION_LEVEL: string; readonly EVIDENCE: readonly string[]; readonly NOTES: string; readonly LAST_UPDATED: string }; readonly auditPath: string }
  | { readonly status: "REJECTED"; readonly capabilityId: string; readonly auditPath: string }
  | { readonly status: "REFUSED"; readonly code: "PROPOSAL_INVALID" | "PROPOSAL_STALE" | "REGISTRY_UNREADABLE" | "CAPABILITY_NOT_FOUND" | "PROVEN_EVIDENCE_MISSING"; readonly issues: readonly string[] };

function decisionAuditPath(root: string, projectId: BuntyId<"PRJ">): string {
  return join(phase5Dir(root, projectId), "capability-state-decisions.jsonl");
}

function readProposal(path: string): CapabilityStateProposal {
  return JSON.parse(readFileSync(path, "utf8")) as CapabilityStateProposal;
}

function validateProposal(proposal: CapabilityStateProposal): string[] {
  const issues: string[] = [];
  if (proposal.SCHEMA !== 1) issues.push("SCHEMA must be 1.");
  if (proposal.KIND !== "CAPABILITY_STATE_UPDATE_PROPOSAL") issues.push("KIND must be CAPABILITY_STATE_UPDATE_PROPOSAL.");
  if (proposal.STATUS !== "DRAFT_HUMAN_REVIEW_REQUIRED") issues.push("STATUS must be DRAFT_HUMAN_REVIEW_REQUIRED.");
  if (proposal.TARGET !== CAPABILITY_REGISTRY_PATH) issues.push(`TARGET must be ${CAPABILITY_REGISTRY_PATH}.`);
  if (!/^CAP-[A-Z0-9-]+$/.test(proposal.CAPABILITY_ID)) issues.push("CAPABILITY_ID is invalid.");
  if (!/^MSN-[A-Z0-9]+$/.test(proposal.MISSION_ID)) issues.push("MISSION_ID is invalid.");
  if (!(proposal.PROPOSED.STATUS === "PARTIAL" || proposal.PROPOSED.STATUS === "IMPLEMENTED" || proposal.PROPOSED.STATUS === "COMPLETE")) issues.push("PROPOSED.STATUS is invalid.");
  if (proposal.PROPOSED.STATUS === "COMPLETE" && proposal.PROPOSED.VERIFICATION_LEVEL !== "PROVEN") issues.push("COMPLETE requires VERIFICATION_LEVEL PROVEN.");
  if (proposal.PROPOSED.VERIFICATION_LEVEL === "PROVEN" && proposal.MISSING_FOR_PROVEN.length > 0) issues.push(`PROVEN evidence is incomplete: ${proposal.MISSING_FOR_PROVEN.join(" ")}`);
  if (!Array.isArray(proposal.EVIDENCE) || proposal.EVIDENCE.length === 0) issues.push("EVIDENCE must be non-empty.");
  if (proposal.MODEL_CALLS !== 0) issues.push("MODEL_CALLS must be 0.");
  if (!/^[0-9a-f]{64}$/.test(proposal.REGISTRY_SHA256)) issues.push("REGISTRY_SHA256 is missing or invalid.");
  return issues;
}

function appendDecision(root: string, projectId: BuntyId<"PRJ">, record: unknown): string {
  const auditPath = decisionAuditPath(root, projectId);
  mkdirSync(join(phase5Dir(root, projectId)), { recursive: true });
  appendFileSync(auditPath, `${JSON.stringify(record)}\n`);
  return auditPath;
}

function replaceCapabilityLine(registryText: string, capabilityId: string, replacement: Record<string, unknown>): string | null {
  const lines = registryText.split(/\r?\n/);
  const index = lines.findIndex((line) => line.includes(`"CAPABILITY_ID": "${capabilityId}"`));
  if (index < 0) return null;
  if (!lines[index]!.includes("{") || !lines[index]!.includes("}")) {
    let start = index;
    while (start >= 0 && !lines[start]!.trimStart().startsWith("{")) start -= 1;
    let end = index;
    while (end < lines.length && !lines[end]!.trimStart().startsWith("}")) end += 1;
    if (start < 0 || end >= lines.length) return null;
    const suffix = lines[end]!.trimEnd().endsWith(",") ? "," : "";
    const block = JSON.stringify(replacement, null, 2).split("\n").map((line) => `    ${line}`);
    lines.splice(start, end - start + 1, `${block[0]}`, ...block.slice(1, -1), `${block.at(-1)}${suffix}`);
    return lines.join("\n");
  }
  const suffix = lines[index]!.trimEnd().endsWith(",") ? "," : "";
  lines[index] = `    ${JSON.stringify(replacement)}${suffix}`;
  return lines.join("\n");
}

export function applyCapabilityStateProposal(input: { readonly root: string; readonly projectId: BuntyId<"PRJ">; readonly proposalPath: string; readonly decision: "APPROVE" | "REJECT"; readonly actor: string; readonly reason?: string; readonly effectiveDate: string; readonly now?: () => string }): CapabilityStateApplyResult {
  if (!/^USR-[A-Z0-9]{10,}$/.test(input.actor)) return { status: "REFUSED", code: "PROPOSAL_INVALID", issues: ["A human USR identity is required."] };
  let proposal: CapabilityStateProposal;
  try {
    proposal = readProposal(input.proposalPath);
  } catch (error) {
    return { status: "REFUSED", code: "PROPOSAL_INVALID", issues: [`Proposal cannot be read as JSON: ${(error as Error).message}`] };
  }
  const proposalIssues = validateProposal(proposal);
  if (proposalIssues.length > 0) return { status: "REFUSED", code: proposalIssues.some((issue) => issue.includes("PROVEN evidence")) ? "PROVEN_EVIDENCE_MISSING" : "PROPOSAL_INVALID", issues: proposalIssues };
  const at = input.now?.() ?? new Date().toISOString();
  const audit = (record: Record<string, unknown>) => appendDecision(input.root, input.projectId, { SCHEMA: 1, KIND: "CAPABILITY_STATE_DECISION", AT: at, ACTOR: input.actor, PROPOSAL: input.proposalPath, CAPABILITY_ID: proposal.CAPABILITY_ID, DECISION: input.decision, ...record });
  if (input.decision === "REJECT") return { status: "REJECTED", capabilityId: proposal.CAPABILITY_ID, auditPath: audit({ REASON: input.reason ?? "" }) };

  const registryPath = join(input.root, CAPABILITY_REGISTRY_PATH);
  let registryText: string;
  try {
    registryText = readFileSync(registryPath, "utf8");
  } catch (error) {
    return { status: "REFUSED", code: "REGISTRY_UNREADABLE", issues: [`Capability registry cannot be read: ${(error as Error).message}`] };
  }
  const currentHash = sha256(registryText);
  if (currentHash !== proposal.REGISTRY_SHA256) return { status: "REFUSED", code: "PROPOSAL_STALE", issues: [`Registry changed since proposal: ${proposal.REGISTRY_SHA256} -> ${currentHash}.`] };
  const registry = JSON.parse(registryText) as { capabilities?: Record<string, unknown>[] };
  const capabilities = registry.capabilities;
  const current = capabilities?.find((item) => item.CAPABILITY_ID === proposal.CAPABILITY_ID);
  if (!current) return { status: "REFUSED", code: "CAPABILITY_NOT_FOUND", issues: [`${proposal.CAPABILITY_ID} is not in ${CAPABILITY_REGISTRY_PATH}.`] };
  const before = {
    STATUS: String(current.STATUS ?? ""),
    VERIFICATION_LEVEL: String(current.VERIFICATION_LEVEL ?? ""),
    EVIDENCE: Array.isArray(current.EVIDENCE) ? current.EVIDENCE.map(String) : [],
    ...(typeof current.NOTES === "string" ? { NOTES: current.NOTES } : {}),
    ...(typeof current.LAST_UPDATED === "string" ? { LAST_UPDATED: current.LAST_UPDATED } : {}),
  };
  const after = {
    ...current,
    STATUS: proposal.PROPOSED.STATUS,
    VERIFICATION_LEVEL: proposal.PROPOSED.VERIFICATION_LEVEL,
    EVIDENCE: uniq([...before.EVIDENCE, ...proposal.EVIDENCE]),
    NOTES: proposal.NOTES,
    LAST_UPDATED: input.effectiveDate,
  };
  const nextText = replaceCapabilityLine(registryText, proposal.CAPABILITY_ID, after);
  if (nextText === null) return { status: "REFUSED", code: "CAPABILITY_NOT_FOUND", issues: [`Could not find a single-line registry entry for ${proposal.CAPABILITY_ID}.`] };
  JSON.parse(nextText);
  writeFileAtomicSync(registryPath, nextText.endsWith("\n") ? nextText : `${nextText}\n`);
  const auditPath = audit({ RESULT: "APPLIED", BEFORE: before, AFTER: { STATUS: after.STATUS, VERIFICATION_LEVEL: after.VERIFICATION_LEVEL, EVIDENCE: after.EVIDENCE, NOTES: after.NOTES, LAST_UPDATED: after.LAST_UPDATED }, REGISTRY_SHA256_BEFORE: proposal.REGISTRY_SHA256, REGISTRY_SHA256_AFTER: sha256(nextText) });
  return {
    status: "APPLIED",
    capabilityId: proposal.CAPABILITY_ID,
    registryPath: CAPABILITY_REGISTRY_PATH,
    before,
    after: { STATUS: String(after.STATUS), VERIFICATION_LEVEL: String(after.VERIFICATION_LEVEL), EVIDENCE: after.EVIDENCE, NOTES: String(after.NOTES), LAST_UPDATED: String(after.LAST_UPDATED) },
    auditPath,
  };
}
