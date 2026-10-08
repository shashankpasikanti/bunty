import type { AuthAuditEvent, AuthenticatedPrincipal } from "../../../packages/contracts/src/auth.js";
import { createBuntyId, type BuntyId } from "../../../packages/contracts/src/ids.js";
import { stableEvidenceHash } from "../../../packages/evidence/src/index.js";
import { AuthorizationEngine } from "../../../packages/security/src/auth.js";
import { runGit } from "../../engineering-executor/src/index.js";
import { buildChangePackage, verifyPatchIntegrity, type ChangePackage } from "./change-package.js";
import type { ChangeReview } from "./change-review.js";
import type { WorkOrder } from "./work-order.js";

export const PHASE4_POLICY = {
  AUTO_IMPLEMENT: "ALLOWED",
  AUTO_TEST: "ALLOWED",
  AUTO_REPAIR: "ALLOWED",
  AUTO_REVIEW: "ALLOWED",
  AUTO_COMMIT_TO_ACCEPTED_BASELINE: "DENY",
  AUTO_DEPLOY: "DENY",
  PROTECTED_CHANGE: "DENY",
} as const;

export type Phase4Action = keyof typeof PHASE4_POLICY;

export function policyAllows(action: Phase4Action): { readonly allowed: boolean; readonly reason: string } {
  const value = PHASE4_POLICY[action];
  return value === "ALLOWED" ? { allowed: true, reason: `${action} = ALLOWED` } : { allowed: false, reason: `${action} = DENY in Phase 4; a human decision is required` };
}

/** BUNTY never commits to the accepted baseline or deploys on its own; these entry points exist only to refuse. */
export function requestAutomaticCommit(): { readonly allowed: false; readonly reason: string } {
  return { allowed: false, reason: policyAllows("AUTO_COMMIT_TO_ACCEPTED_BASELINE").reason };
}

export function requestAutomaticDeploy(): { readonly allowed: false; readonly reason: string } {
  return { allowed: false, reason: policyAllows("AUTO_DEPLOY").reason };
}

export const IMPLEMENTER_SERVICE_ID: BuntyId<"SVC"> = "SVC-SELFDEVIMPLEMENTER";

/** The implementer is a distinct service identity with DEVELOPER only, scoped to the work order's project. It cannot hold APPROVAL_GRANT. */
export function implementerPrincipal(order: WorkOrder, tenantId: BuntyId<"ORG">): AuthenticatedPrincipal {
  return {
    userId: "USR-SELFDEVIMPLEMENTER",
    sessionId: createBuntyId("SES", `SELFDEV${order.WORK_ID}`),
    roles: ["DEVELOPER"],
    scope: { tenantId, projectIds: [order.PROJECT_ID] },
    serviceId: IMPLEMENTER_SERVICE_ID,
  };
}

export type ApprovalOutcome = "APPROVED" | "REJECTED" | "DENIED";

export interface ApprovalRecord {
  readonly APPROVAL_ID: BuntyId<"APP">;
  readonly WORK_ID: BuntyId<"WORK">;
  readonly PATCH_ID: BuntyId<"PATCH">;
  readonly REVIEW_ID: BuntyId<"REV">;
  readonly outcome: ApprovalOutcome;
  readonly requestedDecision: "APPROVE" | "REJECT";
  readonly approverUserId?: BuntyId<"USR">;
  readonly reason: string;
  readonly authorization?: AuthAuditEvent;
  readonly COMMIT_ID?: string;
  readonly acceptedBranch?: string;
  readonly decidedAt: string;
}

export interface DecisionInput {
  readonly order: WorkOrder;
  readonly changePackage: ChangePackage;
  readonly patch: string;
  readonly review: ChangeReview;
  readonly decision: "APPROVE" | "REJECT";
  readonly principal: AuthenticatedPrincipal | undefined;
  readonly implementer: AuthenticatedPrincipal;
  readonly tenantId: BuntyId<"ORG">;
  /** The project repository whose HEAD must still equal BASE_REVISION. */
  readonly repository: string;
  /** The isolated worktree holding the reviewed change. */
  readonly worktree: string;
  readonly reason?: string;
  readonly traceId?: BuntyId<"TRACE">;
  readonly now?: () => string;
}

export function acceptedBranchFor(workId: BuntyId<"WORK">): string {
  return `bunty/accepted/${workId}`;
}

async function gitOut(cwd: string, args: readonly string[]): Promise<string> {
  const result = await runGit(args, cwd, 60_000);
  if (result.exitCode !== 0) throw new Error(`git ${args[0]} failed: ${result.stderr.trim().slice(0, 200)}`);
  return result.stdout.trim();
}

/**
 * Records a human accept/reject decision for a reviewed change package.
 * Approval creates a commit on bunty/accepted/<WORK-ID> whose parent is BASE_REVISION. The repository HEAD and current branch are never moved.
 */
