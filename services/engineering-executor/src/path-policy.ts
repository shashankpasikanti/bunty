import { existsSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";

export class PolicyViolation extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = "PolicyViolation";
  }
}

const secretPatterns: readonly RegExp[] = [
  /(^|\/)\.env(\..*)?$/i,
  /(^|\/)\.npmrc$/i,
  /(^|\/)(id_rsa|id_ed25519|id_ecdsa)(\.pub)?$/i,
  /\.(pem|key|p12|pfx|keystore|jks)$/i,
  /(^|\/)(credentials|secrets?)(\.[a-z]+)?$/i,
  /(^|\/)\.aws\//i,
  /(^|\/)\.ssh\//i,
];

const protectedWritePatterns: readonly { readonly pattern: RegExp; readonly reason: string }[] = [
  { pattern: /(^|\/)\.git(\/|$)/i, reason: "Git internals are never modified" },
  { pattern: /(^|\/)(security|policies|policy)\//i, reason: "security policy is out of scope" },
  { pattern: /(approval|auth|rbac|permission)[^/]*policy/i, reason: "approval/authorization policy is out of scope" },
  { pattern: /(^|\/)(docker-compose[^/]*|dockerfile|containerfile|procfile|vercel\.json|netlify\.toml|fly\.toml|render\.yaml)$/i, reason: "deployment configuration is out of scope" },
  { pattern: /(^|\/)\.(github|gitlab|circleci)\//i, reason: "CI/CD configuration is out of scope" },
  { pattern: /(^|\/)(deploy|deployment|infra|terraform|k8s|helm)\//i, reason: "deployment configuration is out of scope" },
  { pattern: /(^|\/)package-lock\.json$|(^|\/)package\.json$/i, reason: "dependency manifests are out of scope for a bounded defect fix" },
];

const testFilePatterns: readonly RegExp[] = [/(^|\/)(test|tests|__tests__|spec)\//i, /\.(test|spec)\.[cm]?[jt]sx?$/i];

export function toPosix(path: string): string {
  return path.split(sep).join("/");
}

export function isSecretPath(relativePath: string): boolean {
  const posix = toPosix(relativePath);
  return secretPatterns.some((pattern) => pattern.test(posix));
}

export function isTestFile(relativePath: string): boolean {
  const posix = toPosix(relativePath);
  return testFilePatterns.some((pattern) => pattern.test(posix));
}

export interface WritePolicyOptions {
  readonly allowTestEdits?: boolean;
  readonly extraProtected?: readonly { readonly pattern: RegExp; readonly reason: string }[];
}

export function writeViolation(relativePath: string, options: WritePolicyOptions = {}): string | undefined {
  const posix = toPosix(relativePath);
  if (isSecretPath(posix)) return "credential or secret files are never modified";
  const protectedMatch = [...protectedWritePatterns, ...(options.extraProtected ?? [])].find((item) => item.pattern.test(posix));
  if (protectedMatch) return protectedMatch.reason;
  if (!options.allowTestEdits && isTestFile(posix)) return "tests are evidence and are not modified by a bounded defect fix";
  return undefined;
}

export function resolveInWorkspace(workspaceRoot: string, requested: string): { readonly absolute: string; readonly relative: string } {
  if (typeof requested !== "string" || requested.trim().length === 0) throw new PolicyViolation("EMPTY_PATH", "A workspace-relative path is required.");
  if (requested.includes("\0")) throw new PolicyViolation("INVALID_PATH", "Path contains a NUL byte.");
  const normalizedRequest = requested.replace(/\\/g, "/");
  if (isAbsolute(requested) || /^[a-zA-Z]:/.test(normalizedRequest) || normalizedRequest.startsWith("/")) {
    throw new PolicyViolation("ABSOLUTE_PATH", "Absolute paths are not accepted; use a workspace-relative path.");
  }
  if (normalizedRequest.split("/").some((segment) => segment === "..")) {
    throw new PolicyViolation("PATH_TRAVERSAL", "Path traversal outside the workspace is not allowed.");
  }
  const root = resolve(workspaceRoot);
  const absolute = resolve(root, normalizedRequest);
  if (!isInside(absolute, root)) throw new PolicyViolation("WORKSPACE_ESCAPE", "Path resolves outside the authorized workspace.");
  const realRoot = realpathSync(root);
  let probe = absolute;
  while (!existsSync(probe) && isInside(dirname(probe), root) && dirname(probe) !== probe) probe = dirname(probe);
  if (existsSync(probe)) {
    const realProbe = realpathSync(probe);
    if (!isInside(realProbe, realRoot)) throw new PolicyViolation("SYMLINK_ESCAPE", "Path escapes the workspace through a symlink or junction.");
  }
  return { absolute, relative: toPosix(relative(root, absolute)) };
}

function isInside(path: string, root: string): boolean {
  const a = resolve(path).toLowerCase();
  const b = resolve(root).toLowerCase();
  return a === b || a.startsWith(`${b}${sep}`) || a.startsWith(`${b}/`);
}
