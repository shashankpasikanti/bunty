import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { BuntyId } from "../../../../packages/contracts/src/ids.js";
import { engineeringProjects } from "../../../engineering-executor/src/project-registry.js";
import { extractTestCases } from "../acceptance-evidence.js";
import { MAX_INPUT_MODEL_CALLS, draftFromInput, type SelfDevInput } from "../cli-input.js";
import { normalizeRepoPath, scopeViolation } from "../protected-boundary.js";
import { ScopeAuthorizationError, isAuthorizablePath, resolveScopeGrant } from "../scope-authorization.js";
import { ledgerPath, readLedger, verifyLedger } from "../audit-ledger.js";
import { acceptanceIdTokens, requirementIdentity, testIdOf } from "../test-identity.js";
import { WORK_ORDER_LIMITS, createWorkOrder, validateWorkOrder, type WorkOrder } from "../work-order.js";
import { CANONICAL_REGISTRY_PATHS, draftPath, loadCanonicalRegistries, loadPolicyProject, workStateOf, type ControllerContext } from "./continue-controller.js";
import { HUMAN_PLACEHOLDER, docsDecision, humanCommand } from "./human-actions.js";
import { buildFailureRecord } from "./error-intelligence.js";
import { IncidentRegistry, incidentEntry } from "./incident-registry.js";
import { parentVerified, validateMission, type Mission, type MissionSlice, type MissionStatus, type SlicePlan, type SupersededWork } from "./mission-contract.js";
import { defaultSliceBounds, integratedCommits, nextSliceAction, planSlices, sliceGateIssues, sliceLabel, sliceProgress, supersessionFor, workOrderSliceFor, type SliceStatus, type SliceWorkState } from "./mission-slicer.js";
import { MissionStore } from "./mission-store.js";
import { writeFileAtomicSync } from "../atomic-file.js";

/**
 * Mission -> work-order input compiler (DEC-032). Deterministic and model-free: criteria and tests come only from the
 * committed, protected acceptance spec, every criterion cites verbatim sources in the capability's design docs or the
 * canonical registries, and the result is validated exactly as `self-dev plan` validates it. It never approves,
 * plans or runs a work order.
 */
export const ACCEPTANCE_SPECS_PATH = "docs/self-improvement/BUNTY_ACCEPTANCE_SPECS.json";

export type WorkOrderDraftStatus = "READY" | "SLICED" | "NEEDS_HUMAN_INPUT" | "NEEDS_HUMAN_SCOPE_DECISION" | "NEEDS_HUMAN_DECOMPOSITION" | "REFUSED";

export interface AcceptanceSource {
  readonly doc: string;
  readonly quote: string;
}

export interface AcceptanceCriterionSpec {
  readonly ID: string;
  readonly TOPIC: string;
  readonly CRITERION: string;
  readonly TEST: string;
  readonly SOURCES: readonly AcceptanceSource[];
}

export interface AcceptanceSpec {
  readonly CAPABILITY_ID: string;
  readonly BACKLOG_ID: string;
  readonly GOAL: string;
  readonly DELIVERABLES: { readonly implementation: string; readonly test: string };
  readonly MAX_FILES: number;
  readonly PROHIBITED: readonly string[];
  readonly CRITERIA: readonly AcceptanceCriterionSpec[];
}

/** A work-order input that also carries its mission provenance; `self-dev plan` re-checks it against the mission store. */
export interface MissionWorkOrderInput extends SelfDevInput {
  readonly mission: string;
  readonly capabilityId: string;
  readonly backlogId: string;
  readonly scopeHash: string;
}

/** One ordered child work-order specification of a SLICED mission; `input` is present only when the slice is READY. */
export interface SliceDraft {
  readonly sliceId: string;
  readonly label: string;
  readonly index: number;
  readonly acceptanceIds: readonly string[];
  readonly files: MissionSlice["FILES"];
  readonly dependsOn: string | null;
  readonly status: SliceStatus;
  readonly workId: string | null;
  readonly input: MissionWorkOrderInput | null;
}

export interface CompiledWorkOrderDraft {
  readonly status: WorkOrderDraftStatus;
  readonly missionId: string | null;
  /** Exactly what is missing or refused; empty only when READY or SLICED. */
  readonly missing: readonly string[];
  /** Present when READY, or when SLICED and one slice is READY (that slice's input). */
  readonly input: MissionWorkOrderInput | null;
  readonly criteria: readonly { readonly id: string; readonly topic: string; readonly sources: readonly string[] }[];
  /** Empty unless SLICED. */
  readonly slices: readonly SliceDraft[];
  /** The slice plan (recorded or freshly cut); null unless SLICED. */
  readonly plan: SlicePlan | null;
}