export async function decideChangePackage(input: DecisionInput): Promise<ApprovalRecord> {
  const { order, changePackage, review, principal, implementer } = input;
  const decidedAt = (input.now ?? (() => new Date().toISOString()))();
  const base = {
    APPROVAL_ID: createBuntyId("APP", stableEvidenceHash(JSON.stringify([changePackage.PATCH_ID, review.REVIEW_ID, principal?.userId ?? "", input.decision, decidedAt]))),
    WORK_ID: order.WORK_ID,
    PATCH_ID: changePackage.PATCH_ID,
    REVIEW_ID: review.REVIEW_ID,
    requestedDecision: input.decision,
    ...(principal ? { approverUserId: principal.userId } : {}),
    decidedAt,
  };
  const deny = (reason: string, authorization?: AuthAuditEvent): ApprovalRecord => ({ ...base, outcome: "DENIED", reason, ...(authorization ? { authorization } : {}) });

  if (!principal) return deny("An authenticated human principal is required.");
  if (principal.userId === implementer.userId || (implementer.serviceId !== undefined && principal.serviceId === implementer.serviceId)) return deny("The implementer cannot decide on its own change.");
  if (principal.serviceId !== undefined) return deny("Service principals cannot approve self-development changes.");
  const engine = new AuthorizationEngine();
  const authorization = engine.evaluate(principal, {
    action: "APPROVAL_GRANT",
    resource: { kind: "APPROVAL", resourceId: changePackage.PATCH_ID, tenantId: input.tenantId, projectId: order.PROJECT_ID, sensitivity: "CONFIDENTIAL" },
  });
  const audit = engine.auditEvent(authorization, input.traceId);
  if (authorization.decision !== "ALLOW") return deny(`APPROVAL_GRANT denied: ${authorization.reason}`, audit);

  if (input.decision === "REJECT") return { ...base, outcome: "REJECTED", reason: input.reason ?? "Rejected by the human reviewer.", authorization: audit };

  if (order.STATUS !== "PROPOSED") return deny(`Work order is ${order.STATUS}, not PROPOSED.`, audit);
  if (review.PATCH_ID !== changePackage.PATCH_ID) return deny("The review does not belong to this change package.", audit);
  if (review.verdict !== "PASS") return deny(`Review verdict is ${review.verdict}; only PASS can be approved.`, audit);
  if (!verifyPatchIntegrity(changePackage, input.patch)) return deny("PATCH_ID or patchSha256 does not match the patch.", audit);
  const head = await gitOut(input.repository, ["rev-parse", "HEAD"]);
  if (head !== changePackage.BASE_REVISION) return deny(`BASE_REVISION ${changePackage.BASE_REVISION.slice(0, 10)} is no longer the repository HEAD (${head.slice(0, 10)}); stale base: run the autopilot, it replays and re-verifies the same patch on HEAD.`, audit);
  const current = await buildChangePackage({ worktree: input.worktree, baseRevision: changePackage.BASE_REVISION, branch: changePackage.BRANCH, workId: order.WORK_ID });
  if (current.status !== "PACKAGED" || current.changePackage.patchSha256 !== changePackage.patchSha256) return deny("The worktree no longer matches the reviewed patch.", audit);
  const branch = acceptedBranchFor(order.WORK_ID);
  if ((await runGit(["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`], input.repository)).exitCode === 0) return deny(`${branch} already exists.`, audit);

  const symbolicBefore = (await runGit(["symbolic-ref", "-q", "HEAD"], input.repository)).stdout.trim();
  await gitOut(input.worktree, ["add", "-A"]);
  const message = [
    `BUNTY self-development: ${order.GOAL.split(/\r?\n/)[0]?.slice(0, 72) ?? order.WORK_ID}`,
    "",
    `WORK_ID: ${order.WORK_ID}`,
    `PATCH_ID: ${changePackage.PATCH_ID}`,
    `REVIEW_ID: ${review.REVIEW_ID}`,
    `APPROVAL_ID: ${base.APPROVAL_ID}`,
    `Approved-by: ${principal.userId}`,
  ].join("\n");
  await gitOut(input.worktree, ["commit", "-q", "--no-verify", "-m", message]);
  const commit = await gitOut(input.worktree, ["rev-parse", "HEAD"]);
  const parent = await gitOut(input.worktree, ["rev-parse", `${commit}^`]);
  if (parent !== changePackage.BASE_REVISION) throw new Error("Accepted commit parent does not equal BASE_REVISION.");
  await gitOut(input.repository, ["branch", branch, commit]);
  const headAfter = await gitOut(input.repository, ["rev-parse", "HEAD"]);
  const symbolicAfter = (await runGit(["symbolic-ref", "-q", "HEAD"], input.repository)).stdout.trim();
  if (headAfter !== head || symbolicAfter !== symbolicBefore) throw new Error("Repository HEAD moved during approval; this must never happen.");
  return { ...base, outcome: "APPROVED", reason: input.reason ?? "Approved by the human reviewer.", authorization: audit, COMMIT_ID: commit, acceptedBranch: branch };
}
