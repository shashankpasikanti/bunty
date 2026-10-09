import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createBuntyId } from "../../../packages/contracts/src/ids.js";
import { createRunWorktree, removeRunWorktree, runGit, type EngineeringProject, type TestSandbox } from "../../engineering-executor/src/index.js";
import { AuditLedger, verifyLedger } from "./audit-ledger.js";
import { readRevisionFiles } from "./repo-index.js";
import type { ResourcePreflight } from "./resource-preflight.js";
import { commandResult, manifestFor, runShardedSuite, sha256, shardPassed, type CommandResult, type ShardResult, type TestManifest } from "./test-manifest.js";
import { BUNTY_VERIFICATION_COMMANDS } from "./verification.js";
import { writeFileAtomicSync } from "./atomic-file.js";

export const ATTESTATION_SCHEMA = 1;

/** What a test run executed in: the attestation is only valid for runs in the same environment. */
export interface SandboxIdentity {
  readonly isolation: TestSandbox["isolation"];
  readonly image?: string;
  readonly imageId?: string;
  readonly nodeVersion: string;
}

/** Facts about a committed revision that an attestation binds to. */
export interface RevisionFacts {
  readonly revision: string;
  readonly treeSha: string;
  readonly packageJsonSha256: string;
  readonly packageLockSha256: string;
  readonly testFiles: readonly string[];
  readonly manifest: TestManifest;
}

export type AttestationStatus = "PASS" | "FAIL";

export interface BaselineAttestation {
  readonly schema: typeof ATTESTATION_SCHEMA;
  readonly attestationId: string;
  readonly projectId: string;
  readonly revision: string;
  readonly treeSha: string;
  readonly manifestSha256: string;
  readonly packageJsonSha256: string;
  readonly packageLockSha256: string;
  readonly sandbox: SandboxIdentity;
  readonly operator: string;
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly preflight?: ResourcePreflight;
  readonly commands: readonly CommandResult[];
  readonly shards: readonly ShardResult[];
  readonly totals: { readonly tests: number; readonly pass: number; readonly fail: number; readonly shards: number };
  readonly status: AttestationStatus;
  readonly failures: readonly string[];
  readonly bodySha256: string;
}

export function attestationsDir(root: string): string {
  return join(root, "artifacts", "self-dev", "attestations");
}

export function attestationPath(root: string, projectId: string, revision: string): string {
  return join(attestationsDir(root), `${projectId}-${revision}.json`);
}

export function attestationLedger(root: string, now?: () => string): AuditLedger {
  return new AuditLedger(join(attestationsDir(root), "ledger.jsonl"), now);
}

const absent = "ABSENT";

export async function revisionFacts(project: EngineeringProject, revision: string): Promise<RevisionFacts> {
  const resolved = await runGit(["rev-parse", "--verify", `${revision}^{commit}`], project.repository);
  if (resolved.exitCode !== 0) throw new Error(`${revision} is not a commit in ${project.id}.`);
  const commit = resolved.stdout.trim();
  const tree = (await runGit(["rev-parse", `${commit}^{tree}`], project.repository)).stdout.trim();
  const listed = await runGit(["ls-tree", "-r", "--name-only", commit], project.repository, 60_000);
  if (listed.exitCode !== 0) throw new Error(`Could not list ${commit}.`);
  const testFiles = listed.stdout.split(/\r?\n/).filter((path) => path && project.profile.featureScope.testFilePattern.test(path)).sort();
  const blobs = await readRevisionFiles(project.repository, commit, ["package.json", "package-lock.json"]);
  const packageJson = blobs.get("package.json");
  const packageLock = blobs.get("package-lock.json");
  return {
    revision: commit,
    treeSha: tree,
    packageJsonSha256: packageJson === undefined ? absent : sha256(packageJson),
    packageLockSha256: packageLock === undefined ? absent : sha256(packageLock),
    testFiles,
    manifest: manifestFor(project, packageJson, testFiles),
  };
}