export interface CompileOptions {
  readonly closure?: ReadonlyMap<string, string>;
  /** Engine state of a slice work order; defaults to the planned work order and its verified ledger. */
  readonly stateOf?: (workId: string) => SliceWorkState | undefined;
  /** Whether an accepted commit is merged into HEAD; defaults to "no" (fail closed). */
  readonly isIntegrated?: (commit: string) => boolean;
}

/** Statuses after human approval in which another governed work order may be drafted. */
const DRAFTABLE: readonly MissionStatus[] = ["APPROVED", "RUNNING", "PARTIALLY_VERIFIED"];

const ID_GRAMMAR = /^AC-\d{2,3}$/;
const SCOPE_CRITERIA = 2;
const normalize = (text: string) => text.replace(/\r\n/g, "\n").replace(/\s+/g, " ").trim();

function readSpecs(root: string): readonly AcceptanceSpec[] | string {
  const path = join(root, ACCEPTANCE_SPECS_PATH);
  if (!existsSync(path)) return `${ACCEPTANCE_SPECS_PATH} does not exist.`;
  try {
    const specs = (JSON.parse(readFileSync(path, "utf8")) as { specs?: unknown }).specs;
    return Array.isArray(specs) ? (specs as AcceptanceSpec[]) : `${ACCEPTANCE_SPECS_PATH} has no specs list.`;
  } catch (error) {
    return `${ACCEPTANCE_SPECS_PATH} is not valid JSON (${(error as Error).message}).`;
  }
}

/** Design docs named as "Design: <path>" in the notes of the given capability records. */
function designDocs(records: readonly unknown[]): Set<string> {
  const docs = new Set<string>();
  for (const record of records) {
    const notes = (record as { NOTES?: unknown }).NOTES;
    if (typeof notes === "string") for (const match of notes.matchAll(/Design: ([\w./-]+\.(?:md|json))/g)) if (match[1]) docs.add(match[1]);
  }
  return docs;
}

/** Real (not quoted-fixture) test titles in tests/*.test.ts that already begin with one of the acceptance IDs. */
function titleCollisions(root: string, ids: ReadonlySet<string>): string[] {
  const directory = join(root, "tests");
  if (!existsSync(directory)) return [];
  const collisions: string[] = [];
  for (const name of readdirSync(directory).filter((file) => file.endsWith(".test.ts")).sort()) {
    for (const testCase of extractTestCases(`tests/${name}`, readFileSync(join(directory, name), "utf8"))) {
      const id = testCase.title === undefined ? undefined : testIdOf(testCase.title);
      if (id !== undefined && ids.has(id)) collisions.push(`${id} is already used by the test "${testCase.title}" in tests/${name}; full-regression output would carry the ID twice.`);
    }
  }
  return collisions;
}

const inGrant = (path: string, grantPaths: readonly string[]) => grantPaths.some((entry) => path === entry || (entry.endsWith("/") && path.startsWith(entry)));

function riskOf(mission: Mission): "LOW" | "MEDIUM" | undefined {
  return mission.RISK.LEVEL === "LOW" || mission.RISK.LEVEL === "MEDIUM" ? mission.RISK.LEVEL : undefined;
}

/**
 * Compiles the current mission into a complete work-order input. Fails closed: REFUSED for a mission that is not the
 * current, valid, human-approved one; NEEDS_HUMAN_SCOPE_DECISION when a deliverable lies outside the approved scope;
 * NEEDS_HUMAN_INPUT when the spec is missing, a cited requirement is no longer in the architecture, or validation fails.
 */
