import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { detectTestSandbox, engineeringProjects, runGit } from "../dist/services/engineering-executor/src/index.js";
import { buildRepositoryIndex, parseFlags, protectedDependencyClosure } from "../dist/services/self-development/src/index.js";
import {
  FailurePatternStore,
  IncidentRegistry,
  approveMission,
  backfillIncidents,
  cancelMission,
  completeMission,
  continueMission,
  formatFailure,
  formatMissionCard,
  linkMissionWork,
  loadCanonicalRegistries,
  loadIncidentSeed,
  loadLessons,
  missionStatus,
  patternsFromLessons,
  prepareMissionWorkOrder,
  probeParentVerification,
  refuse,
  replanMission,
  sliceIntegration,
  syncMission,
  verifyParentMission,
  confirmImport,
  continueExternalProject,
  inspectProject,
  PortfolioStore,
  ProjectStateError,
  recordProjectRun,
  runAutopilot,
} from "../dist/services/self-development/src/phase5/index.js";
import { createEngineOps, decidePendingWorkOrder, humanPrincipalFor } from "../dist/services/self-development/src/engine-ops.js";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const [command, ...rest] = process.argv.slice(2);
const flags = parseFlags(rest);
const context = { root, ...(flags.project ? { projectId: flags.project } : {}) };
const actor = () => ({ actor: flags.as, authMode: process.env.BUNTY_AUTH_MODE });

function usage() {
  console.log(`Usage (build first with npm run build). Missions for PRJ-BUNTY only; code changes run only through scripts/self-dev.mjs.
  node scripts/bunty.mjs autopilot --as USR-... [--project PRJ-BUNTY] [--max-steps 40]
      drive the approved mission slice by slice (preflight, attest, plan, link, run, sync, parent verification);
      stops at human gates: mission approval, work-order decision, merging, mission completion, policy or failure review
  node scripts/bunty.mjs decide --as USR-... --decision APPROVE|REJECT [--work WORK-...] [--reason "..."]
      human REVIEWER decision on the PROPOSED work order (defaults to the pending one); never merges
  node scripts/bunty.mjs project import <repo-path> [--project PRJ-...]   read-only inspection; writes nothing into the repo
  node scripts/bunty.mjs project import --project PRJ-... --confirm --as USR-...   create the missing .bunty/ files
  node scripts/bunty.mjs project continue --project PRJ-...   reload a project's own state and report where it stopped
  node scripts/bunty.mjs project status                       central portfolio summary (truth stays in each project)
  node scripts/bunty.mjs continue          resume the open mission, or select and persist the next one; never executes it
  node scripts/bunty.mjs status            show the persisted mission state
  node scripts/bunty.mjs approve --as USR-... --mission MSN-...    human approval; writes a work-order input skeleton
  node scripts/bunty.mjs prepare --mission MSN-...                 compile the approved mission into a complete work-order input (no model call)
  node scripts/bunty.mjs link --mission MSN-... [--work WORK-...]  link the work order self-dev plan created for the mission
  node scripts/bunty.mjs sync              read linked self-dev work orders and ledgers
  node scripts/bunty.mjs verify --mission MSN-...                  parent-level verification of a sliced mission (DEC-033) at HEAD
  node scripts/bunty.mjs complete --as USR-... --mission MSN-...   human completion (every work order ACCEPTED)
  node scripts/bunty.mjs cancel --as USR-... --mission MSN-... [--reason "..."]
  node scripts/bunty.mjs replan --as USR-... --mission MSN-... --reason "..."
      re-plan a BLOCKED sliced mission whose slice work order halted IMPLEMENTATION_REPAIR_REQUIRED (DEC-040): the work order
      is superseded as history, the slice is unlinked for a fresh work order at the current HEAD; mission, slice, acceptance
      criteria, scope grant and approval are kept; nothing is run, approved or merged. Then run autopilot again.
  node scripts/bunty.mjs incidents backfill    load the committed incident seed and failure patterns (idempotent)
  node scripts/bunty.mjs incidents list

Approve, complete, cancel and replan require BUNTY_AUTH_MODE=development and a human --as USR-<ID>.`);
}

