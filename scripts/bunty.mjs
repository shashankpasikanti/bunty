import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { detectTestSandbox, engineeringProjects } from "../dist/services/engineering-executor/src/index.js";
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
  sliceIntegration,
  syncMission,
  verifyParentMission,
} from "../dist/services/self-development/src/phase5/index.js";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const [command, ...rest] = process.argv.slice(2);
const flags = parseFlags(rest);
const context = { root, ...(flags.project ? { projectId: flags.project } : {}) };
const actor = () => ({ actor: flags.as, authMode: process.env.BUNTY_AUTH_MODE });

function usage() {
  console.log(`Usage (build first with npm run build). Missions for PRJ-BUNTY only; code changes run only through scripts/self-dev.mjs.
  node scripts/bunty.mjs continue          resume the open mission, or select and persist the next one; never executes it
  node scripts/bunty.mjs status            show the persisted mission state
  node scripts/bunty.mjs approve --as USR-... --mission MSN-...    human approval; writes a work-order input skeleton
  node scripts/bunty.mjs prepare --mission MSN-...                 compile the approved mission into a complete work-order input (no model call)
  node scripts/bunty.mjs link --mission MSN-... [--work WORK-...]  link the work order self-dev plan created for the mission
  node scripts/bunty.mjs sync              read linked self-dev work orders and ledgers
  node scripts/bunty.mjs verify --mission MSN-...                  parent-level verification of a sliced mission (DEC-033) at HEAD
  node scripts/bunty.mjs complete --as USR-... --mission MSN-...   human completion (every work order ACCEPTED)
  node scripts/bunty.mjs cancel --as USR-... --mission MSN-... [--reason "..."]
  node scripts/bunty.mjs incidents backfill    load the committed incident seed and failure patterns (idempotent)
  node scripts/bunty.mjs incidents list

Approve, complete and cancel require BUNTY_AUTH_MODE=development and a human --as USR-<ID>.`);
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

async function verify() {
  const current = missionStatus(context);
  if (current.kind !== "RESUMED" || current.mission.MISSION_ID !== flags.mission || !current.mission.SLICE_PLAN || current.mission.STATUS !== "VERIFYING") return print(verifyParentMission(context, flags.mission, undefined));
  const project = engineeringProjects(root).find((item) => item.id === current.mission.RUNTIME_PROJECT_ID);
  if (!project) return print(refuse(context, "PROJECT_NOT_ALLOWED", `${current.mission.RUNTIME_PROJECT_ID} is not registered.`, { missionId: current.mission.MISSION_ID }));
  const sandbox = await detectTestSandbox(root, project);
  console.log(`Parent verification of ${current.mission.MISSION_ID} at HEAD in ${sandbox.isolation} (no model call).`);
  print(verifyParentMission(context, flags.mission, await probeParentVerification({ root, project, sandbox, mission: current.mission })));
}

const commands = {
  continue: () => print(continueMission(context)),
  status: () => print(missionStatus(context)),
  sync: async () => print(syncMission(context, { isIntegrated: await sliceIntegration(root) })),
  approve: () => print(approveMission(context, flags.mission, actor())),
  prepare,
  verify,
  link: async () => print(linkMissionWork(context, flags.mission, flags.work, { isIntegrated: await sliceIntegration(root) })),
  complete: () => print(completeMission(context, flags.mission, actor())),
  cancel: () => print(cancelMission(context, flags.mission, actor(), flags.reason ?? "")),
  incidents,
};
if (!commands[command]) usage();
else commands[command]();
