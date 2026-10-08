import { createHash } from "node:crypto";
import { isBuntyId } from "../../../packages/contracts/src/ids.js";
import { isSecretPath } from "../../engineering-executor/src/index.js";
import { BOUNDARY_RULES, isFrozenPath, normalizeRepoPath, scopeViolation } from "./protected-boundary.js";
import { MissionStateError, MissionStore } from "./phase5/mission-store.js";

/**
 * P5-011 (DEC-031). The only paths a Phase 5 mission can be authorized to change, the projects and capabilities it can be
 * authorized for, and nothing else. A mission cannot widen this policy: it is a frozen code constant in a SELF-DEV file.
 */
export const PHASE5_SCOPE_POLICY = Object.freeze({
  projectId: "PRJ-BUNTY",
  runtimeProjectId: "PRJ-PHASE1000",
  authorizedPaths: Object.freeze(["services/self-development/src/phase5/capabilities/"]),
  eligibleCapabilities: Object.freeze([
    "CAP-MSN-002",
    "CAP-OPS-CHK-001",
    "CAP-ERR-003",
    "CAP-ERR-004",
    "CAP-GAP-001",
    "CAP-GAP-002",
    "CAP-GAP-003",
    "CAP-GAP-004",
    "CAP-PRI-001",
    "CAP-PRI-002",
    "CAP-PRI-003",
    "CAP-PRI-004",
    "CAP-PI-001",
    "CAP-PI-002",
    "CAP-PI-003",
    "CAP-PI-004",
  ]),
  approvedStatuses: Object.freeze(["APPROVED", "RUNNING", "CHECKPOINTED", "PARTIALLY_VERIFIED", "VERIFYING", "REVIEW", "HUMAN_APPROVAL"]),
  decision: "DEC-031",
  backlog: "P5-011",
});

/** Recorded on the mission by the human approval transition; the scope cannot change afterwards. */
export interface MissionScopeGrant {
  readonly PATHS: readonly string[];
  readonly CAPABILITY_ID: string;
  readonly PROJECT_ID: string;
  readonly RUNTIME_PROJECT_ID: string;
  readonly DECISION: string;
  readonly APPROVED_BY: string;
  readonly SCOPE_HASH: string;
}

/** A resolved, in-memory authorization for one work order. Only objects created by resolveScopeGrant are honoured. */
export interface ScopeGrant {
  readonly GRANT_ID: string;
  readonly MISSION_ID: string;
  readonly PROJECT_ID: string;
  readonly RUNTIME_PROJECT_ID: string;
  readonly CAPABILITY_ID: string;
  readonly PATHS: readonly string[];
  readonly APPROVED_BY: string;
  readonly DECISION: string;
}

const genuineGrants = new WeakSet<ScopeGrant>();

export class ScopeAuthorizationError extends Error {
  constructor(readonly reasons: readonly string[]) {
    super(`Scope authorization refused: ${reasons.join(" ")}`);
    this.name = "ScopeAuthorizationError";
  }
}

export function scopeHash(paths: readonly string[]): string {
  return createHash("sha256").update(JSON.stringify([...paths].map(normalizeRepoPath).sort())).digest("hex");
}

const within = (path: string, entry: string): boolean => (entry.endsWith("/") ? path.startsWith(entry) : path === entry);

/** A path can be granted only inside the policy paths, and only when no protected rule other than SELF-DEV applies to it. */
export function isAuthorizablePath(path: string, closure?: ReadonlyMap<string, string>): boolean {
  if (typeof path !== "string" || path.length === 0 || path.includes("\\") || /^[a-zA-Z]:/.test(path) || path.startsWith("/")) return false;
  const posix = normalizeRepoPath(path);
  if (posix.split("/").includes("..") || posix !== path) return false;
  if (!PHASE5_SCOPE_POLICY.authorizedPaths.some((entry) => within(posix, entry))) return false;
  if (isFrozenPath(posix) || isSecretPath(posix)) return false;
  const probe = posix.endsWith("/") ? `${posix}x.ts` : posix;
  for (const item of BOUNDARY_RULES) {
    if (item.id === "SELF-DEV") continue;
    if (item.prefix !== undefined && (probe === item.prefix || probe.startsWith(item.prefix))) return false;
    if (item.pattern !== undefined && (item.pattern.test(posix) || item.pattern.test(probe))) return false;
  }
  if (closure && [...closure.keys()].some((dependency) => within(dependency, posix) || dependency === posix)) return false;
  return true;
}