function capabilityOf(id) {
  try {
    return loadCanonicalRegistries(root).capabilities.find((item) => item.CAPABILITY_ID === id);
  } catch {
    return undefined;
  }
}

function print(outcome) {
  if (outcome.kind === "REFUSED") {
    console.log(`REFUSED: ${outcome.message}`);
    for (const line of formatFailure(outcome.failure)) console.log(line);
    process.exitCode = 1;
    return;
  }
  if (outcome.kind === "PLANNED" || outcome.kind === "RESUMED") {
    console.log(outcome.kind === "PLANNED" ? "NEW MISSION (persisted as PLANNED; nothing has been executed)" : "CURRENT MISSION");
    for (const line of formatMissionCard(outcome.mission, capabilityOf(outcome.mission.CAPABILITY_ID))) console.log(line);
  } else {
    console.log(`${outcome.kind}: ${outcome.message}`);
    if (outcome.kind === "AMBIGUOUS") for (const candidate of outcome.selection.tied) console.log(`  TIED: ${candidate.capability.CAPABILITY_ID} via ${candidate.backlog.ID} (priority ${candidate.capability.PRIORITY}, backlog ${candidate.backlog.PRIORITY}, unblocks ${candidate.blockingPower})`);
    if (outcome.selection && outcome.selection.kind !== "REFUSED") for (const item of outcome.selection.humanDecisions) console.log(`  HUMAN_DECISION: ${item.id} — ${item.reason}`);
  }
  const state = outcome.state;
  console.log(`PENDING_APPROVAL: ${state.PENDING_APPROVAL ? `${state.PENDING_APPROVAL.GATE} ${state.PENDING_APPROVAL.REF}` : "none"}`);
  console.log(`BLOCKERS: ${state.BLOCKERS.length > 0 ? state.BLOCKERS.join(" | ") : "none"}`);
  console.log(`LAST_COMPLETED_MISSION: ${state.LAST_COMPLETED_MISSION ? `${state.LAST_COMPLETED_MISSION.MISSION_ID} ${state.LAST_COMPLETED_MISSION.STATUS}` : "none"}`);
  console.log(`LAST_RUN: ${state.LAST_RUN ? `${state.LAST_RUN.WORK_ID} ${state.LAST_RUN.WORK_STATUS}` : "none"}`);
  console.log(`LAST_ACCEPTED_COMMIT: ${state.LAST_ACCEPTED_COMMIT ? `${state.LAST_ACCEPTED_COMMIT.COMMIT_ID} (${state.LAST_ACCEPTED_COMMIT.WORK_ID})` : "none"}`);
  if (outcome.kind === "PLANNED") console.log("STOP: waiting for human approval. CONTINUE never executes a mission.");
}

function incidents() {
  const [sub] = rest;
  if (flags.project && flags.project !== "PRJ-BUNTY") return print(refuse(context, "PROJECT_NOT_ALLOWED", `Incidents are handled for PRJ-BUNTY only; ${flags.project} was refused.`));
  const registry = new IncidentRegistry(root, "PRJ-BUNTY");
  if (sub === "backfill") {
    const result = backfillIncidents(registry, loadIncidentSeed(root));
    const patterns = FailurePatternStore.forProject(root, "PRJ-BUNTY").seed(patternsFromLessons("PRJ-BUNTY", loadLessons(root), registry.failures()));
    console.log(`Incidents: ${result.recorded} recorded, ${result.skipped} already present. Failure patterns: ${patterns.added} added, ${patterns.skipped} already present.`);
    return;
  }
  if (sub === "list") {
    for (const incident of registry.incidents()) console.log(`${incident.INCIDENT_ID} ${incident.SOURCE_KEY} — ${incident.FAILURES.length} failure(s): ${incident.CLASSES.join(", ")}${incident.HUMAN_REQUIRED ? " (human required)" : ""}`);
    return;
  }
  usage();
}