export function compileWorkOrderDraft(root: string, missionId: string | undefined, options: CompileOptions = {}): CompiledWorkOrderDraft {
  const closure = options.closure;
  const outcome = (status: WorkOrderDraftStatus, missing: readonly string[], extra: Partial<CompiledWorkOrderDraft> = {}): CompiledWorkOrderDraft => ({ status, missionId: missionId ?? null, missing, input: null, criteria: [], slices: [], plan: null, ...extra });
  let mission: Mission | null;
  try {
    mission = new MissionStore(root, loadPolicyProject(root)).load().CURRENT_MISSION;
  } catch (error) {
    return outcome("REFUSED", [`The PRJ-BUNTY mission store cannot be trusted: ${(error as Error).message}`]);
  }
  if (!mission || mission.MISSION_ID !== missionId) return outcome("REFUSED", [`Mission ${missionId ?? "(none)"} is not the current mission (${mission?.MISSION_ID ?? "none"}).`]);
  if (!DRAFTABLE.includes(mission.STATUS)) return outcome("REFUSED", [`Mission ${mission.MISSION_ID} is ${mission.STATUS}; an executable work-order draft is generated only for a human-approved mission (${DRAFTABLE.join(" or ")}).`]);
  const invalid = validateMission(mission);
  if (invalid.length > 0) return outcome("REFUSED", invalid.map((issue) => `Mission contract: ${issue}`));
  if (mission.EXECUTION_PATH !== "SELF_DEV_ENGINE") return outcome("REFUSED", [`Mission ${mission.MISSION_ID} is not executable by the self-development engine.`]);

  let registries: ReturnType<typeof loadCanonicalRegistries>;
  try {
    registries = loadCanonicalRegistries(root);
  } catch (error) {
    return outcome("REFUSED", [(error as Error).message]);
  }
  const capability = registries.capabilities.find((item) => item.CAPABILITY_ID === mission.CAPABILITY_ID);
  const backlog = registries.backlog.find((item) => item.ID === mission.BACKLOG_ID);
  if (!capability) return outcome("NEEDS_HUMAN_INPUT", [`${mission.CAPABILITY_ID} is not in the capability registry.`]);
  if (!backlog || !backlog.CAPABILITY_REFS.includes(mission.CAPABILITY_ID)) return outcome("NEEDS_HUMAN_INPUT", [`Backlog item ${mission.BACKLOG_ID} does not exist or does not reference ${mission.CAPABILITY_ID}.`]);
  const specs = readSpecs(root);
  if (typeof specs === "string") return outcome("NEEDS_HUMAN_INPUT", [specs]);
  const spec = specs.find((item) => item.CAPABILITY_ID === mission.CAPABILITY_ID);
  if (!spec) return outcome("NEEDS_HUMAN_INPUT", [`No committed acceptance spec for ${mission.CAPABILITY_ID} in ${ACCEPTANCE_SPECS_PATH}; a human must author its acceptance criteria from the design docs. Criteria are never guessed.`]);

  const missing: string[] = [];
  if (spec.BACKLOG_ID !== mission.BACKLOG_ID) missing.push(`The acceptance spec is for backlog ${spec.BACKLOG_ID}, but the mission is for ${mission.BACKLOG_ID}.`);
  if (typeof spec.GOAL !== "string" || spec.GOAL.trim().length < 12 || spec.GOAL.length > WORK_ORDER_LIMITS.maxGoalLength) missing.push("The acceptance spec GOAL is missing or outside the work-order length limits.");
  const criteria: readonly AcceptanceCriterionSpec[] = Array.isArray(spec.CRITERIA) ? spec.CRITERIA : [];
  if (criteria.length === 0) missing.push(`The acceptance spec for ${spec.CAPABILITY_ID} lists no criteria.`);
  const numbers = criteria.map((item) => Number(ID_GRAMMAR.test(item.ID) ? item.ID.slice(3) : Number.NaN));
  if (numbers.some((number, position) => position > 0 && !(number > numbers[position - 1]!))) missing.push("Acceptance IDs must be listed in strictly ascending canonical order; slices keep that order.");
  const siblings = registries.capabilities.filter((item) => backlog.CAPABILITY_REFS.includes(item.CAPABILITY_ID));
  const allowedDocs = new Set([...designDocs([capability, ...siblings]), ...Object.values(CANONICAL_REGISTRY_PATHS)]);
  const texts = new Map<string, string>();
  const seen = new Set<string>();
  for (const item of criteria) {
    const id = item.ID;
    if (typeof id !== "string" || !ID_GRAMMAR.test(id)) {
      missing.push(`Acceptance ID ${JSON.stringify(id)} is not AC- followed by 2 or 3 digits.`);
      continue;
    }
    if (seen.has(id)) missing.push(`${id} is used more than once; acceptance IDs must be unique.`);
    seen.add(id);
    for (const [field, text] of [["CRITERION", item.CRITERION], ["TEST", item.TEST]] as const) {
      const identity = typeof text === "string" ? requirementIdentity(text) : undefined;
      if (!identity || identity.kind !== "ID" || identity.id !== id || acceptanceIdTokens(text).length !== 1) missing.push(`${id}: ${field} must begin with "${id} " and carry no other acceptance ID.`);
    }
    if (typeof item.TOPIC !== "string" || item.TOPIC.trim() === "") missing.push(`${id}: TOPIC is missing.`);
    const sources = Array.isArray(item.SOURCES) ? item.SOURCES : [];
    if (sources.length === 0) missing.push(`${id}: no architecture source is cited, so the criterion cannot be derived.`);
    for (const source of sources) {
      if (!allowedDocs.has(source.doc)) {
        missing.push(`${id}: ${source.doc} is not a design doc of ${mission.CAPABILITY_ID} or ${mission.BACKLOG_ID}, nor a canonical registry.`);
        continue;
      }
      if (!texts.has(source.doc)) texts.set(source.doc, existsSync(join(root, source.doc)) ? normalize(readFileSync(join(root, source.doc), "utf8")) : "");
      if (typeof source.quote !== "string" || source.quote.trim() === "" || !texts.get(source.doc)!.includes(normalize(source.quote))) missing.push(`${id}: architecture requirement missing: ${source.doc} does not contain "${source.quote}".`);
    }
  }

  const implementation = typeof spec.DELIVERABLES?.implementation === "string" ? normalizeRepoPath(spec.DELIVERABLES.implementation) : "";
  const test = typeof spec.DELIVERABLES?.test === "string" ? normalizeRepoPath(spec.DELIVERABLES.test) : "";
  const grantPaths = mission.SCOPE_GRANT?.PATHS ?? [];
  const featureScope = engineeringProjects().find((item) => item.id === mission.RUNTIME_PROJECT_ID)?.profile.featureScope;
  const scopeIssues: string[] = [];
  if (implementation === "" || !inGrant(implementation, grantPaths)) scopeIssues.push(`Implementation ${implementation || "(none)"} is outside the mission's approved scope (${grantPaths.join(", ") || "no scope grant"}).`);
  else if (!isAuthorizablePath(implementation, closure)) scopeIssues.push(`Implementation ${implementation} cannot be authorized by the P5-011 policy (protected, frozen, secret or a protected dependency).`);
  if (test === "" || !featureScope?.testFilePattern.test(test) || scopeViolation(test, closure) !== undefined) scopeIssues.push(`Test file ${test || "(none)"} is not an unprotected test path of ${mission.RUNTIME_PROJECT_ID}.`);
  const prohibited = Array.isArray(spec.PROHIBITED) ? spec.PROHIBITED.map(normalizeRepoPath) : [];
  if (scopeIssues.length > 0) return outcome("NEEDS_HUMAN_SCOPE_DECISION", [...scopeIssues, ...missing]);

  const risk = riskOf(mission);
  if (!risk) missing.push(`Mission risk ${mission.RISK.LEVEL} is above what a work order permits (LOW or MEDIUM).`);
  if (!Number.isInteger(spec.MAX_FILES) || spec.MAX_FILES < SCOPE_CRITERIA) missing.push("The acceptance spec MAX_FILES must cover both deliverables.");
  if (missing.length > 0) return outcome("NEEDS_HUMAN_INPUT", missing);

  const summary = criteria.map((item) => ({ id: item.ID, topic: item.TOPIC, sources: item.SOURCES.map((source) => source.doc) }));
  const modelCalls = Math.min(mission.MODEL_POLICY.maxModelCalls, MAX_INPUT_MODEL_CALLS);
  const featureLimits = engineeringProjects().find((item) => item.id === mission.RUNTIME_PROJECT_ID)?.profile.featureScope;
  const cut = planSlices(
    { missionId: mission.MISSION_ID, scopeHash: mission.SCOPE_HASH!, specSha256: createHash("sha256").update(JSON.stringify(spec)).digest("hex"), acceptanceIds: criteria.map((item) => item.ID), implementation, test },
    defaultSliceBounds({ maxFiles: Math.min(spec.MAX_FILES, featureLimits?.maxFiles ?? WORK_ORDER_LIMITS.maxFiles), maxChangedLines: featureLimits?.maxChangedLines ?? 0, modelCalls, maxModelCalls: MAX_INPUT_MODEL_CALLS }),
  );
  if (cut.kind === "NEEDS_HUMAN_DECOMPOSITION") return outcome("NEEDS_HUMAN_DECOMPOSITION", cut.reasons.map((reason) => `Safe deterministic slicing is impossible: ${reason}`), { criteria: summary });

  /** Builds and validates one governed work-order input exactly as `self-dev plan` will. */
  const build = (selected: readonly AcceptanceCriterionSpec[], action: "Create" | "Modify", slice?: WorkOrder["SLICE"]): { input: MissionWorkOrderInput } | { status: WorkOrderDraftStatus; missing: string[] } => {
    const problems: string[] = [];
    for (const path of [implementation, test]) {
      const exists = existsSync(join(root, path));
      if (action === "Create" && exists) problems.push(`${path} already exists, so its "Create" scope criterion cannot hold; a human must decide the scope (Modify) instead.`);
      if (action === "Modify" && !exists) problems.push(`${path} does not exist at HEAD, so its "Modify" scope criterion cannot hold; the earlier slice's accepted commit must be merged first.`);
    }
    problems.push(...titleCollisions(root, new Set(selected.map((item) => item.ID))));
    if (problems.length > 0) return { status: "NEEDS_HUMAN_INPUT", missing: problems };
    const input: MissionWorkOrderInput = {
      goal: spec.GOAL,
      project: mission.RUNTIME_PROJECT_ID,
      criteria: [...selected.map((item) => item.CRITERION), `${action} ${implementation}`, `${action} ${test}`],
      scope: [implementation, test],
      tests: selected.map((item) => item.TEST),
      prohibited,
      maxFiles: spec.MAX_FILES,
      maxRepairs: mission.MAX_RETRIES,
      maxModelCalls: modelCalls,
      risk: risk!,
      mission: mission.MISSION_ID,
      capabilityId: mission.CAPABILITY_ID,
      backlogId: mission.BACKLOG_ID,
      scopeHash: mission.SCOPE_HASH!,
      ...(slice ? { slice: { sliceId: slice.SLICE_ID, parentMission: slice.PARENT_MISSION_ID, index: slice.INDEX, count: slice.COUNT, dependsOn: slice.DEPENDS_ON, inheritedAcceptanceIds: [...slice.INHERITED_ACCEPTANCE_IDS] } } : {}),
    };
    const order = createWorkOrder(draftFromInput(input, mission.APPROVED_BY as BuntyId<"USR">, mission.CREATED_AT));
    let grant: ReturnType<typeof resolveScopeGrant>;
    try {
      grant = resolveScopeGrant(root, order, closure);
    } catch (error) {
      if (!(error instanceof ScopeAuthorizationError)) throw error;
      return { status: "NEEDS_HUMAN_SCOPE_DECISION", missing: error.reasons.map((reason) => `Scope authorization refused: ${reason}`) };
    }
    const validation = validateWorkOrder(order, closure, grant);
    if (!validation.valid) return { status: "NEEDS_HUMAN_INPUT", missing: validation.issues.map((issue) => `Work-order validation: ${issue}`) };
    return { input };
  };

  if (cut.kind === "SINGLE") {
    if (mission.SLICE_PLAN !== undefined) return outcome("NEEDS_HUMAN_DECOMPOSITION", [`${mission.MISSION_ID} was sliced, but its acceptance spec now fits one work order; a human must decide how to continue.`], { criteria: summary });
    const single = build(criteria, "Create");
    return "input" in single ? outcome("READY", [], { input: single.input, criteria: summary }) : outcome(single.status, single.missing);
  }

  const recorded = mission.SLICE_PLAN;
  if (recorded && (recorded.SPEC_SHA256 !== cut.plan.SPEC_SHA256 || JSON.stringify(recorded.SLICES.map((item) => item.SLICE_ID)) !== JSON.stringify(cut.plan.SLICES.map((item) => item.SLICE_ID)))) {
    return outcome("NEEDS_HUMAN_DECOMPOSITION", ["The acceptance spec changed after the mission was sliced; the recorded slice plan no longer matches it. A human must decide how to continue."], { criteria: summary, plan: recorded });
  }
  const plan = recorded ?? cut.plan;
  const progress = sliceProgress(plan, options.stateOf ?? workStateOf(root), options.isIntegrated ?? (() => false));
  const slices: SliceDraft[] = progress.map((item) => ({ sliceId: item.slice.SLICE_ID, label: item.label, index: item.slice.INDEX, acceptanceIds: item.slice.ACCEPTANCE_IDS, files: item.slice.FILES, dependsOn: item.slice.DEPENDS_ON, status: item.status, workId: item.slice.WORK_ID ?? null, input: null }));
  const readyAt = slices.findIndex((item) => item.status === "READY");
  if (readyAt < 0) return outcome("SLICED", [], { criteria: summary, slices, plan });
  const readySlice = plan.SLICES[readyAt]!;
  const built = build(criteria.filter((item) => readySlice.ACCEPTANCE_IDS.includes(item.ID)), readySlice.INDEX === 1 ? "Create" : "Modify", workOrderSliceFor(mission, plan, readySlice));
  if (!("input" in built)) return outcome(built.status, built.missing.map((issue) => `${slices[readyAt]!.label}: ${issue}`), { criteria: summary, slices, plan });
  slices[readyAt] = { ...slices[readyAt]!, input: built.input };
  return outcome("SLICED", [], { input: built.input, criteria: summary, slices, plan });
}

