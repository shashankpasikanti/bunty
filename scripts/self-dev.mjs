import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { detectTestSandbox, engineeringProjects, ensureProjectRepository } from "../dist/services/engineering-executor/src/index.js";
import {
  RESOURCE_BLOCKED_EXIT_CODE,
  SelfDevInputError,
  formatPreflight,
  sandboxIdentity,
  systemResourceProbe,
  verifyAttestation,
  canonicalInputHash,
  inputFromFlags,
  parseFlags,
  parseSelfDevInput,
} from "../dist/services/self-development/src/index.js";
import { attestRuntimeProject, decidePendingWorkOrder, humanPrincipalFor, planWorkOrderFromInput, runPlannedWorkOrder } from "../dist/services/self-development/src/engine-ops.js";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const [command, ...rest] = process.argv.slice(2);
const flags = parseFlags(rest);
const list = (value, separator = "|") => (value ? String(value).split(separator).map((item) => item.trim()).filter(Boolean) : []);
const workDir = (workId) => join(root, "artifacts", "self-dev", workId);
const fail = (message) => {
  console.error(`self-dev: ${message}`);
  process.exit(1);
};

function usage() {
  console.log(`Usage (build first with npm run build; invoke node directly so no shell rewrites the input):
  node scripts/self-dev.mjs plan --as USR-... --input work-order-input.json [--dry-run]
      input JSON: {"goal": "...", "project": "PRJ-PHASE1000", "criteria": ["..."], "scope": ["path"], "tests": ["name"],
                   "prohibited": ["path"], "maxFiles": 3, "maxRepairs": 2, "maxModelCalls": 2, "risk": "LOW", "mission": "MSN-..."}
      maxModelCalls (1-6, optional) lowers the work order's model-call budget; it can never raise it
      mission (optional) names a human-approved PRJ-BUNTY mission; its P5-011 scope grant is re-checked at plan and run
      capabilityId, backlogId, scopeHash (optional, written by bunty prepare) must match that mission
  node scripts/self-dev.mjs plan --as USR-... --goal "..." --criteria "a|b" --scope "path,path" --tests "name|name" [...]
      text flags are refused with SHELL_ARGUMENT_MUTATION if a shell (for example cmd.exe via npm run) altered them
  node scripts/self-dev.mjs preflight [--project PRJ-PHASE1000]
      checks memory, commit, Docker and disk, and whether HEAD has a valid baseline attestation; exit 3 = ENVIRONMENT_RESOURCE_BLOCKED
  node scripts/self-dev.mjs attest --as USR-... [--project PRJ-PHASE1000] [--revision HEAD]
      Stage 0: runs the complete baseline once in a fresh Docker worktree and records a ledgered attestation
  node scripts/self-dev.mjs run --as USR-... --work WORK-...
      BUNTY work orders refuse to start without enough resources and a valid attestation for the base revision
  node scripts/self-dev.mjs decide --as USR-... --roles REVIEWER --work WORK-... --decision APPROVE|REJECT [--reason "..."]

Identity: production identity is not configured (fail-closed). Local use requires BUNTY_AUTH_MODE=development explicitly,
and --as names the human. The implementer is always a separate service principal; it can never approve.`);
}

function humanPrincipal(roles) {
  if (process.env.BUNTY_AUTH_MODE !== "development") fail("refusing to run: set BUNTY_AUTH_MODE=development explicitly (production identity is fail-closed).");
  const userId = flags.as;
  if (!/^USR-[A-Z0-9]{10,}$/.test(userId ?? "")) fail("--as USR-<ID> (10+ uppercase letters/digits) is required to name the human.");
  return humanPrincipalFor(root, userId, roles);
}

function receivedInput() {
  try {
    if (flags.input && flags.input !== "true") return parseSelfDevInput(readFileSync(flags.input, "utf8"));
    return inputFromFlags(flags);
  } catch (error) {
    if (error instanceof SelfDevInputError) fail(error.message);
    if (flags.input) fail(`cannot read --input ${flags.input}: ${error.message}`);
    throw error;
  }
}

