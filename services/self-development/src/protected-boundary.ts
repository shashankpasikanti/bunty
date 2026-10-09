import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isSecretPath, runGit, toPosix } from "../../engineering-executor/src/index.js";
import type { RepositoryIndex } from "./repo-index.js";
import { PHASE5_SCOPE_POLICY, grantCovers, type ScopeGrant } from "./scope-authorization.js";

export const PROTECTED_CHANGE_DEFAULT = "DENY" as const;

export type ProtectedCategory =
  | "FROZEN"
  | "PHASE3_CONTROL"
  | "AUTH_RBAC"
  | "SECRET"
  | "PRODUCTION_CONFIG"
  | "CONNECTOR_TOOL_AUTHORITY"
  | "AUDIT"
  | "SECURITY_GATE"
  | "APPROVAL_POLICY"
  | "EXECUTOR"
  | "SELF_DEVELOPMENT"
  | "MODEL_ROUTING"
  | "JEV"
  | "PROTECTED_DEPENDENCY"
  | "INDIRECT_REFERENCE";

export interface BoundaryRule {
  readonly id: string;
  readonly category: ProtectedCategory;
  /** Workspace-relative POSIX path or directory prefix (directories end with "/"). */
  readonly prefix?: string;
  /** Matches anywhere in the path, for files that are protected wherever they live. */
  readonly pattern?: RegExp;
  readonly reason: string;
}

/** Single source of truth for the frozen baseline paths; a test keeps it in parity with the freeze record. */
export const FROZEN_PATHS: readonly string[] = [
  "services/engineering-executor/src/",
  "scripts/executor-feature-missions.mjs",
  "scripts/executor-golden-missions.mjs",
  "scripts/executor-self-missions.mjs",
  "apps/web/app/mission-view.tsx",
  "packages/ui/src/mission-control.ts",
  "packages/ui/src/record-presentation.ts",
  "apps/web/app/record-detail.tsx",
  "tests/executor-v2.test.ts",
  "tests/executor-security.test.ts",
  "tests/record-presentation.test.ts",
];

const rule = (id: string, category: ProtectedCategory, prefix: string, reason: string): BoundaryRule => ({ id, category, prefix, reason });