async function prepare() {
  let closure;
  try {
    closure = protectedDependencyClosure(await buildRepositoryIndex(root));
  } catch (error) {
    console.log(`WORK_ORDER_DRAFT_STATUS: REFUSED\nMISSING:\n  - the committed repository index is unavailable (${error.message})`);
    process.exitCode = 1;
    return;
  }
  const { compiled, path, nextAction } = prepareMissionWorkOrder(context, flags.mission, closure, { isIntegrated: await sliceIntegration(root) });
  console.log(`${compiled.status === "SLICED" ? "MISSION_DRAFT_STATUS" : "WORK_ORDER_DRAFT_STATUS"}: ${compiled.status}`);
  console.log(`MISSION_ID: ${compiled.missionId ?? "none"}`);
  if (compiled.status === "SLICED") {
    console.log(`SLICE_COUNT: ${compiled.slices.length}`);
    for (const slice of compiled.slices) console.log(`  ${slice.label} ${slice.sliceId}: ${slice.acceptanceIds[0]}..${slice.acceptanceIds.at(-1)} ${slice.status}${slice.workId ? ` (${slice.workId})` : ""} — ${slice.files.map((file) => `${file.ACTION} ${file.PATH}`).join(", ")}`);
    for (const item of compiled.plan?.SUPERSEDED_WORK ?? []) console.log(`  SUPERSEDED: ${item.WORK_ID} ${item.STATUS} ${item.HALT} — ${item.REASON} (${item.MODEL_CALLS} model calls; historical, never retried)`);
  }
  if (compiled.input) {
    const ids = compiled.input.criteria.flatMap((text) => text.match(/^AC-\d{2,3}(?=\s)/)?.[0] ?? []);
    console.log(`CAPABILITY_ID: ${compiled.input.capabilityId} (backlog ${compiled.input.backlogId})`);
    console.log(`SCOPE_HASH: ${compiled.input.scopeHash}`);
    console.log(`CRITERIA: ${compiled.input.criteria.length} (${ids.length} behavioural ${ids.join(", ")}; ${compiled.input.criteria.length - ids.length} scope)`);
    console.log(`TESTS: ${compiled.input.tests.length}`);
    for (const item of compiled.criteria.filter((entry) => ids.includes(entry.id))) console.log(`  ${item.id} ${item.topic} — sources: ${[...new Set(item.sources)].join(", ")}`);
    console.log(`SCOPE: ${compiled.input.scope.join(", ")}`);
    console.log(`DRAFT: ${path}`);
  } else if (compiled.status !== "SLICED") {
    console.log("MISSING:");
    for (const item of compiled.missing) console.log(`  - ${item}`);
    process.exitCode = 1;
  }
  console.log("MODEL_CALLS: 0");
  console.log(`NEXT_ACTION: ${nextAction}`);
  console.log("STOP: the work order is not planned, approved or run by prepare.");
}

function currentMissionId() {
  if (flags.mission) return flags.mission;
  const current = missionStatus(context);
  return current.kind === "RESUMED" ? current.mission.MISSION_ID : undefined;
}

async function autopilot() {
  const projectId = flags.project ?? "PRJ-BUNTY";
  const maxSteps = Number.parseInt(flags["max-steps"] ?? "40", 10);
  const result = await runAutopilot(
    { root, projectId, ...(process.env.BUNTY_ENVIRONMENT_ID ? { environmentId: process.env.BUNTY_ENVIRONMENT_ID } : {}) },
    createEngineOps({ root, actor: flags.as ?? "", log: (line) => console.log(`    ${line}`) }),
    { actor: actor(), ...(Number.isFinite(maxSteps) && maxSteps > 0 ? { maxSteps } : {}) },
  );
  for (const message of result.messages) console.log(message);
  console.log("");
  for (const line of result.evidence) console.log(`  ${line}`);
  console.log(`  OUTCOME: ${result.outcome}${result.gate ? ` (${result.gate})` : ""}`);
  console.log(`NEXT_ACTION: ${result.nextAction}`);
  if (result.checkpoint) {
    try {
      recordProjectRun({ buntyRoot: root, projectRoot: root, projectId, result, command: "autopilot" });
    } catch (error) {
      console.log(`  (project state not updated: ${error.message})`);
    }
  }
  process.exitCode = result.exitCode;
}