/** Whether accepted slice commits of the current mission are merged into HEAD of `repository`. Read-only. */
export async function sliceIntegration(root: string, repository: string = root): Promise<(commit: string) => boolean> {
  let mission: Mission | null = null;
  try {
    mission = new MissionStore(root, loadPolicyProject(root)).load().CURRENT_MISSION;
  } catch {
    return () => false;
  }
  const stateOf = workStateOf(root);
  const commits = (mission?.SLICE_PLAN?.SLICES ?? []).flatMap((slice) => (slice.WORK_ID ? stateOf(slice.WORK_ID)?.commit ?? [] : []));
  const integrated = await integratedCommits(repository, commits);
  return (commit) => integrated.has(commit);
}

/** Run-time slice gate: a slice runs only after every earlier slice is ACCEPTED and merged; a sliced mission runs only slices. */
export async function sliceRunIssues(root: string, repository: string, order: Pick<WorkOrder, "WORK_ID" | "MISSION_ID" | "SLICE">): Promise<string[]> {
  if (order.MISSION_ID === undefined) return order.SLICE ? ["A slice work order must name its parent mission."] : [];
  let mission: Mission | null;
  try {
    mission = new MissionStore(root, loadPolicyProject(root)).load().CURRENT_MISSION;
  } catch (error) {
    return order.SLICE ? [`The mission store cannot be trusted: ${(error as Error).message}`] : [];
  }
  if (!mission || mission.MISSION_ID !== order.MISSION_ID) return order.SLICE ? [`${order.MISSION_ID} is not the current mission.`] : [];
  if (mission.SLICE_PLAN === undefined && order.SLICE === undefined) return [];
  return sliceGateIssues(mission, order.SLICE, order.WORK_ID, workStateOf(root), await sliceIntegration(root, repository));
}

