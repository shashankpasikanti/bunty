import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createCodingModelAdapter, loadModelEnv } from "../dist/intelligence/models/src/index.js";
import { detectTestSandbox, engineeringProjects, ensureProjectRepository } from "../dist/services/engineering-executor/src/index.js";
import {
  buildContextRecord,
  buildRepositoryIndex,
  createWorkOrder,
  decideWorkOrder,
  protectedDependencyClosure,
  readRevisionFiles,
  runWorkOrder,
  validateWorkOrder,
  writeRepositoryIndex,
} from "../dist/services/self-development/src/index.js";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const env = loadModelEnv(root);
const [command, ...rest] = process.argv.slice(2);
const flags = Object.fromEntries(
  rest
    .map((arg, index) => (arg.startsWith("--") ? [arg.slice(2), rest[index + 1] && !rest[index + 1].startsWith("--") ? rest[index + 1] : "true"] : undefined))
    .filter(Boolean),
);
const list = (value, separator = "|") => (value ? String(value).split(separator).map((item) => item.trim()).filter(Boolean) : []);
const workDir = (workId) => join(root, "artifacts", "self-dev", workId);
const fail = (message) => {
  console.error(`self-dev: ${message}`);
  process.exit(1);
};

function usage() {
  console.log(`Usage:
  npm run self-dev -- plan --as USR-... --project PRJ-PHASE1000 --goal "..." --criteria "a|b" --scope "path,path" --tests "name|name" [--prohibited "path,path"] [--max-files 3] [--max-repairs 2] [--risk LOW]
  npm run self-dev -- run --as USR-... --work WORK-...
  npm run self-dev -- decide --as USR-... --roles REVIEWER --work WORK-... --decision APPROVE|REJECT [--reason "..."]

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

async function plan() {
  const requester = humanPrincipal(["DEVELOPER"]);
  const order = createWorkOrder({
    goal: flags.goal ?? "",
    requester: requester.userId,
    projectId: flags.project ?? "PRJ-PHASE1000",
    acceptanceCriteria: list(flags.criteria),
    allowedScope: list(flags.scope, ","),
    prohibitedScope: list(flags.prohibited, ","),
    riskLevel: flags.risk ?? "LOW",
    maxFiles: Number(flags["max-files"] ?? 3),
    maxRepairAttempts: Number(flags["max-repairs"] ?? 2),
    testRequirements: list(flags.tests),
  });
  const project = engineeringProjects(root).find((item) => item.id === order.PROJECT_ID);
  if (!project) fail(`${order.PROJECT_ID} is not registered.`);
  const baseline = await ensureProjectRepository(project);
  const index = await buildRepositoryIndex(project.repository, baseline.headCommit);
  const indexFile = writeRepositoryIndex(root, index);
  const closure = protectedDependencyClosure(index);
  const validation = validateWorkOrder(order, closure);
  mkdirSync(workDir(order.WORK_ID), { recursive: true });
  writeFileSync(join(workDir(order.WORK_ID), "work-order.json"), `${JSON.stringify(order, null, 2)}\n`);
  console.log(`WORK_ID: ${order.WORK_ID}`);
  console.log(`Revision: ${index.revision.slice(0, 10)} (${index.files.length} files indexed, ${closure.size} protected dependencies) -> ${indexFile}`);
  if (baseline.uncommittedChanges) console.log(`Note: ${baseline.uncommittedChanges} uncommitted change(s) are excluded; only the committed HEAD is used.`);
  if (!validation.valid) {
    console.log("Work order is INVALID and will not run:");
    for (const issue of validation.issues) console.log(`  - ${issue}`);
    process.exitCode = 1;
    return;
  }
  const contents = await readRevisionFiles(project.repository, index.revision, index.files.filter((file) => file.kind !== "OTHER" && file.bytes <= 200_000).map((file) => file.path));
  const context = buildContextRecord(index, order, (path) => contents.get(path), undefined, closure);
  writeFileSync(join(workDir(order.WORK_ID), "context.json"), `${JSON.stringify(context, null, 2)}\n`);
  console.log(`CONTEXT_ID: ${context.CONTEXT_ID} (~${context.TOKEN_ESTIMATE} tokens)`);
  for (const file of context.FILES_SELECTED) console.log(`  + ${file.role} ${file.path} — ${file.why}`);
  console.log(`  ${context.FILES_REJECTED.length} candidate file(s) rejected (see context.json for reasons).`);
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

const commands = { plan, run, decide };
if (!commands[command]) usage();
else await commands[command]();