export function isEligibleCapability(capabilityId: string): boolean {
  return PHASE5_SCOPE_POLICY.eligibleCapabilities.includes(capabilityId);
}

/** Pre-approval check used by the CONTINUE controller and the approval transition. It grants nothing by itself. */
export function phase5ScopeEligibility(projectId: string, capabilityId: string | undefined, paths: readonly string[], closure?: ReadonlyMap<string, string>): { readonly eligible: boolean; readonly reasons: readonly string[] } {
  const reasons: string[] = [];
  if (projectId !== PHASE5_SCOPE_POLICY.projectId) reasons.push(`${projectId} cannot use the ${PHASE5_SCOPE_POLICY.projectId} Phase 5 scope authorization.`);
  if (!capabilityId || !isEligibleCapability(capabilityId)) reasons.push(`${capabilityId ?? "(no capability)"} is not eligible for Phase 5 scope authorization (${PHASE5_SCOPE_POLICY.decision}).`);
  if (paths.length === 0) reasons.push("No path was declared.");
  for (const path of paths) if (!isAuthorizablePath(path, closure)) reasons.push(`${path} is not an authorizable Phase 5 path (only ${PHASE5_SCOPE_POLICY.authorizedPaths.join(", ")}).`);
  return { eligible: reasons.length === 0, reasons };
}

/** True when the grant is genuine, its paths are policy paths, and it covers the path. */
export function grantCovers(grant: ScopeGrant | undefined, path: string): boolean {
  if (grant === undefined || !genuineGrants.has(grant)) return false;
  const posix = normalizeRepoPath(path);
  if (!grant.PATHS.every((entry) => PHASE5_SCOPE_POLICY.authorizedPaths.some((allowed) => within(entry, allowed) || entry === allowed))) return false;
  return grant.PATHS.some((entry) => within(posix, entry));
}

export function isGenuineScopeGrant(grant: unknown): boolean {
  return typeof grant === "object" && grant !== null && genuineGrants.has(grant as ScopeGrant);
}

/** Every scope entry is either inside the grant or acceptable to the ordinary boundary without any grant. */
export function scopeBeyondGrant(scope: readonly string[], paths: readonly string[], closure?: ReadonlyMap<string, string>): readonly string[] {
  return scope.filter((entry) => {
    const posix = normalizeRepoPath(entry);
    if (paths.some((granted) => within(posix, granted))) return false;
    return scopeViolation(posix, closure) !== undefined;
  });
}

interface GrantSubject {
  readonly MISSION_ID?: string;
  readonly PROJECT_ID: string;
  readonly ALLOWED_SCOPE: readonly string[];
}

interface StoredMission {
  readonly MISSION_ID: string;
  readonly PROJECT_ID: string;
  readonly RUNTIME_PROJECT_ID: string;
  readonly CAPABILITY_ID: string;
  readonly STATUS: string;
  readonly EXPECTED_SCOPE: readonly string[];
  readonly APPROVED_BY?: string;
  readonly SCOPE_HASH?: string;
  readonly SCOPE_GRANT?: MissionScopeGrant;
}

/**
 * Resolves the scope grant for a work order from the hash-chained PRJ-BUNTY mission store.
 * No MISSION_ID: undefined (Phase 4 behaviour). Any failed check throws; there is no partial grant.
 */