const sliceOfInput = (input: SelfDevInput): WorkOrder["SLICE"] =>
  input.slice && {
    SLICE_ID: input.slice.sliceId as BuntyId<"SLC">,
    PARENT_MISSION_ID: input.slice.parentMission as BuntyId<"MSN">,
    INDEX: input.slice.index,
    COUNT: input.slice.count,
    DEPENDS_ON: input.slice.dependsOn as BuntyId<"SLC"> | null,
    INHERITED_ACCEPTANCE_IDS: input.slice.inheritedAcceptanceIds,
  };

/** Plan-time check that a draft's mission provenance matches the human-approved mission it names, and that a slice may run now. */
export function draftProvenanceIssues(root: string, input: SelfDevInput, gate: Pick<CompileOptions, "stateOf" | "isIntegrated"> = {}): string[] {
  const provenance = { capabilityId: input.capabilityId, backlogId: input.backlogId, scopeHash: input.scopeHash };
  if (input.mission === undefined) return Object.values(provenance).some((value) => value !== undefined) || input.slice !== undefined ? ["capabilityId, backlogId, scopeHash and slice are valid only together with mission."] : [];
  let mission: Mission | null;
  try {
    mission = new MissionStore(root, loadPolicyProject(root)).load().CURRENT_MISSION;
  } catch (error) {
    return [`Mission provenance cannot be checked: ${(error as Error).message}`];
  }
  if (!mission || mission.MISSION_ID !== input.mission) return [`${input.mission} is not the current PRJ-BUNTY mission.`];
  const issues: string[] = [];
  if (provenance.capabilityId !== undefined && provenance.capabilityId !== mission.CAPABILITY_ID) issues.push(`capabilityId ${provenance.capabilityId} does not match the mission (${mission.CAPABILITY_ID}).`);
  if (provenance.backlogId !== undefined && provenance.backlogId !== mission.BACKLOG_ID) issues.push(`backlogId ${provenance.backlogId} does not match the mission (${mission.BACKLOG_ID}).`);
  if (provenance.scopeHash !== undefined && provenance.scopeHash !== mission.SCOPE_HASH) issues.push("scopeHash does not match the scope fixed at human mission approval.");
  const slice = sliceOfInput(input);
  if (mission.SLICE_PLAN !== undefined || slice !== undefined) {
    issues.push(...sliceGateIssues(mission, slice, undefined, gate.stateOf ?? workStateOf(root), gate.isIntegrated ?? (() => false)));
    const recorded = mission.SLICE_PLAN?.SLICES.find((item) => item.SLICE_ID === slice?.SLICE_ID);
    const ids = input.criteria.flatMap((text) => /^AC-\d{2,3}(?=\s)/.exec(text)?.[0] ?? []);
    if (recorded && JSON.stringify(ids) !== JSON.stringify(recorded.ACCEPTANCE_IDS)) issues.push(`${sliceLabel(recorded.INDEX)} must carry exactly ${recorded.ACCEPTANCE_IDS.join(", ")}.`);
    if (recorded && JSON.stringify([...input.scope]) !== JSON.stringify(recorded.FILES.map((file) => file.PATH))) issues.push(`${sliceLabel(recorded.INDEX)} scope must be exactly ${recorded.FILES.map((file) => file.PATH).join(", ")}; slicing never widens scope.`);
  }
  return issues;
}

