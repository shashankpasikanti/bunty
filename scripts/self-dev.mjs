import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createCodingModelAdapter, loadModelEnv } from "../dist/intelligence/models/src/index.js";
import { detectTestSandbox, engineeringProjects, ensureProjectRepository } from "../dist/services/engineering-executor/src/index.js";
import {
  RESOURCE_BLOCKED_EXIT_CODE,
  SelfDevInputError,
  attestationLedger,
  buildContextRecord,
  createAttestation,
  formatPreflight,
  sandboxIdentity,
  systemResourceProbe,
  verifyAttestation,
  buildRepositoryIndex,
  canonicalInputHash,
  createWorkOrder,
  decideWorkOrder,
  draftFromInput,
  inputFromFlags,
  parseFlags,
  parseSelfDevInput,
  protectedDependencyClosure,
  readRevisionFiles,
  resolveScopeGrant,
  runWorkOrder,
  ScopeAuthorizationError,
  validateWorkOrder,
  writeRepositoryIndex,
} from "../dist/services/self-development/src/index.js";
import { draftProvenanceIssues, sliceIntegration } from "../dist/services/self-development/src/phase5/index.js";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const env = loadModelEnv(root);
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
  return {
    userId,
    sessionId: `SES-${userId.slice(4)}`,
    roles,
    scope: { tenantId: "ORG-DEVELOPMENT", projectIds: engineeringProjects(root).map((project) => project.id) },
  };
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
  const order = createWorkOrder(draftFromInput(input, requester.userId));
  const project = engineeringProjects(root).find((item) => item.id === order.PROJECT_ID);
  if (!project) fail(`${order.PROJECT_ID} is not registered.`);
  const baseline = await ensureProjectRepository(project);
  const index = await buildRepositoryIndex(project.repository, baseline.headCommit);
  const indexFile = writeRepositoryIndex(root, index);
  const closure = protectedDependencyClosure(index);
  let grant;
  let grantIssues = [];
  try {
    grant = resolveScopeGrant(root, order, closure);
  } catch (error) {
    if (!(error instanceof ScopeAuthorizationError)) throw error;
    grantIssues = error.reasons.map((reason) => `Scope authorization refused: ${reason}`);
  }
  grantIssues.push(...draftProvenanceIssues(root, input, { isIntegrated: await sliceIntegration(root, project.repository) }).map((issue) => `Mission provenance refused: ${issue}`));
  const checked = validateWorkOrder(order, closure, grant);
  const validation = { valid: checked.valid && grantIssues.length === 0, issues: [...grantIssues, ...checked.issues] };
  mkdirSync(workDir(order.WORK_ID), { recursive: true });
  writeFileSync(join(workDir(order.WORK_ID), "work-order.json"), `${JSON.stringify(order, null, 2)}\n`);
  writeFileSync(join(workDir(order.WORK_ID), "input.json"), `${JSON.stringify({ INPUT_SHA256: inputSha256, input }, null, 2)}\n`);
  console.log(`WORK_ID: ${order.WORK_ID}`);
  console.log(`INPUT_SHA256: ${inputSha256} (exact input received; see input.json)`);
  console.log(`Revision: ${index.revision.slice(0, 10)} (${index.files.length} files indexed, ${closure.size} protected dependencies) -> ${indexFile}`);
  if (baseline.uncommittedChanges) console.log(`Note: ${baseline.uncommittedChanges} uncommitted change(s) are excluded; only the committed HEAD is used.`);
  if (grant) console.log(`Scope grant: ${grant.GRANT_ID} for ${grant.MISSION_ID} (${grant.CAPABILITY_ID}) covers ${grant.PATHS.join(", ")}; approved by ${grant.APPROVED_BY} under ${grant.DECISION}.`);
  if (!validation.valid) {
    console.log("Work order is INVALID and will not run:");
    for (const issue of validation.issues) console.log(`  - ${issue}`);
    process.exitCode = 1;
    return;
  }
  const contents = await readRevisionFiles(project.repository, index.revision, index.files.filter((file) => file.kind !== "OTHER" && file.bytes <= 200_000).map((file) => file.path));
  const context = buildContextRecord(index, order, (path) => contents.get(path), undefined, closure, grant);
  writeFileSync(join(workDir(order.WORK_ID), "context.json"), `${JSON.stringify(context, null, 2)}\n`);
  console.log(`CONTEXT_ID: ${context.CONTEXT_ID} (~${context.TOKEN_ESTIMATE} tokens)`);
  for (const file of context.FILES_SELECTED) console.log(`  + ${file.role} ${file.path} — ${file.why}`);
  console.log(`  ${context.FILES_REJECTED.length} candidate file(s) rejected (see context.json for reasons).`);
  if (order.MISSION_ID) console.log(`Link: node scripts/bunty.mjs link --mission ${order.MISSION_ID} (finds ${order.WORK_ID} by its MISSION_ID)`);
  console.log(`Next: npm run self-dev -- run --as ${requester.userId} --work ${order.WORK_ID}`);
}