export function resolveScopeGrant(root: string, order: GrantSubject, closure?: ReadonlyMap<string, string>): ScopeGrant | undefined {
  if (order.MISSION_ID === undefined) return undefined;
  const reasons: string[] = [];
  if (typeof order.MISSION_ID !== "string" || !isBuntyId(order.MISSION_ID) || !order.MISSION_ID.startsWith("MSN-")) throw new ScopeAuthorizationError(["MISSION_ID is malformed."]);
  if (order.PROJECT_ID !== PHASE5_SCOPE_POLICY.runtimeProjectId) reasons.push(`Work order project ${order.PROJECT_ID} cannot use the ${PHASE5_SCOPE_POLICY.projectId} Phase 5 scope authorization.`);
  let mission: StoredMission | null;
  try {
    mission = new MissionStore(root, PHASE5_SCOPE_POLICY.projectId).load().CURRENT_MISSION as StoredMission | null;
  } catch (error) {
    if (error instanceof MissionStateError) throw new ScopeAuthorizationError([`Mission store unusable (${error.code}): ${error.message}`]);
    throw error;
  }
  if (!mission || mission.MISSION_ID !== order.MISSION_ID) throw new ScopeAuthorizationError([...reasons, `${order.MISSION_ID} is not the current ${PHASE5_SCOPE_POLICY.projectId} mission.`]);
  if (mission.PROJECT_ID !== PHASE5_SCOPE_POLICY.projectId) reasons.push(`Mission project ${mission.PROJECT_ID} is not ${PHASE5_SCOPE_POLICY.projectId}.`);
  if (mission.RUNTIME_PROJECT_ID !== PHASE5_SCOPE_POLICY.runtimeProjectId) reasons.push(`Mission runtime project ${mission.RUNTIME_PROJECT_ID} is not ${PHASE5_SCOPE_POLICY.runtimeProjectId}.`);
  if (!PHASE5_SCOPE_POLICY.approvedStatuses.includes(mission.STATUS)) reasons.push(`Mission is ${mission.STATUS}; scope is authorized only after human mission approval.`);
  const approver = mission.APPROVED_BY;
  if (typeof approver !== "string" || !isBuntyId(approver) || !approver.startsWith("USR-")) reasons.push("Mission approval does not name a human USR identity.");
  const grant = mission.SCOPE_GRANT;
  const expected = scopeHash(mission.EXPECTED_SCOPE ?? []);
  if (!grant) reasons.push("Mission has no SCOPE_GRANT recorded at approval.");
  else {
    if (grant.APPROVED_BY !== approver) reasons.push("SCOPE_GRANT approver differs from the mission approver.");
    if (grant.SCOPE_HASH !== expected || mission.SCOPE_HASH !== expected) reasons.push("Mission scope changed after approval (scope hash mismatch).");
    if (scopeHash(grant.PATHS) !== expected) reasons.push("SCOPE_GRANT paths differ from the approved mission scope.");
    if (grant.CAPABILITY_ID !== mission.CAPABILITY_ID) reasons.push("SCOPE_GRANT capability differs from the mission capability.");
    if (grant.PROJECT_ID !== PHASE5_SCOPE_POLICY.projectId || grant.RUNTIME_PROJECT_ID !== PHASE5_SCOPE_POLICY.runtimeProjectId) reasons.push("SCOPE_GRANT project binding is not PRJ-BUNTY / PRJ-PHASE1000.");
    if (grant.DECISION !== PHASE5_SCOPE_POLICY.decision) reasons.push(`SCOPE_GRANT is not issued under ${PHASE5_SCOPE_POLICY.decision}.`);
    reasons.push(...phase5ScopeEligibility(mission.PROJECT_ID, mission.CAPABILITY_ID, grant.PATHS, closure).reasons);
    const beyond = scopeBeyondGrant(order.ALLOWED_SCOPE ?? [], grant.PATHS, closure);
    if (beyond.length > 0) reasons.push(`ALLOWED_SCOPE goes beyond the mission grant: ${beyond.join(", ")}.`);
  }
  if (reasons.length > 0 || !grant || typeof approver !== "string") throw new ScopeAuthorizationError(reasons);
  const resolved: ScopeGrant = Object.freeze({
    GRANT_ID: `GRANT-${createHash("sha256").update(JSON.stringify([mission.MISSION_ID, expected, approver])).digest("hex").slice(0, 20).toUpperCase()}`,
    MISSION_ID: mission.MISSION_ID,
    PROJECT_ID: mission.PROJECT_ID,
    RUNTIME_PROJECT_ID: mission.RUNTIME_PROJECT_ID,
    CAPABILITY_ID: mission.CAPABILITY_ID,
    PATHS: Object.freeze([...grant.PATHS]),
    APPROVED_BY: approver,
    DECISION: grant.DECISION,
  });
  genuineGrants.add(resolved);
  return resolved;
}