export interface PreparedWorkOrderDraft {
  readonly compiled: CompiledWorkOrderDraft;
  /** Written only when READY. */
  readonly path: string | null;
  readonly nextAction: string;
}

export function sliceDraftPath(root: string, projectId: string, missionId: string, index: number): string {
  return join(dirname(draftPath(root, projectId, missionId)), `${missionId}.slice-${String(index).padStart(2, "0")}.work-order-input.json`);
}

const refusedDraft = (missionId: string | undefined, missing: readonly string[]): CompiledWorkOrderDraft => ({ status: "REFUSED", missionId: missionId ?? null, missing, input: null, criteria: [], slices: [], plan: null });

/**
 * First preparation of a sliced mission: record the slice plan and supersede linked work orders that the bounded-mission
 * limit refused before any model call. They stay historical failures with an incident; they are never retried or re-read as PASS.
 */
function recordSlicePlan(context: ControllerContext, store: MissionStore, mission: Mission, plan: SlicePlan): Mission | string {
  const superseded: SupersededWork[] = [];
  const incidents = [...mission.INCIDENT_IDS];
  for (const workId of mission.WORK_IDS) {
    const file = join(context.root, "artifacts", "self-dev", workId, "work-order.json");
    if (!existsSync(file)) return `${workId} is linked but has no work-order.json; a human must decide.`;
    const order = JSON.parse(readFileSync(file, "utf8")) as WorkOrder;
    const entries = readLedger(ledgerPath(context.root, workId));
    const verification = verifyLedger(entries);
    if (!verification.valid) return `Ledger for ${workId} failed verification at entry ${verification.brokenAt}: ${verification.reason}.`;
    const checked = supersessionFor(order, entries);
    if (typeof checked === "string") return `${checked} Slicing supersedes only work orders refused for exceeding the bounded-mission limit before any model call.`;
    const record = buildFailureRecord({
      projectId: mission.PROJECT_ID,
      sourceKey: `MISSION:${mission.MISSION_ID}:${workId}:HUMAN_REVIEW_REQUIRED`,
      code: "ACCEPTANCE_CONTRACT_REFUSED",
      summary: `${workId} stopped at HUMAN_REVIEW_REQUIRED (ACCEPTANCE_CONTRACT_INVALID: ${checked.REASON}) with 0 model calls. Lesson: a mission above the bounded-mission limit is sliced (DEC-033), never sent as one work order.`,
      evidence: [`artifacts/self-dev/${workId}/ledger.jsonl`],
      missionId: mission.MISSION_ID,
      workId,
      rootCauseStatus: "PROVEN",
      nextAction: `Superseded by the DEC-033 slice plan of ${mission.MISSION_ID} (${plan.SLICES.length} slices). Historical failure: never retried, never counted as ACCEPTED.`,
    });
    new IncidentRegistry(context.root, mission.PROJECT_ID, context.now).record(incidentEntry(record, record.SUMMARY));
    if (!incidents.includes(record.INCIDENT_ID)) incidents.push(record.INCIDENT_ID);
    superseded.push({ ...checked, INCIDENT_ID: record.INCIDENT_ID });
  }
  return { ...mission, INCIDENT_IDS: incidents, SLICE_PLAN: { ...plan, SUPERSEDED_WORK: superseded } };
}