async function run() {
  const requester = humanPrincipal(["DEVELOPER"]);
  const file = join(workDir(flags.work ?? ""), "work-order.json");
  if (!flags.work || !existsSync(file)) fail("--work WORK-<ID> must name a planned work order.");
  const order = JSON.parse(readFileSync(file, "utf8"));
  const project = engineeringProjects(root).find((item) => item.id === order.PROJECT_ID);
  const sandbox = await detectTestSandbox(root, project);
  console.log(`Running ${order.WORK_ID} on ${order.PROJECT_ID} (${sandbox.isolation}); stops at PROPOSED or HUMAN_REVIEW_REQUIRED.`);
  const result = await runWorkOrder({
    root,
    order,
    requester,
    executorDeps: {
      modelFactory: () => createCodingModelAdapter(env),
      sandbox,
      missionHistory: "RECORD_ONLY",
      onEvent: (event) => console.log(`  ${event.stage} ${event.state} — ${event.detail.slice(0, 140)}`),
    },
    verificationSandbox: sandbox,
  });
  writeFileSync(file, `${JSON.stringify(result.order, null, 2)}\n`);
  console.log(`STATUS: ${result.order.STATUS} — ${result.stopReason}`);
  if (result.changePackage) console.log(`PATCH_ID: ${result.changePackage.PATCH_ID} (${result.changePackage.FILES_CHANGED.length} files, +${result.changePackage.LINES_ADDED}/-${result.changePackage.LINES_REMOVED}) ${result.changePackage.patchPath ?? ""}`);
  if (result.verification) console.log(`TEST_RUN_ID: ${result.verification.TEST_RUN_ID} — ${result.verification.checks.map((check) => `${check.name}=${check.status}`).join(", ")}`);
  if (result.review) console.log(`REVIEW_ID: ${result.review.REVIEW_ID} — ${result.review.verdict}`);
  console.log(`Model usage: ${result.usage.modelCalls} call(s), ${result.usage.inputTokens} input / ${result.usage.outputTokens} output tokens, $${result.usage.costUsd} (${result.usage.status})`);
  console.log(`Ledger: ${result.ledgerPath}`);
  if (result.environmentBlocked) process.exitCode = RESOURCE_BLOCKED_EXIT_CODE;
  if (result.order.STATUS === "PROPOSED") console.log(`Next (a human reviewer, not the requester's automation): npm run self-dev -- decide --as USR-<REVIEWER> --roles REVIEWER --work ${order.WORK_ID} --decision APPROVE|REJECT`);
}

async function decide() {
  const roles = list(flags.roles ?? "REVIEWER", ",");
  const principal = humanPrincipal(roles);
  if (!flags.work || !["APPROVE", "REJECT"].includes(flags.decision)) fail("--work WORK-<ID> and --decision APPROVE|REJECT are required.");
  const { approval, order } = await decideWorkOrder({ root, workId: flags.work, principal, decision: flags.decision, ...(flags.reason ? { reason: flags.reason } : {}) });
  console.log(`APPROVAL_ID: ${approval.APPROVAL_ID} — ${approval.outcome}: ${approval.reason}`);
  if (approval.COMMIT_ID) console.log(`COMMIT_ID: ${approval.COMMIT_ID} on ${approval.acceptedBranch} (not merged; HEAD unchanged; merging stays a human action)`);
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
  const ledger = attestationLedger(root);
  const resources = await systemResourceProbe(root, project.profile.sandbox.memory)("ATTEST");
  ledger.append("RESOURCE_PREFLIGHT", {}, resources);
  console.log(formatPreflight(resources));
  if (resources.status !== "OK") {
    ledger.append("ENVIRONMENT_RESOURCE_BLOCKED", {}, { stage: "ATTEST", projectId: project.id, issues: resources.issues });
    console.log("ENVIRONMENT_RESOURCE_BLOCKED: attestation not started (neither PASS nor FAIL).");
    process.exitCode = RESOURCE_BLOCKED_EXIT_CODE;
    return;
  }
  const sandbox = await detectTestSandbox(root, project);
  if (project.id === "PRJ-PHASE1000" && sandbox.isolation !== "DOCKER_SANDBOX") fail("BUNTY attestations require the Docker sandbox.");
  console.log(`Attesting ${project.id} at ${flags.revision ?? "HEAD"} in ${sandbox.isolation}; every shard runs once with its own timeout.`);
  const { attestation, path } = await createAttestation({ root, project, sandbox, operator, preflight: resources, ...(flags.revision ? { revision: flags.revision } : {}) });
  console.log(`${attestation.attestationId}: ${attestation.status} — ${attestation.totals.shards} shard(s), ${attestation.totals.tests} tests, ${attestation.totals.fail} failing; revision ${attestation.revision.slice(0, 10)}`);
  for (const failure of attestation.failures) console.log(`  - ${failure}`);
  console.log(`Attestation: ${path}`);
  if (attestation.status !== "PASS") process.exitCode = 1;
}

const commands = { plan, run, decide, preflight, attest };
if (!commands[command]) usage();
else await commands[command]();
