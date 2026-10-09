import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BuntyId } from "../../../../packages/contracts/src/ids.js";
import { engineeringProjects } from "../../../engineering-executor/src/project-registry.js";
import { runGit } from "../../../engineering-executor/src/workspace.js";
import { AuditLedger, ledgerPath, readLedger } from "../audit-ledger.js";
import { verifyPatchIntegrity, type ChangePackage } from "../change-package.js";
import type { ChangeReview } from "../change-review.js";
import { normalizeRepoPath } from "../protected-boundary.js";
import type { VerificationResult } from "../verification.js";
import { transitionWorkOrder, type WorkOrder } from "../work-order.js";
import { loadPolicyProject, readWorkOrderEvidence } from "./continue-controller.js";
import { MissionStore } from "./mission-store.js";
import { writeFileAtomicSync } from "../atomic-file.js";

/**
 * DEC-041 pre-human-gate validation. Before a human is asked to APPROVE or REJECT a proposal, the proposal must be exactly
 * what the governed run verified and reviewed, at the current HEAD, within scope. A failure never reaches the human:
 * STALE goes to the DEC-037 replay, STATE_CORRUPTION and PROPOSAL_INVALID stop with evidence. Read-only; no model call.
 */
export type ProposalGateKind = "STALE" | "STATE_CORRUPTION" | "PROPOSAL_INVALID";

export type ProposalGateResult =
  | { readonly valid: true; readonly patchId: string; readonly baseRevision: string }
  | { readonly valid: false; readonly kind: ProposalGateKind; readonly issues: readonly string[] };

interface StoredProposal {
  readonly order?: WorkOrder;
  readonly changePackage?: ChangePackage;
  readonly review?: ChangeReview;
  readonly verification?: VerificationResult;
  readonly patchPath?: string;
}

type Entry = { readonly event: string; readonly ids: Readonly<Record<string, string | undefined>>; readonly data: unknown };

const FOCUSED_CHECKS = ["NAMED_TESTS"];
const REGRESSION_CHECKS = ["FULL_REGRESSION", "TEST"];
const ACCEPTABLE = ["PASS", "SKIPPED_NOT_APPLICABLE", "NOT_CONFIGURED"];

const inScope = (path: string, scope: readonly string[]) => {
  const file = normalizeRepoPath(path);
  return scope.some((item) => {
    const allowed = normalizeRepoPath(item);
    return allowed.endsWith("/") ? file.startsWith(allowed) : file === allowed;
  });
};

const acceptanceIdsOf = (order: WorkOrder) => order.ACCEPTANCE_CRITERIA.flatMap((text) => text.match(/^AC-\d{2,3}(?=\s)/)?.[0] ?? []);