function execText(command: string, args: readonly string[], timeoutMs: number): Promise<string | undefined> {
  return new Promise((resolveText) => {
    execFile(command, [...args], { timeout: timeoutMs, windowsHide: true }, (error, stdout) => resolveText(error ? undefined : String(stdout).trim()));
  });
}

/** Identifies the sandbox: for Docker, the exact image ID and the Node version baked into it. */
export async function sandboxIdentity(project: EngineeringProject, sandbox: TestSandbox): Promise<SandboxIdentity> {
  if (sandbox.isolation !== "DOCKER_SANDBOX") return { isolation: sandbox.isolation, nodeVersion: process.version };
  const image = project.profile.sandbox.image;
  const imageId = await execText("docker", ["image", "inspect", "--format", "{{.Id}}", image], 30_000);
  const env = (await execText("docker", ["image", "inspect", "--format", "{{range .Config.Env}}{{println .}}{{end}}", image], 30_000)) ?? "";
  const nodeVersion = /^NODE_VERSION=(.+)$/m.exec(env)?.[1]?.trim();
  return { isolation: sandbox.isolation, image, ...(imageId ? { imageId } : {}), nodeVersion: nodeVersion ? `v${nodeVersion.replace(/^v/, "")}` : "UNKNOWN" };
}

export function attestationBodyHash(attestation: Omit<BaselineAttestation, "bodySha256">): string {
  return sha256(JSON.stringify(attestation));
}

export interface AttestOptions {
  readonly root: string;
  readonly project: EngineeringProject;
  readonly sandbox: TestSandbox;
  readonly operator: string;
  readonly revision?: string;
  readonly preflight?: ResourcePreflight;
  readonly clock?: () => string;
}

/**
 * Stage 0: runs the complete baseline once for a committed revision in a fresh worktree (build, every manifest shard,
 * and for BUNTY typecheck and the security gate), then writes the attestation and appends it to the attestation ledger.
 */
export async function createAttestation(options: AttestOptions): Promise<{ readonly attestation: BaselineAttestation; readonly path: string }> {
  const { root, project, sandbox } = options;
  const clock = options.clock ?? (() => new Date().toISOString());
  const facts = await revisionFacts(project, options.revision ?? "HEAD");
  const identity = await sandboxIdentity(project, sandbox);
  const startedAt = clock();
  const runId = createBuntyId("RUN", `ATT${facts.revision.slice(0, 8)}${sha256(startedAt).slice(0, 7)}`);
  const workspace = await createRunWorktree(project, runId, root, facts.revision);
  const commands: CommandResult[] = [];
  const failures: string[] = [];
  let shards: readonly ShardResult[] = [];
  try {
    const run = await runShardedSuite({ project, sandbox, worktree: workspace.internalPath, sources: facts.manifest.shards.map((shard) => shard.source) });
    commands.push(...run.prepare);
    shards = run.shards;
    if (run.refused) failures.push(run.refused);
    for (const prepared of run.prepare) if (prepared.exitCode !== 0 || prepared.timedOut) failures.push(`${prepared.command} failed (exit ${prepared.exitCode}${prepared.timedOut ? ", timed out" : ""})`);
    for (const shard of shards) if (!shardPassed(shard)) failures.push(`${shard.source}: exit ${shard.exitCode}${shard.timedOut ? ", timed out" : ""}, ${shard.tests ?? 0} tests, ${shard.fail ?? "?"} failing`);
    if (project.id === "PRJ-PHASE1000" && failures.length === 0) {
      for (const [name, command] of [["TYPECHECK", BUNTY_VERIFICATION_COMMANDS.TYPECHECK], ["SECURITY", BUNTY_VERIFICATION_COMMANDS.SECURITY]] as const) {
        const result = commandResult(name, command, await sandbox.run(workspace.internalPath, command, project.profile.commandTimeoutMs, project.profile.env));
        commands.push(result);
        if (result.exitCode !== 0 || result.timedOut) failures.push(`${name} failed (exit ${result.exitCode}${result.timedOut ? ", timed out" : ""})`);
      }
    }
  } finally {
    await removeRunWorktree(project, runId, root);
  }
  if (shards.length !== facts.manifest.shards.length) failures.push(`${shards.length} of ${facts.manifest.shards.length} manifest shards ran`);
  const totals = { ...shards.reduce((sum, shard) => ({ tests: sum.tests + (shard.tests ?? 0), pass: sum.pass + (shard.pass ?? 0), fail: sum.fail + (shard.fail ?? 0) }), { tests: 0, pass: 0, fail: 0 }), shards: shards.length };
  const body: Omit<BaselineAttestation, "bodySha256"> = {
    schema: ATTESTATION_SCHEMA,
    attestationId: `ATTEST-${facts.revision.slice(0, 12).toUpperCase()}-${sha256(startedAt).slice(0, 8).toUpperCase()}`,
    projectId: project.id,
    revision: facts.revision,
    treeSha: facts.treeSha,
    manifestSha256: facts.manifest.sha256,
    packageJsonSha256: facts.packageJsonSha256,
    packageLockSha256: facts.packageLockSha256,
    sandbox: identity,
    operator: options.operator,
    startedAt,
    finishedAt: clock(),
    ...(options.preflight ? { preflight: options.preflight } : {}),
    commands,
    shards: shards.map((shard) => ({ ...shard, passingTests: [] })),
    totals,
    status: failures.length === 0 ? "PASS" : "FAIL",
    failures,
  };
  const attestation: BaselineAttestation = { ...body, bodySha256: attestationBodyHash(body) };
  const path = attestationPath(root, project.id, facts.revision);
  mkdirSync(dirname(path), { recursive: true });
  writeFileAtomicSync(path, `${JSON.stringify(attestation, null, 2)}\n`);
  attestationLedger(root).append("ATTESTED", {}, { attestationId: attestation.attestationId, projectId: project.id, revision: facts.revision, status: attestation.status, bodySha256: attestation.bodySha256, totals, path });
  return { attestation, path };
}

