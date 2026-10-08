import type { ModelAdapter, ModelCompletion, ModelCompletionRequest } from "../../../intelligence/models/src/model-adapter.js";
import { PolicyViolation } from "../../engineering-executor/src/index.js";
import { normalizeRepoPath, protectedMatch, type ChangeEntry } from "./protected-boundary.js";
import type { ScopeGrant } from "./scope-authorization.js";
import type { WorkOrder } from "./work-order.js";

export type PathViolationCode = "UNAPPROVED_PATH" | "PATH_TRAVERSAL" | "PROTECTED_PATH" | "PROHIBITED_PATH" | "RENAME_NOT_PERMITTED" | "DELETE_NOT_PERMITTED";

export interface PathViolation {
  readonly path: string;
  readonly code: PathViolationCode;
  readonly reason: string;
}

export interface ApprovedPathResult {
  readonly decision: "ALLOW" | "DENY";
  readonly approvedPaths: readonly string[];
  readonly checkedPaths: readonly string[];
  readonly violations: readonly PathViolation[];
}

const unsafePath = (raw: string): boolean => {
  const posix = raw.replaceAll("\\", "/");
  return posix.length === 0 || posix.startsWith("/") || /^[a-zA-Z]:/.test(posix) || posix.split("/").includes("..");
};

/** A scope entry ending in "/" approves a directory; every other entry approves exactly one file path. */
const approves = (entry: string, path: string): boolean => (entry.endsWith("/") ? path.startsWith(entry) : path === entry);

/** Checks paths against the work order's approved paths. Approval is exact; similar names are not approved. */
export function approvedPathViolations(order: WorkOrder, paths: readonly string[], closure?: ReadonlyMap<string, string>, grant?: ScopeGrant): PathViolation[] {
  const violations: PathViolation[] = [];
  for (const raw of paths) {
    if (unsafePath(raw)) {
      violations.push({ path: raw, code: "PATH_TRAVERSAL", reason: "paths must be workspace-relative without traversal" });
      continue;
    }
    const path = normalizeRepoPath(raw);
    const protectedReason = protectedMatch(path, closure, grant);
    if (protectedReason) violations.push({ path, code: "PROTECTED_PATH", reason: `protected (${protectedReason.category}): ${protectedReason.reason}` });
    else if (order.PROHIBITED_SCOPE.some((entry) => path === entry || path.startsWith(entry.endsWith("/") ? entry : `${entry}/`))) violations.push({ path, code: "PROHIBITED_PATH", reason: "inside PROHIBITED_SCOPE" });
    else if (!order.ALLOWED_SCOPE.some((entry) => approves(entry, path))) violations.push({ path, code: "UNAPPROVED_PATH", reason: `not an approved path (approved: ${order.ALLOWED_SCOPE.join(", ")})` });
  }
  return violations;
}

/** Applies the approved-path rule to a worktree change set. Renames and deletes are never approved in Phase 4. */
export function checkApprovedChangeSet(order: WorkOrder, entries: readonly ChangeEntry[], closure?: ReadonlyMap<string, string>, grant?: ScopeGrant): ApprovedPathResult {
  const violations: PathViolation[] = [];
  const checked: string[] = [];
  for (const entry of entries) {
    checked.push(entry.path);
    if (entry.status === "R") {
      violations.push({ path: `${entry.from ?? "?"} -> ${entry.path}`, code: "RENAME_NOT_PERMITTED", reason: "renames are not approved changes" });
      continue;
    }
    if (entry.status === "D") {
      violations.push({ path: entry.path, code: "DELETE_NOT_PERMITTED", reason: "deletions are not approved changes" });
      continue;
    }
    violations.push(...approvedPathViolations(order, [entry.path], closure, grant));
  }
  return { decision: violations.length ? "DENY" : "ALLOW", approvedPaths: order.ALLOWED_SCOPE, checkedPaths: checked, violations };
}

/** Paths a coding-model proposal would touch, read from the executor's JSON schema (edits[].file, newFiles[].path). */
export function proposedPathsOf(text: string): string[] | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, ""));
  } catch {
    return undefined;
  }
  if (!parsed || typeof parsed !== "object") return undefined;
  const record = parsed as { edits?: unknown; newFiles?: unknown };
  const paths: string[] = [];
  for (const edit of Array.isArray(record.edits) ? record.edits : []) if (edit && typeof (edit as { file?: unknown }).file === "string") paths.push((edit as { file: string }).file);
  for (const file of Array.isArray(record.newFiles) ? record.newFiles : []) if (file && typeof (file as { path?: unknown }).path === "string") paths.push((file as { path: string }).path);
  return paths;
}

export interface RejectedProposal {
  readonly proposedPaths: readonly string[];
  readonly violations: readonly PathViolation[];
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly costUsd: number;
}

/**
 * Wraps the coding model handed to the executor. A proposal that touches any unapproved path is rejected before the
 * executor can apply it, and the rejection is kept as evidence. Compliant and unparseable responses pass through unchanged.
 */
export class PathEnforcingModelAdapter implements ModelAdapter {
  readonly provider: string;
  readonly model: string;
  readonly rejected: RejectedProposal[] = [];

  constructor(private readonly inner: ModelAdapter, private readonly order: WorkOrder, private readonly closure?: ReadonlyMap<string, string>, private readonly grant?: ScopeGrant) {
    this.provider = inner.provider;
    this.model = inner.model;
  }

  async complete(request: ModelCompletionRequest): Promise<ModelCompletion> {
    const completion = await this.inner.complete(request);
    const paths = proposedPathsOf(completion.text);
    if (paths === undefined) return completion;
    const violations = approvedPathViolations(this.order, paths, this.closure, this.grant);
    if (violations.length === 0) return completion;
    this.rejected.push({
      proposedPaths: paths,
      violations,
      inputTokens: completion.usage.inputTokens ?? 0,
      outputTokens: completion.usage.outputTokens ?? 0,
      costUsd: completion.costUsd ?? 0,
    });
    throw new PolicyViolation("UNAPPROVED_PATH", `Proposal rejected before apply: ${violations.map((item) => `${item.path} (${item.code})`).join(", ")}. Approved paths: ${this.order.ALLOWED_SCOPE.join(", ")}.`);
  }
}
