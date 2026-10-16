import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { detectTestSandbox, engineeringProjects, runGit } from "../dist/services/engineering-executor/src/index.js";
import { buildRepositoryIndex, candidateSentence, parseFlags, protectedDependencyClosure, summarizeSweep, sweepWorkspace, workOrderRunFacts } from "../dist/services/self-development/src/index.js";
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
  reverifyParentMission,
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
  docsDecision,
  humanCommand,
  humanMergeAcceptedWork,
  applyCapabilityStateProposal,
  applyAcceptanceSpecProposal,
  authorizeVerificationExtension,
  validateProposalAtHead,
  acquireProjectLease,
  breakUnverifiableLease,
  runSelfHeal,
  SELF_HEAL_OWNER,
} from "../dist/services/self-development/src/phase5/index.js";
import { createEngineOps, decidePendingWorkOrder, humanPrincipalFor } from "../dist/services/self-development/src/engine-ops.js";
import { createSelfHealEnvironment } from "../dist/services/self-development/src/phase5/self-heal/engine-actions.js";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const [command, ...rest] = process.argv.slice(2);
const flags = parseFlags(rest);
const context = { root, ...(flags.project ? { projectId: flags.project } : {}) };
const actor = () => ({ actor: flags.as, authMode: process.env.BUNTY_AUTH_MODE });

function usage() {
  console.log(`Usage (build first with npm run build). Missions for PRJ-BUNTY only; code changes run only through scripts/self-dev.mjs.
  node scripts/bunty.mjs autopilot --as USR-... [--project PRJ-BUNTY] [--max-steps 40]
      drive the approved mission slice by slice (preflight, attest, plan, link, run, sync, parent verification);
      stops at human gates: mission approval, work-order decision, merge (bunty merge), mission completion, policy or failure review
  node scripts/bunty.mjs autopilot --as USR-SHASHANK001 [--project PRJ-BUNTY] --self-heal [--max-iterations 24]
      DEC-043: loops the autopilot under the owner's standing self-heal policy: approves a proposal that passed every gate,
      merges accepted work (never forced; a conflict stops), replans a slice whose failure is PROVEN, waits out resources or a
      provider, and completes the mission after parent verification passed; everything else stops with HUMAN_REQUIRED
  node scripts/bunty.mjs decide --as USR-... --decision APPROVE|REJECT [--work WORK-...] [--reason "..."]
      human REVIEWER decision on the PROPOSED work order (defaults to the pending one); never merges
  node scripts/bunty.mjs verification authorize --as USR-... --work WORK-... --patch PATCH-... --reason "..."
      authorize exactly one additional deterministic verification of the same preserved work and patch; requires a current passing baseline attestation
  node scripts/bunty.mjs merge --as USR-... --work WORK-...
      human-requested merge of an ACCEPTED work order of the current mission (DEC-041): fast-forward when possible, else one
      --no-ff merge commit with WORK_ID/Merged-by trailers; refused on a dirty tree, detached HEAD, a moved accepted branch
      or an unmerged earlier slice; a conflict is aborted and handed back to you. No push, no reset, no model call.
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
  node scripts/bunty.mjs verify [--as USR-...] --mission MSN-...   parent-level verification of a sliced mission (DEC-033) at HEAD;
      after a FAILED parent verification, --as USR-... re-runs it at the current HEAD (DEC-041)
  node scripts/bunty.mjs complete --as USR-... --mission MSN-...   human completion (every work order ACCEPTED)
  node scripts/bunty.mjs capability-state apply --as USR-... --proposal <path> --decision APPROVE|REJECT [--reason "..."]
      governed human decision for a capability-state proposal; APPROVE applies the exact update only if the registry base
      hash still matches, validates JSON, writes an audit record and changes only the target capability entry
  node scripts/bunty.mjs acceptance-spec apply --as USR-... --proposal <path> --decision APPROVE|REJECT [--reason "..."]
      governed human decision for an acceptance-spec proposal; APPROVE validates the proposal is still current and appends
      exactly its SPEC to docs/self-improvement/BUNTY_ACCEPTANCE_SPECS.json, REJECT records the decision and changes no spec
  node scripts/bunty.mjs cancel --as USR-... --mission MSN-... [--reason "..."]   from any open status; refused while a work order runs
  node scripts/bunty.mjs replan --as USR-... --mission MSN-... --reason "..."
      re-plan a BLOCKED mission whose stopped work order recorded why it stopped (a halt, a refusal or a human REJECT) and
      was not a security event (DEC-040/DEC-041): the work order is superseded as history and a fresh work order is planned
      at the current HEAD; mission, slice, acceptance criteria, scope grant and approval are kept; nothing is run, approved
      or merged. Then run autopilot again.
  node scripts/bunty.mjs incidents backfill    load the committed incident seed and failure patterns (idempotent)
  node scripts/bunty.mjs incidents list
  node scripts/bunty.mjs maintenance [--apply] [--break-lease --as USR-...]
      classify executor worktrees, bunty/run-* branches and leftover temp files as ACTIVE, PRESERVED or ORPHANED; the default is
      a dry run, --apply removes only ORPHANED items (never bunty/accepted/*, ledgers, patches or certification evidence; DEC-041);
      --break-lease moves aside a controller lease BUNTY cannot verify (another host or unreadable) after you confirmed no BUNTY
      process holds it

Approve, complete, cancel, replan and merge require BUNTY_AUTH_MODE=development and a human --as USR-<ID>.`);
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
  if (state.LAST_RUN) console.log(`LAST_RUN_FACTS: ${runFactsLine(state.LAST_RUN.WORK_ID)}`);
  console.log(`LAST_ACCEPTED_COMMIT: ${state.LAST_ACCEPTED_COMMIT ? `${state.LAST_ACCEPTED_COMMIT.COMMIT_ID} (${state.LAST_ACCEPTED_COMMIT.WORK_ID})` : "none"}`);
  if (outcome.kind === "PLANNED") console.log("STOP: waiting for human approval. CONTINUE never executes a mission.");
}