export type AttestationIssue =
  | "ATTESTATION_MISSING"
  | "UNKNOWN_SCHEMA"
  | "BODY_HASH_MISMATCH"
  | "PROJECT_MISMATCH"
  | "REVISION_MISMATCH"
  | "TREE_MISMATCH"
  | "MANIFEST_MISMATCH"
  | "PACKAGE_JSON_MISMATCH"
  | "PACKAGE_LOCK_MISMATCH"
  | "NOT_PASSED"
  | "SHARD_FAILED"
  | "SHARDS_INCOMPLETE"
  | "NO_TESTS"
  | "LEDGER_INVALID"
  | "NOT_LEDGERED"
  | "ISOLATION_MISMATCH"
  | "IMAGE_MISMATCH"
  | "NODE_VERSION_MISMATCH";

export interface AttestationCheck {
  readonly valid: boolean;
  readonly issues: readonly { readonly code: AttestationIssue; readonly detail: string }[];
  readonly attestation?: BaselineAttestation;
  readonly facts?: RevisionFacts;
}

export interface VerifyAttestationOptions {
  readonly root: string;
  readonly project: EngineeringProject;
  readonly revision: string;
  readonly identity: SandboxIdentity;
}

/** Fails closed: any missing, stale, failed, tampered, unledgered or environment-mismatched attestation is invalid. */
export async function verifyAttestation(options: VerifyAttestationOptions): Promise<AttestationCheck> {
  const { root, project, identity } = options;
  const issues: { code: AttestationIssue; detail: string }[] = [];
  const facts = await revisionFacts(project, options.revision);
  const path = attestationPath(root, project.id, facts.revision);
  if (!existsSync(path)) return { valid: false, issues: [{ code: "ATTESTATION_MISSING", detail: `no attestation for ${project.id} at ${facts.revision}; run \`self-dev attest\`` }], facts };
  let attestation: BaselineAttestation;
  try {
    attestation = JSON.parse(readFileSync(path, "utf8")) as BaselineAttestation;
  } catch {
    return { valid: false, issues: [{ code: "BODY_HASH_MISMATCH", detail: "attestation file is not valid JSON" }], facts };
  }
  const fail = (code: AttestationIssue, detail: string) => issues.push({ code, detail });
  if (attestation.schema !== ATTESTATION_SCHEMA) fail("UNKNOWN_SCHEMA", `schema ${String(attestation.schema)}`);
  const { bodySha256, ...body } = attestation;
  if (attestationBodyHash(body) !== bodySha256) fail("BODY_HASH_MISMATCH", "the attestation body does not match its hash");
  if (attestation.projectId !== project.id) fail("PROJECT_MISMATCH", `${attestation.projectId} vs ${project.id}`);
  if (attestation.revision !== facts.revision) fail("REVISION_MISMATCH", `${attestation.revision} vs ${facts.revision}`);
  if (attestation.treeSha !== facts.treeSha) fail("TREE_MISMATCH", `${attestation.treeSha} vs ${facts.treeSha}`);
  if (attestation.manifestSha256 !== facts.manifest.sha256) fail("MANIFEST_MISMATCH", "the test manifest changed since attestation");
  if (attestation.packageJsonSha256 !== facts.packageJsonSha256) fail("PACKAGE_JSON_MISMATCH", "package.json changed since attestation");
  if (attestation.packageLockSha256 !== facts.packageLockSha256) fail("PACKAGE_LOCK_MISMATCH", "package-lock.json changed since attestation");
  if (attestation.status !== "PASS" || (attestation.failures ?? []).length > 0) fail("NOT_PASSED", `status ${attestation.status}: ${(attestation.failures ?? []).slice(0, 3).join("; ")}`);
  const shards = attestation.shards ?? [];
  const failed = shards.filter((shard) => !shardPassed(shard));
  if (failed.length > 0) fail("SHARD_FAILED", failed.map((shard) => shard.source).join(", "));
  const attested = new Set(shards.map((shard) => shard.source));
  const missing = facts.manifest.shards.filter((shard) => !attested.has(shard.source));
  if (missing.length > 0 || shards.length !== facts.manifest.shards.length) fail("SHARDS_INCOMPLETE", `${missing.length} manifest shard(s) not attested${missing.length ? `: ${missing.map((shard) => shard.source).slice(0, 5).join(", ")}` : ""}`);
  if ((attestation.totals?.tests ?? 0) <= 0) fail("NO_TESTS", "the attestation recorded no tests");
  if ((attestation.commands ?? []).some((command) => command.exitCode !== 0 || command.timedOut)) fail("NOT_PASSED", "a baseline command failed");
  const entries = attestationLedger(root).entries();
  const ledger = verifyLedger(entries);
  if (!ledger.valid) fail("LEDGER_INVALID", `attestation ledger broken at ${ledger.brokenAt}: ${ledger.reason}`);
  else if (!entries.some((entry) => entry.event === "ATTESTED" && (entry.data as { bodySha256?: string; revision?: string }).bodySha256 === bodySha256 && (entry.data as { revision?: string }).revision === facts.revision)) fail("NOT_LEDGERED", "no ledger entry records this attestation");
  const sandbox = attestation.sandbox;
  if (sandbox?.isolation !== identity.isolation) fail("ISOLATION_MISMATCH", `attested in ${sandbox?.isolation ?? "unknown"}, running in ${identity.isolation}`);
  if (project.id === "PRJ-PHASE1000" && sandbox?.isolation !== "DOCKER_SANDBOX") fail("ISOLATION_MISMATCH", "BUNTY attestations must be produced in the Docker sandbox");
  if (identity.isolation === "DOCKER_SANDBOX" && (!identity.imageId || sandbox?.imageId !== identity.imageId)) fail("IMAGE_MISMATCH", `attested image ${sandbox?.imageId ?? "unknown"}, current ${identity.imageId ?? "unknown"}`);
  if (sandbox?.nodeVersion !== identity.nodeVersion || identity.nodeVersion === "UNKNOWN") fail("NODE_VERSION_MISMATCH", `attested ${sandbox?.nodeVersion ?? "unknown"}, current ${identity.nodeVersion}`);
  return { valid: issues.length === 0, issues, attestation, facts };
}