async function decide() {
  const state = missionStatus(context);
  const pending = state.state?.PENDING_APPROVAL;
  const workId = flags.work ?? (pending?.GATE === "WORK_ORDER_DECISION" ? pending.REF : undefined);
  if (process.env.BUNTY_AUTH_MODE !== "development" || !/^USR-[A-Z0-9]{10,}$/.test(flags.as ?? "")) return print(refuse(context, "APPROVER_NOT_HUMAN", "Refusing: a work-order decision needs BUNTY_AUTH_MODE=development and a human --as USR-<ID>."));
  if (!workId || !["APPROVE", "REJECT"].includes(flags.decision)) {
    console.log("decide: --decision APPROVE|REJECT is required, and --work WORK-<ID> when no work order is waiting for a decision.");
    process.exitCode = 1;
    return;
  }
  const { approval, order } = await decidePendingWorkOrder({ root, workId, principal: humanPrincipalFor(root, flags.as, ["REVIEWER"]), decision: flags.decision, ...(flags.reason ? { reason: flags.reason } : {}) });
  console.log(`APPROVAL_ID: ${approval.APPROVAL_ID} — ${approval.outcome}: ${approval.reason}`);
  if (approval.COMMIT_ID) console.log(`COMMIT_ID: ${approval.COMMIT_ID} on ${approval.acceptedBranch} (not merged; HEAD unchanged; integrating it stays a human action)`);
  console.log(`STATUS: ${order.STATUS}`);
  if (approval.outcome === "DENIED") process.exitCode = 1;
  print(syncMission(context, { isIntegrated: await sliceIntegration(root) }));
}

async function project() {
  const [sub, path] = rest;
  try {
    if (sub === "import" && flags.confirm === "true") {
      if (process.env.BUNTY_AUTH_MODE !== "development") throw new ProjectStateError("PROJECT_NOT_ALLOWED", "Set BUNTY_AUTH_MODE=development explicitly; confirming an import is a human action.");
      const confirmed = confirmImport({ buntyRoot: root, projectId: flags.project ?? "", confirmedBy: flags.as ?? "" });
      console.log(`Imported ${confirmed.projectId}. Created: ${confirmed.created.join(", ") || "nothing (all present)"}.`);
      if (confirmed.kept.length > 0) console.log(`Kept as they were: ${confirmed.kept.join(", ")}.`);
      console.log("NEXT_ACTION: review the new .bunty/ files in that repository and commit them there.");
      return;
    }
    if (sub === "import") {
      if (!path || path.startsWith("--")) return usage();
      const proposal = await inspectProject({ buntyRoot: root, projectPath: path, ...(flags.project ? { projectId: flags.project } : {}) });
      console.log(`Read-only inspection of ${proposal.NAME} as ${proposal.PROJECT_ID}; nothing was written into the repository.`);
      console.log(`  Git: ${proposal.SOURCE.IS_GIT ? `${proposal.SOURCE.BRANCH} @ ${proposal.SOURCE.HEAD.slice(0, 10)}, ${proposal.SOURCE.UNCOMMITTED_CHANGES} uncommitted` : "not a git repository"}`);
      const f = proposal.FINDINGS;
      console.log(`  Files scanned: ${f.FILES_SCANNED}. Tests: ${f.TEST_FILES}. Docs: ${f.DOCS.length}. Manifests: ${f.PACKAGE_MANIFESTS.join(", ") || "none"}.`);
      console.log(`  Roadmap candidates: ${f.ROADMAP_CANDIDATES.join(", ") || "none"}. Backlog candidates: ${f.BACKLOG_CANDIDATES.join(", ") || "none"}. Deployment hints: ${f.DEPLOYMENT_HINTS.join(", ") || "none"}.`);
      console.log(`  Completion: ${proposal.COMPLETION}. Current phase: ${proposal.CURRENT_PHASE}.`);
      for (const warning of proposal.WARNINGS) console.log(`  Warning: ${warning}`);
      console.log(`NEXT_ACTION: node scripts/bunty.mjs project import --project ${proposal.PROJECT_ID} --confirm --as USR-<YOU>`);
      return;
    }
    if (sub === "continue") {
      if (!flags.project || flags.project === "PRJ-BUNTY") return autopilot();
      const result = continueExternalProject({ buntyRoot: root, projectId: flags.project, runId: `RUN-CONT${Date.now().toString(36).toUpperCase().padStart(10, "0")}` });
      for (const message of result.messages) console.log(message);
      console.log(`VERDICT: ${result.verdict}`);
      console.log(`NEXT_ACTION: ${result.nextAction}`);
      process.exitCode = result.exitCode;
      return;
    }
    if (sub === "status") {
      const portfolio = new PortfolioStore(root).state();
      if (portfolio.PROJECTS.length === 0) console.log("No projects in the portfolio yet. PRJ-BUNTY appears after its first autopilot run.");
      for (const item of portfolio.PROJECTS) console.log(`${item.PROJECT_ID} ${item.STATUS} — mission ${item.CURRENT_MISSION}; last ${item.LAST_OUTCOME} at ${item.LAST_RUN_AT}; next: ${item.NEXT_ACTION}`);
      console.log(`Detailed truth lives in each project's ${portfolio.TRUTH_POINTER}.`);
      return;
    }
  } catch (error) {
    if (!(error instanceof ProjectStateError)) throw error;
    console.log(`REFUSED (${error.code}): ${error.message}`);
    process.exitCode = 1;
    return;
  }
  usage();
}