export function validateProposalForDecision(root: string, workId: string, head: string): ProposalGateResult {
  const corrupt = (issues: string[]): ProposalGateResult => ({ valid: false, kind: "STATE_CORRUPTION", issues });
  const invalid = (issues: string[]): ProposalGateResult => ({ valid: false, kind: "PROPOSAL_INVALID", issues });

  const evidence = readWorkOrderEvidence(root, workId);
  if ("error" in evidence) return corrupt([evidence.error]);
  if (evidence.order.STATUS !== "PROPOSED") return invalid([`${workId} is ${evidence.order.STATUS}, not PROPOSED.`]);
  const file = join(root, "artifacts", "self-dev", workId, "proposal.json");
  if (!existsSync(file)) return corrupt([`${workId} is PROPOSED but has no proposal.json.`]);
  const raw = readFileSync(file, "utf8");
  let proposal: StoredProposal;
  try {
    proposal = JSON.parse(raw) as StoredProposal;
  } catch {
    return corrupt([`proposal.json of ${workId} is not valid JSON.`]);
  }
  const { order, changePackage, review, verification } = proposal;
  if (!order || !changePackage || !review || !verification || !proposal.patchPath) return corrupt([`proposal.json of ${workId} is incomplete.`]);
  if (order.WORK_ID !== workId || changePackage.WORK_ID !== workId) return corrupt([`proposal.json belongs to ${order.WORK_ID}, not ${workId}.`]);

  if (!/^[0-9a-f]{40}$/.test(head)) return corrupt(["The current HEAD cannot be resolved."]);
  if (changePackage.BASE_REVISION !== head) return { valid: false, kind: "STALE", issues: [`The proposal is based on ${changePackage.BASE_REVISION.slice(0, 12)}; HEAD is ${head.slice(0, 12)}.`] };

  const entries = readLedger(ledgerPath(root, workId as BuntyId<"WORK">)) as unknown as Entry[];
  const latest = (event: string) => entries.filter((entry) => entry.event === event).at(-1);
  const issues: string[] = [];

  const proposed = latest("PROPOSED");
  if (!proposed) return corrupt([`${workId} has no PROPOSED ledger entry.`]);
  const recordedSha = (proposed.data as { proposalSha256?: string }).proposalSha256;
  if (recordedSha !== undefined && recordedSha !== createHash("sha256").update(raw).digest("hex")) return corrupt([`proposal.json of ${workId} changed after the PROPOSED ledger entry.`]);
  if (proposed.ids.PATCH_ID !== changePackage.PATCH_ID) issues.push(`PROPOSED names ${proposed.ids.PATCH_ID}, the proposal ${changePackage.PATCH_ID}.`);
  if (proposed.ids.REVIEW_ID !== review.REVIEW_ID) issues.push(`PROPOSED names ${proposed.ids.REVIEW_ID}, the proposal ${review.REVIEW_ID}.`);

  const created = entries.filter((entry) => entry.event === "PATCH_CREATED" && entry.ids.PATCH_ID === changePackage.PATCH_ID).at(-1);
  if (!created) issues.push(`No PATCH_CREATED entry records ${changePackage.PATCH_ID}.`);
  else if ((created.data as { patchSha256?: string }).patchSha256 !== changePackage.patchSha256) issues.push(`PATCH_CREATED recorded another sha256 for ${changePackage.PATCH_ID}.`);
  if (!existsSync(proposal.patchPath)) issues.push(`The patch file ${proposal.patchPath} is missing.`);
  else if (!verifyPatchIntegrity(changePackage, readFileSync(proposal.patchPath, "utf8"))) issues.push(`The patch file no longer matches ${changePackage.PATCH_ID} (sha256).`);

  const verified = latest("VERIFIED");
  if (!verified || verified.ids.TEST_RUN_ID !== verification.TEST_RUN_ID || verified.ids.PATCH_ID !== changePackage.PATCH_ID) issues.push("The latest VERIFIED entry does not record this proposal's test run.");
  const reviewed = latest("REVIEWED");
  if (!reviewed || reviewed.ids.REVIEW_ID !== review.REVIEW_ID) issues.push("The latest REVIEWED entry does not record this proposal's review.");
  if (issues.length > 0) return corrupt(issues);

  if (review.verdict !== "PASS" || (reviewed!.data as { verdict?: string }).verdict !== "PASS") issues.push(`Review verdict is ${review.verdict}, not PASS.`);
  if (!verification.passed) issues.push("Verification did not pass.");
  for (const check of verification.checks) if (!ACCEPTABLE.includes(check.status)) issues.push(`${check.name} is ${check.status}.`);
  const statusOf = (names: readonly string[]) => verification.checks.filter((check) => names.includes(check.name));
  if (!statusOf(FOCUSED_CHECKS).some((check) => check.status === "PASS")) issues.push("No focused test check (NAMED_TESTS) passed.");
  if (!statusOf(REGRESSION_CHECKS).some((check) => check.status === "PASS")) issues.push("No regression check (FULL_REGRESSION or TEST) passed.");
  if (!statusOf(["SECURITY"]).some((check) => check.status === "PASS" || check.status === "SKIPPED_NOT_APPLICABLE")) issues.push("The security check neither passed nor is recorded as not applicable.");

  const outOfScope = changePackage.FILES_CHANGED.map((item) => item.path).filter((path) => !inScope(path, order.ALLOWED_SCOPE));
  if (outOfScope.length > 0) issues.push(`Changed files outside the allowed scope: ${outOfScope.join(", ")}.`);
  if (changePackage.FILES_CHANGED.length > order.MAX_FILES) issues.push(`${changePackage.FILES_CHANGED.length} files changed; the work order allows ${order.MAX_FILES}.`);

  const required = acceptanceIdsOf(order);
  if (required.length > 0) {
    if (!verification.acceptance?.passed) issues.push("Structured acceptance evidence is missing or failed.");
    const bound = new Set((verification.acceptance?.behavioral ?? []).map((item) => item.id));
    const unbound = required.filter((id) => !bound.has(id));
    if (unbound.length > 0) issues.push(`No acceptance evidence for ${unbound.join(", ")}.`);
  }

  if (order.MISSION_ID !== undefined) {
    try {
      const mission = new MissionStore(root, loadPolicyProject(root)).load().CURRENT_MISSION;
      if (!mission || mission.MISSION_ID !== order.MISSION_ID || !mission.WORK_IDS.includes(workId as BuntyId<"WORK">)) issues.push(`${workId} is not linked to its mission ${order.MISSION_ID}.`);
      else if (order.SLICE && !mission.SLICE_PLAN?.SLICES.some((slice) => slice.SLICE_ID === order.SLICE!.SLICE_ID && slice.WORK_ID === workId)) issues.push(`${workId} is not the work order of ${order.SLICE.SLICE_ID}.`);
    } catch (error) {
      return corrupt([`The mission store cannot be trusted: ${(error as Error).message}`]);
    }
  }
  return issues.length > 0 ? invalid(issues) : { valid: true, patchId: changePackage.PATCH_ID, baseRevision: changePackage.BASE_REVISION };
}