async function plan() {
  const requester = humanPrincipal(["DEVELOPER"]);
  const input = receivedInput();
  const inputSha256 = canonicalInputHash(input);
  if (flags["dry-run"] === "true") {
    console.log(JSON.stringify({ INPUT_SHA256: inputSha256, input }));
    return;
  }
  let planned;
  try {
    planned = await planWorkOrderFromInput({ root, requester, input, log: console.log });
  } catch (error) {
    if (/is not registered\.$/.test(error.message)) fail(error.message);
    throw error;
  }
  const { order } = planned;
  if (!planned.valid) {
    process.exitCode = 1;
    return;
  }
  if (order.MISSION_ID) console.log(`Link: node scripts/bunty.mjs link --mission ${order.MISSION_ID} (finds ${order.WORK_ID} by its MISSION_ID)`);
  console.log(`Next: npm run self-dev -- run --as ${requester.userId} --work ${order.WORK_ID}`);
}

async function run() {
  const requester = humanPrincipal(["DEVELOPER"]);
  if (!flags.work || !existsSync(join(workDir(flags.work), "work-order.json"))) fail("--work WORK-<ID> must name a planned work order.");
  const result = await runPlannedWorkOrder({ root, requester, workId: flags.work, log: console.log });
  if (result.environmentBlocked) process.exitCode = RESOURCE_BLOCKED_EXIT_CODE;
  if (result.status === "PROPOSED") console.log(`Next (a human reviewer, not the requester's automation): npm run self-dev -- decide --as USR-<REVIEWER> --roles REVIEWER --work ${result.order.WORK_ID} --decision APPROVE|REJECT`);
}

async function decide() {
  const roles = list(flags.roles ?? "REVIEWER", ",");
  const principal = humanPrincipal(roles);
  if (!flags.work || !["APPROVE", "REJECT"].includes(flags.decision)) fail("--work WORK-<ID> and --decision APPROVE|REJECT are required.");
  const { approval, order } = await decidePendingWorkOrder({ root, workId: flags.work, principal, decision: flags.decision, ...(flags.reason ? { reason: flags.reason } : {}) });
  console.log(`APPROVAL_ID: ${approval.APPROVAL_ID} — ${approval.outcome}: ${approval.reason}`);
  if (approval.COMMIT_ID) console.log(`COMMIT_ID: ${approval.COMMIT_ID} on ${approval.acceptedBranch} (not merged; HEAD unchanged). A human merges it with: node scripts/bunty.mjs merge --as USR-<YOU> --work ${order.WORK_ID}`);
  console.log(`STATUS: ${order.STATUS}`);
  if (approval.outcome === "DENIED") process.exitCode = 1;
}

function selectedProject() {
  const project = engineeringProjects(root).find((item) => item.id === (flags.project ?? "PRJ-PHASE1000"));
  if (!project) fail(`${flags.project} is not registered.`);
  return project;
}

async function preflight() {
  const project = selectedProject();
  const result = await systemResourceProbe(root, project.profile.sandbox.memory)("PREFLIGHT");
  console.log(formatPreflight(result));
  if (result.status !== "OK") {
    process.exitCode = RESOURCE_BLOCKED_EXIT_CODE;
    return;
  }
  const baseline = await ensureProjectRepository(project);
  const sandbox = await detectTestSandbox(root, project);
  const check = await verifyAttestation({ root, project, revision: baseline.headCommit, identity: await sandboxIdentity(project, sandbox) });
  console.log(`Attestation for ${project.id} at ${baseline.headCommit.slice(0, 10)} (${sandbox.isolation}): ${check.valid ? `VALID ${check.attestation.attestationId}` : "INVALID"}`);
  for (const issue of check.issues) console.log(`  - ${issue.code}: ${issue.detail}`);
  if (!check.valid) process.exitCode = 1;
}

async function attest() {
  const operator = humanPrincipal(["DEVELOPER"]).userId;
  const project = selectedProject();
  let result;
  try {
    result = await attestRuntimeProject({ root, project, operator, log: console.log, ...(flags.revision ? { revision: flags.revision } : {}) });
  } catch (error) {
    if (error.message === "BUNTY attestations require the Docker sandbox.") fail(error.message);
    throw error;
  }
  if (result.status === "ENVIRONMENT_RESOURCE_BLOCKED") process.exitCode = RESOURCE_BLOCKED_EXIT_CODE;
  else if (result.status !== "PASS") process.exitCode = 1;
}

const commands = { plan, run, decide, preflight, attest };
if (!commands[command]) usage();
else await commands[command]();