/**
 * `bunty prepare`: compiles the draft and, only when READY (or SLICED with a READY slice), writes it and records the preparation
 * in the mission ledger. A sliced mission records its slice plan once; later slices are written only when their turn comes.
 */
export function prepareMissionWorkOrder(context: ControllerContext, missionId: string | undefined, closure?: ReadonlyMap<string, string>, gate: Pick<CompileOptions, "stateOf" | "isIntegrated"> = {}): PreparedWorkOrderDraft {
  const projectId = loadPolicyProject(context.root);
  if (context.projectId !== undefined && context.projectId !== projectId) {
    return { compiled: refusedDraft(missionId, [`Missions are handled for ${projectId} only; ${context.projectId} was refused.`]), path: null, nextAction: `None: wrong project. ${humanCommand("PROJECT_STATUS")} lists the projects.` };
  }
  const compiled = compileWorkOrderDraft(context.root, missionId, { ...(closure ? { closure } : {}), ...gate });
  if ((compiled.status !== "READY" && compiled.status !== "SLICED") || (compiled.status === "READY" && !compiled.input)) {
    const nextAction =
      compiled.status === "REFUSED"
        ? `Nothing was written. Approve the mission first (${humanCommand("APPROVE", { as: HUMAN_PLACEHOLDER, mission: missionId ?? "MSN-<ID>" })}) or inspect it with ${humanCommand("STATUS")}.`
        : compiled.status === "NEEDS_HUMAN_DECOMPOSITION"
          ? `Nothing was written; BUNTY does not guess a split. ${docsDecision("REGISTRY_UPDATE", "decompose the mission into smaller backlog items")}`
          : `Nothing was written; criteria are never guessed. ${docsDecision("ACCEPTANCE_SPEC", "supply what is listed under MISSING")}`;
    return { compiled, path: null, nextAction };
  }
  const store = new MissionStore(context.root, projectId, context.now);
  let state = store.load();
  let mission = state.CURRENT_MISSION!;
  let path: string;
  if (compiled.status === "SLICED") {
    if (mission.SLICE_PLAN === undefined) {
      const sliced = recordSlicePlan(context, store, mission, compiled.plan!);
      if (typeof sliced === "string") return { compiled: refusedDraft(missionId, [sliced]), path: null, nextAction: `Nothing was written; the mission cannot be sliced as recorded. ${docsDecision("ACCEPTANCE_SPEC", "fix the acceptance specification named in MISSING")} Or ${humanCommand("CANCEL", { as: HUMAN_PLACEHOLDER, mission: missionId ?? "MSN-<ID>", reason: "..." })}.` };
      const issues = validateMission(sliced);
      if (issues.length > 0) return { compiled: refusedDraft(missionId, issues.map((issue) => `Slice plan: ${issue}`)), path: null, nextAction: `Nothing was written; the slice plan failed the mission contract. ${docsDecision("ACCEPTANCE_SPEC", "fix the acceptance specification named in MISSING")}` };
      const progress = sliceProgress(sliced.SLICE_PLAN!, gate.stateOf ?? workStateOf(context.root), gate.isIntegrated ?? (() => false));
      const nextAction = nextSliceAction(sliced, progress, false);
      state = store.commit(
        "MISSION_SLICED",
        { ...state, CURRENT_MISSION: { ...sliced, NEXT_ACTION: nextAction }, PENDING_APPROVAL: { GATE: "WORK_ORDER_DRAFT", REF: sliced.MISSION_ID, ACTION: nextAction }, BLOCKERS: [] },
        {},
        { decision: "DEC-033", plan: sliced.SLICE_PLAN, superseded: sliced.SLICE_PLAN!.SUPERSEDED_WORK.map((item) => item.WORK_ID), modelCalls: 0 },
      );
      mission = state.CURRENT_MISSION!;
    }
    const ready = compiled.slices.find((slice) => slice.input !== null);
    if (!ready) {
      const progress = sliceProgress(mission.SLICE_PLAN!, gate.stateOf ?? workStateOf(context.root), gate.isIntegrated ?? (() => false));
      return { compiled, path: null, nextAction: nextSliceAction(mission, progress, parentVerified(mission)) };
    }
    path = sliceDraftPath(context.root, mission.PROJECT_ID, mission.MISSION_ID, ready.index);
  } else {
    path = draftPath(context.root, mission.PROJECT_ID, mission.MISSION_ID);
  }
  const text = `${JSON.stringify(compiled.input, null, 2)}\n`;
  mkdirSync(dirname(path), { recursive: true });
  writeFileAtomicSync(path, text);
  const nextAction = `Review the generated work-order input ${path}, then run: node scripts/self-dev.mjs plan --as ${mission.APPROVED_BY} --input "${path}"; then node scripts/bunty.mjs link --mission ${mission.MISSION_ID}`;
  const slice = compiled.slices.find((item) => item.input !== null);
  store.commit(
    "WORK_ORDER_DRAFT_PREPARED",
    { ...state, CURRENT_MISSION: { ...mission, NEXT_ACTION: nextAction }, PENDING_APPROVAL: { GATE: "WORK_ORDER_DRAFT", REF: path, ACTION: nextAction } },
    {},
    { draft: path, draftSha256: createHash("sha256").update(text).digest("hex"), status: compiled.status, criteria: slice ? slice.acceptanceIds : compiled.criteria.map((item) => item.id), ...(slice ? { slice: slice.sliceId, sliceIndex: slice.index } : {}), modelCalls: 0 },
  );
  return { compiled, path, nextAction };
}