export const BOUNDARY_RULES: readonly BoundaryRule[] = [
  ...FROZEN_PATHS.map((path, index) => rule(`FROZEN-${index + 1}`, "FROZEN", path, "frozen baseline (bunty-baseline-freeze-v1)")),
  rule("P3-SECURITY", "PHASE3_CONTROL", "packages/security/", "Phase 3 security controls: auth, audit, Tool Gateway, injection detection"),
  rule("P3-CONTEXT", "PHASE3_CONTROL", "packages/context/src/", "BDB-006 untrusted wrapper and layer/trust invariants"),
  rule("P3-MEMORY", "PHASE3_CONTROL", "packages/memory/src/", "BDB-006 memory promotion rules"),
  rule("P3-EVIDENCE", "PHASE3_CONTROL", "packages/evidence/src/", "BDB-006 source trust ceilings, claims and authority"),
  rule("P3-RAG", "PHASE3_CONTROL", "packages/rag/src/", "retrieval trust downgrade for injected evidence"),
  rule("P3-HOSTILE-FIXTURES", "PHASE3_CONTROL", "tests/fixtures/hostile/", "BDB-006 red-team corpus"),
  rule("AUTH-MISSION-HTTP", "AUTH_RBAC", "packages/ui/src/mission-http.ts", "BDB-002 request authentication and authorization policy"),
  rule("AUTH-MISSION-PERSISTENCE", "AUTH_RBAC", "packages/ui/src/mission-persistence.ts", "executor principal and scope construction"),
  rule("AUTH-CONTRACTS", "AUTH_RBAC", "packages/contracts/src/auth.ts", "authorization contracts"),
  rule("AUTH-CORE", "AUTH_RBAC", "packages/domain/src/bunty-core.ts", "principal scopes and the core runtime"),
  rule("AUTH-WEB-API", "AUTH_RBAC", "apps/web/app/api/", "web request, approval and execution endpoints"),
  rule("AUTH-WEB-CONTEXT", "AUTH_RBAC", "apps/web/app/auth-required.tsx", "unauthenticated page boundary"),
  rule("AUTH-API", "AUTH_RBAC", "apps/api/", "Nest API auth guard and service principal checks"),
  rule("TOOL-CONTRACTS", "CONNECTOR_TOOL_AUTHORITY", "packages/contracts/src/tool-contracts.ts", "tool contracts and action classes"),
  rule("TOOL-SANDBOX", "CONNECTOR_TOOL_AUTHORITY", "services/sandbox/", "sandbox isolation"),
  rule("AUDIT-DATABASE", "AUDIT", "packages/database/", "persistence, migrations and auth decision audit"),
  rule("AUDIT-OBSERVABILITY", "AUDIT", "packages/observability/", "process and audit events"),
  rule("GATE-SCRIPTS", "SECURITY_GATE", "scripts/", "validation and security gate scripts"),
  rule("GATE-SECURITY-TESTS-H1A", "SECURITY_GATE", "tests/h1a-", "auth/RBAC regression tests"),
  rule("GATE-SECURITY-TESTS-H1B", "SECURITY_GATE", "tests/h1b-", "hostile evidence regression tests"),
  rule("GATE-SECURITY-TESTS-H1D", "SECURITY_GATE", "tests/h1d-", "sandbox and gateway stress tests"),
  rule("GATE-SECURITY-TESTS-H1F", "SECURITY_GATE", "tests/h1f-", "BDB-002 end-to-end auth tests"),
  rule("GATE-SECURITY-TESTS-H1G", "SECURITY_GATE", "tests/h1g-", "BDB-006 red-team tests"),
  rule("GATE-SECURITY-TESTS-H2A", "SECURITY_GATE", "tests/h2a-", "Phase 4 self-development governance tests"),
  rule("GATE-SECURITY-TESTS-H2B", "SECURITY_GATE", "tests/h2b-", "Phase 4 BSD-012 remediation governance tests"),
  rule("GATE-SECURITY-TESTS-H2C", "SECURITY_GATE", "tests/h2c-", "Phase 4 REM-005 staged validation governance tests"),
  rule("GATE-SECURITY-TESTS-P5A", "SECURITY_GATE", "tests/p5a-", "Phase 5 mission, incident and CONTINUE governance tests"),
  rule("GATE-SECURITY-TESTS-P5B", "SECURITY_GATE", "tests/p5b-", "Phase 5 scope authorization governance tests"),
  rule("GATE-P5-POLICY", "APPROVAL_POLICY", "docs/self-improvement/BUNTY_CONTINUE_POLICY.json", "CONTINUE selection, scope mapping and approval policy"),
  rule("GATE-SECURITY-TESTS-P5C", "SECURITY_GATE", "tests/p5c-", "Phase 5 mission-to-work-order compiler governance tests"),
  rule("GATE-SECURITY-TESTS-P5D", "SECURITY_GATE", "tests/p5d-", "Phase 5 bounded mission slicer governance tests"),
  rule("GATE-SECURITY-TESTS-P5E", "SECURITY_GATE", "tests/p5e-", "Phase 5 autonomous run controller governance tests"),
  rule("GATE-SECURITY-TESTS-P5F", "SECURITY_GATE", "tests/p5f-", "Phase 5 project-local state and import governance tests"),
  rule("GATE-SECURITY-TESTS-P5G", "SECURITY_GATE", "tests/p5g-", "executor retry-gate and slice-retry governance tests (DEC-035)"),
  rule("GATE-SECURITY-TESTS-P5H", "SECURITY_GATE", "tests/p5h-", "host-suspend detection and environment-recovery governance tests (DEC-036)"),
  rule("GATE-SECURITY-TESTS-P5I", "SECURITY_GATE", "tests/p5i-", "stale-base proposal recovery governance tests (DEC-037)"),
  rule("GATE-SECURITY-TESTS-P5J", "SECURITY_GATE", "tests/p5j-", "autopilot stability, crash recovery and state consistency tests (DEC-038)"),
  rule("GATE-SECURITY-TESTS-P5K", "SECURITY_GATE", "tests/p5k-", "self-development control-plane readiness tests: human actions, governed merge, lease, cleanup, crash I/O and matrices (DEC-041)"),
  rule("GATE-SECURITY-TESTS-P5L", "SECURITY_GATE", "tests/p5l-", "dependency context, candidate evidence, root-cause and run-fact truth tests (DEC-042)"),
  rule("GATE-SECURITY-FIXTURE-WORK-EC5", "SECURITY_GATE", "tests/fixtures/work-ec5/", "WORK-EC5ED3C6C365B5B08B regression evidence (DEC-042); historical copies, never edited by a work order"),
  rule("GATE-HARNESS-REMEDIATIONS", "APPROVAL_POLICY", "docs/self-improvement/BUNTY_HARNESS_REMEDIATIONS.json", "registered harness defects that permit one SLICE_RETRY (DEC-035)"),
  rule("GATE-PROJECT-STATE", "APPROVAL_POLICY", ".bunty/", "project-local operational truth (DEC-034); changed by governed state sync, never by a work order"),
  rule("GATE-P5-ACCEPTANCE-SPECS", "APPROVAL_POLICY", "docs/self-improvement/BUNTY_ACCEPTANCE_SPECS.json", "acceptance criteria compiled into mission work orders"),
  rule("GATE-ADVERSARIAL", "SECURITY_GATE", "tests/phase1-adversarial.test.ts", "adversarial regression tests"),
  rule("GATE-GATEWAY", "SECURITY_GATE", "tests/phase1b-gateway.test.ts", "Tool Gateway regression tests"),
  rule("GATE-ARCHITECTURE", "SECURITY_GATE", "tests/security-architecture.test.ts", "security architecture regression tests"),
  rule("GATE-DOCS-SECURITY", "SECURITY_GATE", "docs/security/", "security audit records"),
  rule("GATE-DOCS-STATUS", "SECURITY_GATE", "docs/status/", "authoritative status and freeze records"),
  rule("GATE-DOCS-AUDIT", "SECURITY_GATE", "docs/audit/", "readiness gates and backlog"),
  rule("EXEC-TEST-FIXTURES", "EXECUTOR", "test-fixtures/", "executor fixtures are evidence"),
  rule("SELF-DEV", "SELF_DEVELOPMENT", "services/self-development/", "the self-development governance layer never modifies itself"),
  rule("MODEL-ROUTING", "MODEL_ROUTING", "intelligence/", "model routing and provider credentials"),
  rule("AGENT-CURSOR", "SECURITY_GATE", ".cursor/", "agent instruction files"),
  rule("PROD-GITHUB", "PRODUCTION_CONFIG", ".github/", "CI/CD configuration"),
  rule("PROD-PACK", "PRODUCTION_CONFIG", "SRPAILABS_", "engineering pack and its credentials"),
  { id: "SECRET-FILES", category: "SECRET", pattern: /(^|\/)\.env(\..*)?$|(^|\/)\.npmrc$|\.(pem|key|p12|pfx|keystore|jks)$|(^|\/)(credentials|secrets?)(\.[a-z]+)?$/i, reason: "credential or secret files" },
  { id: "PROD-MANIFESTS", category: "PRODUCTION_CONFIG", pattern: /(^|\/)(package|package-lock)\.json$/i, reason: "dependency manifests and test scripts" },
  { id: "PROD-BUILD", category: "PRODUCTION_CONFIG", pattern: /(^|\/)tsconfig[^/]*\.json$|(^|\/)next\.config\.[cm]?js$/i, reason: "build configuration" },
  { id: "PROD-DEPLOY", category: "PRODUCTION_CONFIG", pattern: /(^|\/)(docker-compose[^/]*|dockerfile|containerfile|procfile|vercel\.json|netlify\.toml|fly\.toml|render\.yaml)$|(^|\/)(deploy|deployment|infra|terraform|k8s|helm)\//i, reason: "deployment configuration" },
  { id: "APPROVAL-POLICY", category: "APPROVAL_POLICY", pattern: /(approval|auth|rbac|permission)[^/]*(policy|guard|gate)/i, reason: "approval or authorization policy" },
  { id: "JEV-FILES", category: "JEV", pattern: /(^|\/)[^/]*jev[^/]*$/i, reason: "Jev stays SHADOW_ONLY with authority NONE" },
  { id: "AGENT-INSTRUCTIONS", category: "SECURITY_GATE", pattern: /(^|\/)(agents|claude)\.md$/i, reason: "agent instruction files" },
];

/** Identifiers whose appearance in added lines indicates an attempt to change protected behaviour indirectly. */
export const PROTECTED_IDENTIFIERS: readonly string[] = [
  "BUNTY_AUTH_MODE",
  "createDevelopmentPrincipal",
  "createLocalDevelopmentPrincipal",
  "AuthorizationEngine",
  "FailClosedAuthAdapter",
  "DevelopmentAuthAdapter",
  "SessionAuthAdapter",
  "resolveRequestPrincipal",
  "ToolGateway",
  "containsPromptInjection",
  "detectHostileContent",
  "wrapUntrustedEvidence",
  "effectiveEvidenceTrust",
  "validateSubmitCommandPayload",
  "authorizeExecution",
  "APPROVAL_GRANT",
  "process.env",
];

export interface ProtectedMatch {
  readonly ruleId: string;
  readonly category: ProtectedCategory;
  readonly reason: string;
}

export function normalizeRepoPath(path: string): string {
  return toPosix(path).replace(/^\.\//, "").replace(/^\/+/, "");
}

/** A genuine P5-011 scope grant lifts the SELF-DEV rule for its own paths only; every other rule still applies. */
export function protectedMatch(path: string, closure?: ReadonlyMap<string, string>, grant?: ScopeGrant): ProtectedMatch | undefined {
  const posix = normalizeRepoPath(path);
  if (isSecretPath(posix)) return { ruleId: "SECRET-EXECUTOR", category: "SECRET", reason: "credential or secret files" };
  const granted = grantCovers(grant, posix);
  for (const item of BOUNDARY_RULES) {
    if (granted && item.id === "SELF-DEV") continue;
    if (item.prefix !== undefined && (posix === item.prefix || posix.startsWith(item.prefix))) return { ruleId: item.id, category: item.category, reason: item.reason };
    if (item.pattern !== undefined && item.pattern.test(posix)) return { ruleId: item.id, category: item.category, reason: item.reason };
  }
  const via = closure?.get(posix);
  if (via !== undefined) return { ruleId: "PROTECTED-DEPENDENCY", category: "PROTECTED_DEPENDENCY", reason: `imported by protected file ${via}` };
  return undefined;
}

function inGrantablePath(path: string): boolean {
  return PHASE5_SCOPE_POLICY.authorizedPaths.some((entry) => path.startsWith(entry));
}

export function isFrozenPath(path: string): boolean {
  const posix = normalizeRepoPath(path);
  return FROZEN_PATHS.some((frozen) => posix === frozen || (frozen.endsWith("/") && posix.startsWith(frozen)));
}

/**
 * A work-order scope entry is refused when it lies inside a protected area, or when it is broad enough to contain one,
 * so a requester cannot grant authority over protected files by naming a parent directory.
 */
export function scopeViolation(scope: string, closure?: ReadonlyMap<string, string>, grant?: ScopeGrant): string | undefined {
  const posix = normalizeRepoPath(scope);
  if (posix.length === 0 || posix.includes("..") || /^[a-zA-Z]:/.test(scope) || scope.startsWith("/")) return "scope must be a workspace-relative path without traversal";
  const direct = protectedMatch(posix, closure, grant) ?? (posix.endsWith("/") ? undefined : protectedMatch(`${posix}/x`, closure, grant));
  if (direct !== undefined) return `${posix} is protected (${direct.category}: ${direct.reason})`;
  const contained = BOUNDARY_RULES.find((item) => item.prefix !== undefined && item.prefix.startsWith(posix) && item.prefix !== posix);
  if (contained) return `${posix} contains protected path ${contained.prefix} (${contained.category})`;
  const containedDependency = closure ? [...closure.keys()].find((path) => path.startsWith(posix.endsWith("/") ? posix : `${posix}/`)) : undefined;
  if (containedDependency) return `${posix} contains protected dependency ${containedDependency}`;
  return undefined;
}

/**
 * Files reachable through local imports from any protected source file are themselves protected. Grantable Phase 5
 * capability files are SELF-DEV protected, but they still join the closure when code outside that folder imports them.
 */
export function protectedDependencyClosure(index: RepositoryIndex): ReadonlyMap<string, string> {
  const byPath = new Map(index.files.map((file) => [file.path, file]));
  const closure = new Map<string, string>();
  const queue: { path: string; root: string }[] = index.files
    .filter((file) => file.imports.length > 0 && protectedMatch(file.path) !== undefined)
    .map((file) => ({ path: file.path, root: file.path }));
  while (queue.length > 0) {
    const current = queue.shift();
    if (!current) continue;
    for (const target of byPath.get(current.path)?.imports ?? []) {
      if (closure.has(target)) continue;
      const grantable = inGrantablePath(target);
      if (grantable && inGrantablePath(current.root)) continue;
      if (!grantable && protectedMatch(target) !== undefined) continue;
      closure.set(target, current.root);
      queue.push({ path: target, root: current.root });
    }
  }
  return closure;
}

export type ChangeStatus = "A" | "M" | "D" | "R";

export interface ChangeEntry {
  readonly status: ChangeStatus;
  readonly path: string;
  readonly from?: string;
}

export function parseNameStatus(nameStatus: string, untracked: readonly string[] = []): ChangeEntry[] {
  const entries: ChangeEntry[] = [];
  for (const line of nameStatus.split(/\r?\n/).map((item) => item.trim()).filter(Boolean)) {
    const [code = "", first = "", second] = line.split("\t");
    if (code.startsWith("R") || code.startsWith("C")) entries.push({ status: "R", from: normalizeRepoPath(first), path: normalizeRepoPath(second ?? first) });
    else if (code.startsWith("A")) entries.push({ status: "A", path: normalizeRepoPath(first) });
    else if (code.startsWith("D")) entries.push({ status: "D", path: normalizeRepoPath(first) });
    else entries.push({ status: "M", path: normalizeRepoPath(first) });
  }
  for (const path of untracked) if (!entries.some((entry) => entry.path === normalizeRepoPath(path))) entries.push({ status: "A", path: normalizeRepoPath(path) });
  return entries;
}

export interface BoundaryViolation {
  readonly path: string;
  readonly change: ChangeStatus;
  readonly category: ProtectedCategory;
  readonly reason: string;
}

export interface BoundaryResult {
  readonly decision: "ALLOW" | "DENY";
  readonly violations: readonly BoundaryViolation[];
  readonly checkedPaths: readonly string[];
}

export function checkChangeBoundary(entries: readonly ChangeEntry[], addedLines: ReadonlyMap<string, readonly string[]>, closure?: ReadonlyMap<string, string>, grant?: ScopeGrant): BoundaryResult {
  const violations: BoundaryViolation[] = [];
  for (const entry of entries) {
    for (const path of [entry.path, ...(entry.from ? [entry.from] : [])]) {
      const match = protectedMatch(path, closure, grant);
      if (match) violations.push({ path, change: entry.status, category: match.category, reason: `${entry.status === "R" ? "rename touching" : entry.status === "D" ? "deletion of" : "change to"} protected file: ${match.reason}` });
    }
    const added = addedLines.get(entry.path) ?? [];
    for (const identifier of PROTECTED_IDENTIFIERS) {
      if (added.some((line) => line.includes(identifier))) {
        violations.push({ path: entry.path, change: entry.status, category: "INDIRECT_REFERENCE", reason: `added code references protected identifier ${identifier}` });
      }
    }
  }
  return { decision: violations.length === 0 ? "ALLOW" : "DENY", violations, checkedPaths: entries.map((entry) => entry.path) };
}

/** Collects every change in an isolated worktree relative to the base revision, including untracked files and renames. */
export async function collectWorktreeChanges(worktree: string, baseRevision: string): Promise<{ readonly entries: readonly ChangeEntry[]; readonly addedLines: ReadonlyMap<string, readonly string[]> }> {
  const nameStatus = (await runGit(["diff", "--name-status", "-M", baseRevision], worktree)).stdout;
  const untracked = (await runGit(["ls-files", "--others", "--exclude-standard"], worktree)).stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const entries = parseNameStatus(nameStatus, untracked);
  const addedLines = new Map<string, string[]>();
  const patch = (await runGit(["diff", "-U0", "-M", baseRevision], worktree)).stdout;
  let current: string | undefined;
  for (const line of patch.split(/\r?\n/)) {
    const header = /^\+\+\+ b\/(.+)$/.exec(line);
    if (header) {
      current = normalizeRepoPath(header[1] ?? "");
      continue;
    }
    if (current && line.startsWith("+") && !line.startsWith("+++")) addedLines.set(current, [...(addedLines.get(current) ?? []), line.slice(1)]);
  }
  for (const path of untracked) {
    try {
      addedLines.set(normalizeRepoPath(path), readFileSync(join(worktree, path), "utf8").split(/\r?\n/));
    } catch {
      addedLines.set(normalizeRepoPath(path), []);
    }
  }
  return { entries, addedLines };
}

export function grantProtectedChange(): never {
  throw new Error("Protected-change grants are not supported in Phase 4; PROTECTED_CHANGE = DENY.");
}