/** The same validation at the current HEAD of the work order's registered repository (for `bunty decide`). */
export async function validateProposalAtHead(root: string, workId: string): Promise<ProposalGateResult> {
  const evidence = readWorkOrderEvidence(root, workId);
  if ("error" in evidence) return { valid: false, kind: "STATE_CORRUPTION", issues: [evidence.error] };
  const project = engineeringProjects(root).find((item) => item.id === evidence.order.PROJECT_ID);
  if (!project) return { valid: false, kind: "STATE_CORRUPTION", issues: [`${evidence.order.PROJECT_ID} is not registered.`] };
  const head = await runGit(["rev-parse", "--verify", "HEAD^{commit}"], project.repository);
  return validateProposalForDecision(root, workId, head.exitCode === 0 ? head.stdout.trim() : "");
}

/**
 * A PROPOSAL_INVALID proposal is never shown to a human: the work order stops at HUMAN_REVIEW_REQUIRED with a HALTED
 * HUMAN_DECISION entry (so the mission blocks and a human may replan or cancel it). Idempotent per work order.
 */
export function refuseProposalAtGate(root: string, workId: string, issues: readonly string[], now?: () => string): void {
  const file = join(root, "artifacts", "self-dev", workId, "work-order.json");
  const recorded = JSON.parse(readFileSync(file, "utf8")) as WorkOrder;
  if (recorded.STATUS !== "PROPOSED") return;
  const order = transitionWorkOrder(recorded, "HUMAN_REVIEW_REQUIRED");
  const ledger = AuditLedger.forWorkOrder(root, workId as BuntyId<"WORK">, now);
  const reason = `PROPOSAL_INVALID: ${issues.join(" ")}`;
  ledger.append("PROPOSAL_REFUSED", { WORK_ID: workId }, { issues, decision: "DEC-041", modelCalls: 0 });
  ledger.append("HALTED", { WORK_ID: workId }, { reason, disposition: "HUMAN_DECISION", code: "PROPOSAL_INVALID", modelCalls: 0 });
  ledger.append("RUN_RESULT", { WORK_ID: workId }, { order, stopReason: reason, proposalRefused: true });
  writeFileAtomicSync(file, `${JSON.stringify(order, null, 2)}\n`);
}