async function verify() {
  flags.mission = currentMissionId();
  const current = missionStatus(context);
  if (current.kind !== "RESUMED" || current.mission.MISSION_ID !== flags.mission || !current.mission.SLICE_PLAN || current.mission.STATUS !== "VERIFYING") return print(verifyParentMission(context, flags.mission, undefined));
  const project = engineeringProjects(root).find((item) => item.id === current.mission.RUNTIME_PROJECT_ID);
  if (!project) return print(refuse(context, "PROJECT_NOT_ALLOWED", `${current.mission.RUNTIME_PROJECT_ID} is not registered.`, { missionId: current.mission.MISSION_ID }));
  const sandbox = await detectTestSandbox(root, project);
  console.log(`Parent verification of ${current.mission.MISSION_ID} at HEAD in ${sandbox.isolation} (no model call).`);
  print(verifyParentMission(context, flags.mission, await probeParentVerification({ root, project, sandbox, mission: current.mission })));
}

async function replan() {
  const current = missionStatus(context);
  const runtimeId = current.kind === "RESUMED" ? current.mission.RUNTIME_PROJECT_ID : undefined;
  const project = engineeringProjects(root).find((item) => item.id === runtimeId);
  const head = project ? await runGit(["rev-parse", "--verify", "HEAD^{commit}"], project.repository) : undefined;
  print(replanMission(context, flags.mission, actor(), flags.reason ?? "", { head: head?.exitCode === 0 ? head.stdout.trim() : "", ...(process.env.BUNTY_ENVIRONMENT_ID ? { environmentId: process.env.BUNTY_ENVIRONMENT_ID } : {}) }));
}

const commands = {
  continue: () => print(continueMission(context)),
  status: () => print(missionStatus(context)),
  sync: async () => print(syncMission(context, { isIntegrated: await sliceIntegration(root) })),
  approve: () => print(approveMission(context, flags.mission, actor())),
  prepare,
  verify,
  link: async () => print(linkMissionWork(context, flags.mission, flags.work, { isIntegrated: await sliceIntegration(root) })),
  complete: () => print(completeMission(context, currentMissionId(), actor())),
  cancel: () => print(cancelMission(context, flags.mission, actor(), flags.reason ?? "")),
  replan,
  incidents,
  autopilot,
  decide,
  project,
};
if (!commands[command]) usage();
else commands[command]();