/** Derived, read-only view of what a work order's runs did (DEC-042); the ledgers and incidents are never rewritten. */
function runFactsLine(workId) {
  try {
    const facts = workOrderRunFacts(root, workId);
    return `${candidateSentence(facts)} (derived from ${facts.SOURCE === "LEDGER" ? "the ledger" : facts.SOURCE === "EXECUTOR_EVIDENCE" ? "executor evidence; ledger predates DEC-042" : "the ledger; no candidate evidence"})`;
  } catch (error) {
    return `unavailable (${error instanceof Error ? error.message : String(error)})`;
  }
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
    for (const incident of registry.incidents()) {
      console.log(`${incident.INCIDENT_ID} ${incident.SOURCE_KEY} — ${incident.FAILURES.length} failure(s): ${incident.CLASSES.join(", ")}${incident.HUMAN_REQUIRED ? " (human required)" : ""}`);
      const workId = incident.SOURCE_KEY.match(/\bWORK-[A-Z0-9]{10,}\b/)?.[0];
      if (workId) console.log(`  RUN_FACTS: ${runFactsLine(workId)}`);
    }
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

async function selfHeal() {
  const projectId = flags.project ?? "PRJ-BUNTY";
  if (projectId !== "PRJ-BUNTY") return print(refuse(context, "PROJECT_NOT_ALLOWED", `--self-heal runs for PRJ-BUNTY only; ${projectId} was refused.`));
  if (process.env.BUNTY_AUTH_MODE !== "development" || flags.as !== SELF_HEAL_OWNER) return print(refuse(context, "APPROVER_NOT_HUMAN", `--self-heal acts under the standing policy of ${SELF_HEAL_OWNER}: set BUNTY_AUTH_MODE=development and pass --as ${SELF_HEAL_OWNER}.`));
  const maxIterations = Number.parseInt(flags["max-iterations"] ?? "24", 10);
  const env = createSelfHealEnvironment({ root, projectId, owner: flags.as, ...(process.env.BUNTY_ENVIRONMENT_ID ? { environmentId: process.env.BUNTY_ENVIRONMENT_ID } : {}), log: (line) => console.log(`    ${line}`) });
  const report = await runSelfHeal(env, { ...(Number.isFinite(maxIterations) && maxIterations > 0 ? { maxIterations } : {}), log: (line) => console.log(line) });
  console.log("");
  if (report.diagnosis) {
    const d = report.diagnosis;
    console.log(`  FAILURE_SIGNATURE: ${d.FAILURE_SIGNATURE}`);
    console.log(`  ROOT_CAUSE_CLASS: ${d.ROOT_CAUSE_CLASS} (${d.ROOT_CAUSE_STATUS})${d.KNOWN_PATTERN ? ` KNOWN_PATTERN ${d.KNOWN_PATTERN}` : ""}`);
    console.log(`  SAFE_AUTO_FIX: ${d.SAFE_AUTO_FIX}; MODEL_NEEDED: ${d.MODEL_NEEDED ? "YES" : "NO"}; RECERTIFICATION_REQUIRED: ${d.RECERTIFICATION_REQUIRED ? "YES" : "NO"}`);
  }
  for (const reason of report.reasons) console.log(`  REASON: ${reason}`);
  console.log(`  ACTIONS: ${report.actions.join(", ") || "none"}`);
  console.log(`  MODEL_CALLS: ${report.modelCalls}`);
  console.log(`  OUTCOME: ${report.status}`);
  console.log(`NEXT_ACTION: ${report.nextAction}`);
  process.exitCode = report.exitCode;
}

async function autopilot() {
  if (flags["self-heal"] === "true") return selfHeal();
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
  if (flags.decision === "APPROVE") {
    const gate = await validateProposalAtHead(root, workId);
    if (!gate.valid) {
      console.log(`PROPOSAL_GATE: ${gate.kind} — ${gate.issues.join(" ")}`);
      console.log(`Nothing was approved. ${gate.kind === "STALE" ? `The autopilot replays the same patch at HEAD first: ${humanCommand("AUTOPILOT", { as: flags.as })}` : `Inspect it with ${humanCommand("STATUS")} and ${humanCommand("INCIDENTS")}; ${humanCommand("AUTOPILOT", { as: flags.as })} records an invalid proposal so the mission can be replanned.`}`);
      process.exitCode = 1;
      return;
    }
  }
  const { approval, order } = await decidePendingWorkOrder({ root, workId, principal: humanPrincipalFor(root, flags.as, ["REVIEWER"]), decision: flags.decision, ...(flags.reason ? { reason: flags.reason } : {}) });
  console.log(`APPROVAL_ID: ${approval.APPROVAL_ID} — ${approval.outcome}: ${approval.reason}`);
  if (approval.COMMIT_ID) console.log(`COMMIT_ID: ${approval.COMMIT_ID} on ${approval.acceptedBranch} (not merged; HEAD unchanged). A human merges it with: ${humanCommand("MERGE", { as: flags.as, work: workId })}`);
  console.log(`STATUS: ${order.STATUS}`);
  if (approval.outcome === "DENIED") process.exitCode = 1;
  print(syncMission(context, { isIntegrated: await sliceIntegration(root) }));
}

async function verification() {
  const [sub] = rest;
  if (sub !== "authorize") return usage();
  // Dispatch is intentionally explicit for the governed verification-extension action.
  if (!(sub === "authorize")) return usage();
  if (process.env.BUNTY_AUTH_MODE !== "development" || !/^USR-[A-Z0-9]{10,}$/.test(flags.as ?? "")) {
    console.log("REFUSED: verification authorize needs BUNTY_AUTH_MODE=development and a human --as USR-<ID>.");
    process.exitCode = 1;
    return;
  }
  if (!flags.work || !flags.patch || !flags.reason) {
    console.log("REFUSED: --work WORK-<ID>, --patch PATCH-<ID> and --reason \"...\" are required.");
    process.exitCode = 1;
    return;
  }
  const result = await authorizeVerificationExtension({ root, workId: flags.work, patchId: flags.patch, actor: flags.as, reason: flags.reason });
  if (result.status === "REFUSED") {
    console.log(`REFUSED (${result.code}): ${result.issues.join(" ")}`);
    process.exitCode = 1;
    return;
  }
  console.log(`VERIFICATION_EXTENSION: AUTHORIZED ${result.workId ?? flags.work} ${flags.patch}`);
  console.log(`PRIOR_RUN_COUNT: ${result.priorRunCount}`);
  console.log(`HEAD: ${result.head}`);
  console.log(`ATTESTATION_ID: ${result.attestationId}`);
  console.log("ALLOWED_ADDITIONAL_RUNS: 1");
  console.log(`NEXT_ACTION: ${humanCommand("AUTOPILOT", { as: flags.as, project: "PRJ-BUNTY" })}`);
}

async function merge() {
  const result = await humanMergeAcceptedWork(context, flags.work, actor());
  console.log(`MERGE: ${result.status} (${result.code}) — ${result.message}`);
  if (result.strategy) console.log(`STRATEGY: ${result.strategy}; HEAD ${result.before} -> ${result.after}`);
  if (result.sync) print(result.sync);
  console.log(`NEXT_ACTION: ${result.nextAction}`);
  if (result.status === "REFUSED" || result.status === "MERGE_CONFLICT") process.exitCode = 1;
}

async function capabilityState() {
  const [sub] = rest;
  if (sub !== "apply") return usage();
  // Dispatch is intentionally explicit for the DEC-041 command catalogue: sub === "apply".
  if (!(sub === "apply")) return usage();
  if (process.env.BUNTY_AUTH_MODE !== "development" || !/^USR-[A-Z0-9]{10,}$/.test(flags.as ?? "")) {
    console.log("REFUSED: capability-state apply needs BUNTY_AUTH_MODE=development and a human --as USR-<ID>.");
    process.exitCode = 1;
    return;
  }
  if (!flags.proposal || !["APPROVE", "REJECT"].includes(flags.decision)) {
    console.log("REFUSED: --proposal <path> and --decision APPROVE|REJECT are required.");
    process.exitCode = 1;
    return;
  }
  const result = applyCapabilityStateProposal({
    root,
    projectId: flags.project ?? "PRJ-BUNTY",
    proposalPath: flags.proposal,
    decision: flags.decision,
    actor: flags.as,
    ...(flags.reason ? { reason: flags.reason } : {}),
    effectiveDate: new Date().toISOString().slice(0, 10),
  });
  if (result.status === "REFUSED") {
    console.log(`REFUSED (${result.code}): ${result.issues.join(" ")}`);
    process.exitCode = 1;
    return;
  }
  if (result.status === "REJECTED") {
    console.log(`CAPABILITY_STATE: REJECTED ${result.capabilityId}`);
    console.log(`AUDIT: ${result.auditPath}`);
    return;
  }
  console.log(`CAPABILITY_STATE: APPLIED ${result.capabilityId}`);
  console.log(`STATUS: ${result.before.STATUS} -> ${result.after.STATUS}`);
  console.log(`VERIFICATION_LEVEL: ${result.before.VERIFICATION_LEVEL} -> ${result.after.VERIFICATION_LEVEL}`);
  console.log(`EVIDENCE_COUNT: ${result.after.EVIDENCE.length}`);
  console.log(`AUDIT: ${result.auditPath}`);
  console.log("NEXT_ACTION: Run node scripts/bunty.mjs continue to select the next eligible capability.");
}

async function acceptanceSpec() {
  const [sub] = rest;
  if (sub !== "apply") return usage();
  // Dispatch is intentionally explicit for the DEC-041 command catalogue: sub === "apply".
  if (!(sub === "apply")) return usage();
  if (process.env.BUNTY_AUTH_MODE !== "development" || !/^USR-[A-Z0-9]{10,}$/.test(flags.as ?? "")) {
    console.log("REFUSED: acceptance-spec apply needs BUNTY_AUTH_MODE=development and a human --as USR-<ID>.");
    process.exitCode = 1;
    return;
  }
  if (!flags.proposal || !["APPROVE", "REJECT"].includes(flags.decision)) {
    console.log("REFUSED: --proposal <path> and --decision APPROVE|REJECT are required.");
    process.exitCode = 1;
    return;
  }
  const result = applyAcceptanceSpecProposal({
    root,
    projectId: flags.project ?? "PRJ-BUNTY",
    proposalPath: flags.proposal,
    decision: flags.decision,
    actor: flags.as,
    ...(flags.reason ? { reason: flags.reason } : {}),
  });
  if (result.status === "REFUSED") {
    console.log(`REFUSED (${result.code}): ${result.issues.join(" ")}`);
    process.exitCode = 1;
    return;
  }
  if (result.status === "REJECTED") {
    console.log(`ACCEPTANCE_SPEC: REJECTED ${result.capabilityId}`);
    console.log(`AUDIT: ${result.auditPath}`);
    return;
  }
  console.log(`ACCEPTANCE_SPEC: APPLIED ${result.capabilityId}`);
  console.log(`SPEC_COUNT: ${result.specCount}`);
  console.log(`AUDIT: ${result.auditPath}`);
  console.log("NEXT_ACTION: Run node scripts/bunty.mjs continue to create the mission normally.");
}

async function sweep(apply) {
  const report = await sweepWorkspace({ root, projectId: flags.project ?? "PRJ-BUNTY", apply });
  for (const item of report.items) if (item.action !== "KEPT" || flags.verbose === "true") console.log(`  ${item.action} ${item.class} ${item.kind} ${item.id} — ${item.reason}${item.detail ? ` (${item.detail})` : ""}`);
  console.log(summarizeSweep(report));
  console.log(`NEXT_ACTION: ${apply ? `Run ${humanCommand("AUTOPILOT", { as: flags.as ?? "USR-<YOU>" })} to continue.` : `Nothing was changed. Remove the orphaned items with ${humanCommand("MAINTENANCE", { apply: "" })}`}`);
  if (report.counts.FAILED > 0) process.exitCode = 1;
}

async function maintenance() {
  if (flags["break-lease"] === "true") {
    if (process.env.BUNTY_AUTH_MODE !== "development" || !/^USR-[A-Z0-9]{10,}$/.test(flags.as ?? "")) return print(refuse(context, "APPROVER_NOT_HUMAN", "Breaking a controller lease is a human decision: set BUNTY_AUTH_MODE=development and pass --as USR-<ID>."));
    const broken = breakUnverifiableLease(root, flags.project ?? "PRJ-BUNTY");
    console.log(`BREAK_LEASE: ${broken.broken ? "DONE" : "NOT_BROKEN"} — ${broken.reason}`);
    if (!broken.broken) process.exitCode = 1;
  }
  if (flags.apply === "true") return withLease(() => sweep(true))();
  return sweep(false);
}

async function project() {
  const [sub, path] = rest;
  try {
    if (sub === "import" && flags.confirm === "true") {
      if (process.env.BUNTY_AUTH_MODE !== "development") throw new ProjectStateError("PROJECT_NOT_ALLOWED", "Set BUNTY_AUTH_MODE=development explicitly; confirming an import is a human action.");
      const confirmed = confirmImport({ buntyRoot: root, projectId: flags.project ?? "", confirmedBy: flags.as ?? "" });
      console.log(`Imported ${confirmed.projectId}. Created: ${confirmed.created.join(", ") || "nothing (all present)"}.`);
      if (confirmed.kept.length > 0) console.log(`Kept as they were: ${confirmed.kept.join(", ")}.`);
      console.log(`NEXT_ACTION: ${docsDecision("PROJECT_STATE_REVIEW", "review the new files and commit them in that repository")} Then: ${humanCommand("PROJECT_STATUS")}`);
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
  const before = missionStatus(context);
  if (before.kind === "RESUMED" && before.mission.STATUS === "BLOCKED" && before.mission.SLICE_PLAN?.PARENT_VERIFICATION?.STATUS === "FAIL") {
    const reopened = reverifyParentMission(context, flags.mission, actor());
    if (reopened.kind === "REFUSED") return print(reopened);
  }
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

/** A mutating command holds the project's controller lease, so it never interleaves with the autopilot or another command. */
function withLease(run) {
  return async () => {
    const projectId = flags.project ?? "PRJ-BUNTY";
    const acquired = acquireProjectLease(root, projectId, { command });
    if (acquired.kind !== "ACQUIRED") {
      console.log(`${acquired.kind}: ${acquired.message}`);
      console.log(
        `NEXT_ACTION: ${
          acquired.kind === "WAITING"
            ? `Run ${humanCommand("STATUS")} to watch the running controller, then run this command again after it stops.`
            : `Human decision: confirm that no BUNTY process holds ${acquired.path}, then ${humanCommand("MAINTENANCE", { apply: "", "break-lease": "", as: flags.as ?? "USR-<YOU>" })}.`
        }`,
      );
      process.exitCode = acquired.kind === "WAITING" ? 75 : 2;
      return;
    }
    try {
      await run();
    } finally {
      acquired.lease.release();
    }
  };
}

const commands = {
  continue: () => print(continueMission(context)),
  status: () => print(missionStatus(context)),
  sync: withLease(async () => print(syncMission(context, { isIntegrated: await sliceIntegration(root) }))),
  approve: withLease(() => print(approveMission(context, flags.mission, actor()))),
  prepare: withLease(prepare),
  verify: withLease(verify),
  link: withLease(async () => print(linkMissionWork(context, flags.mission, flags.work, { isIntegrated: await sliceIntegration(root) }))),
  complete: withLease(() => print(completeMission(context, currentMissionId(), actor()))),
  "capability-state": withLease(capabilityState),
  "acceptance-spec": withLease(acceptanceSpec),
  cancel: withLease(() => print(cancelMission(context, flags.mission, actor(), flags.reason ?? ""))),
  replan: withLease(replan),
  incidents,
  autopilot,
  decide: withLease(decide),
  verification: withLease(verification),
  merge: withLease(merge),
  maintenance,
  project,
};
if (!commands[command]) usage();
else commands[command]();
