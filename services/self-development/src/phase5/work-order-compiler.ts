import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { BuntyId } from "../../../../packages/contracts/src/ids.js";
import { engineeringProjects } from "../../../engineering-executor/src/project-registry.js";
import { extractTestCases } from "../acceptance-evidence.js";
import { MAX_INPUT_MODEL_CALLS, draftFromInput, type SelfDevInput } from "../cli-input.js";
import { normalizeRepoPath, scopeViolation } from "../protected-boundary.js";
import { ScopeAuthorizationError, isAuthorizablePath, resolveScopeGrant } from "../scope-authorization.js";
import { acceptanceIdTokens, requirementIdentity, testIdOf } from "../test-identity.js";
import { WORK_ORDER_LIMITS, createWorkOrder, validateWorkOrder } from "../work-order.js";
import { CANONICAL_REGISTRY_PATHS, draftPath, loadCanonicalRegistries, type ControllerContext } from "./continue-controller.js";
import { validateMission, type Mission, type MissionStatus } from "./mission-contract.js";
import { MissionStore } from "./mission-store.js";

/**
 * Mission -> work-order input compiler (DEC-032). Deterministic and model-free: criteria and tests come only from the
 * committed, protected acceptance spec, every criterion cites verbatim sources in the capability's design docs or the
 * canonical registries, and the result is validated exactly as `self-dev plan` validates it. It never approves,
 * plans or runs a work order.
 */
export const ACCEPTANCE_SPECS_PATH = "docs/self-improvement/BUNTY_ACCEPTANCE_SPECS.json";

export type WorkOrderDraftStatus = "READY" | "NEEDS_HUMAN_INPUT" | "NEEDS_HUMAN_SCOPE_DECISION" | "REFUSED";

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

export interface CompiledWorkOrderDraft {
  readonly status: WorkOrderDraftStatus;
  readonly missionId: string | null;
  /** Exactly what is missing or refused; empty only when READY. */
  readonly missing: readonly string[];
  /** Present only when READY. */
  readonly input: MissionWorkOrderInput | null;
  readonly criteria: readonly { readonly id: string; readonly topic: string; readonly sources: readonly string[] }[];
}

/** Statuses after human approval in which another governed work order may be drafted. */
const DRAFTABLE: readonly MissionStatus[] = ["APPROVED", "RUNNING"];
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
export function compileWorkOrderDraft(root: string, missionId: string | undefined, options: { readonly closure?: ReadonlyMap<string, string> } = {}): CompiledWorkOrderDraft {
  const closure = options.closure;
  const outcome = (status: WorkOrderDraftStatus, missing: readonly string[], extra: Partial<CompiledWorkOrderDraft> = {}): CompiledWorkOrderDraft => ({ status, missionId: missionId ?? null, missing, input: null, criteria: [], ...extra });
  let mission: Mission | null;
  try {
    mission = new MissionStore(root, "PRJ-BUNTY").load().CURRENT_MISSION;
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
  if (criteria.length + SCOPE_CRITERIA > WORK_ORDER_LIMITS.maxCriteria) missing.push(`${criteria.length} criteria plus ${SCOPE_CRITERIA} scope criteria exceed the work-order limit of ${WORK_ORDER_LIMITS.maxCriteria}; split the mission into several work orders.`);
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

  for (const path of [implementation, test]) if (existsSync(join(root, path))) missing.push(`${path} already exists, so its "Create" scope criterion cannot hold; a human must decide the scope (Modify) instead.`);
  missing.push(...titleCollisions(root, seen));
  const risk = riskOf(mission);
  if (!risk) missing.push(`Mission risk ${mission.RISK.LEVEL} is above what a work order permits (LOW or MEDIUM).`);
  if (!Number.isInteger(spec.MAX_FILES) || spec.MAX_FILES < SCOPE_CRITERIA) missing.push("The acceptance spec MAX_FILES must cover both deliverables.");
  if (missing.length > 0) return outcome("NEEDS_HUMAN_INPUT", missing);

  const input: MissionWorkOrderInput = {
    goal: spec.GOAL,
    project: mission.RUNTIME_PROJECT_ID,
    criteria: [...criteria.map((item) => item.CRITERION), `Create ${implementation}`, `Create ${test}`],
    scope: [implementation, test],
    tests: criteria.map((item) => item.TEST),
    prohibited,
    maxFiles: spec.MAX_FILES,
    maxRepairs: mission.MAX_RETRIES,
    maxModelCalls: Math.min(mission.MODEL_POLICY.maxModelCalls, MAX_INPUT_MODEL_CALLS),
    risk: risk!,
    mission: mission.MISSION_ID,
    capabilityId: mission.CAPABILITY_ID,
    backlogId: mission.BACKLOG_ID,
    scopeHash: mission.SCOPE_HASH!,
  };
  const order = createWorkOrder(draftFromInput(input, mission.APPROVED_BY as BuntyId<"USR">, mission.CREATED_AT));
  let grant: ReturnType<typeof resolveScopeGrant>;
  try {
    grant = resolveScopeGrant(root, order, closure);
  } catch (error) {
    if (!(error instanceof ScopeAuthorizationError)) throw error;
    return outcome("NEEDS_HUMAN_SCOPE_DECISION", error.reasons.map((reason) => `Scope authorization refused: ${reason}`));
  }
  const validation = validateWorkOrder(order, closure, grant);
  if (!validation.valid) return outcome("NEEDS_HUMAN_INPUT", validation.issues.map((issue) => `Work-order validation: ${issue}`));
  return outcome("READY", [], { input, criteria: criteria.map((item) => ({ id: item.ID, topic: item.TOPIC, sources: item.SOURCES.map((source) => source.doc) })) });
}

/** Plan-time check that a draft's mission provenance matches the human-approved mission it names. */
export function draftProvenanceIssues(root: string, input: SelfDevInput): string[] {
  const provenance = { capabilityId: input.capabilityId, backlogId: input.backlogId, scopeHash: input.scopeHash };
  if (input.mission === undefined) return Object.values(provenance).some((value) => value !== undefined) ? ["capabilityId, backlogId and scopeHash are valid only together with mission."] : [];
  let mission: Mission | null;
  try {
    mission = new MissionStore(root, "PRJ-BUNTY").load().CURRENT_MISSION;
  } catch (error) {
    return [`Mission provenance cannot be checked: ${(error as Error).message}`];
  }
  if (!mission || mission.MISSION_ID !== input.mission) return [`${input.mission} is not the current PRJ-BUNTY mission.`];
  const issues: string[] = [];
  if (provenance.capabilityId !== undefined && provenance.capabilityId !== mission.CAPABILITY_ID) issues.push(`capabilityId ${provenance.capabilityId} does not match the mission (${mission.CAPABILITY_ID}).`);
  if (provenance.backlogId !== undefined && provenance.backlogId !== mission.BACKLOG_ID) issues.push(`backlogId ${provenance.backlogId} does not match the mission (${mission.BACKLOG_ID}).`);
  if (provenance.scopeHash !== undefined && provenance.scopeHash !== mission.SCOPE_HASH) issues.push("scopeHash does not match the scope fixed at human mission approval.");
  return issues;
}

export interface PreparedWorkOrderDraft {
  readonly compiled: CompiledWorkOrderDraft;
  /** Written only when READY. */
  readonly path: string | null;
  readonly nextAction: string;
}

/** `bunty prepare`: compiles the draft and, only when READY, writes it and records the preparation in the mission ledger. */
export function prepareMissionWorkOrder(context: ControllerContext, missionId: string | undefined, closure?: ReadonlyMap<string, string>): PreparedWorkOrderDraft {
  if (context.projectId !== undefined && context.projectId !== "PRJ-BUNTY") {
    return { compiled: { status: "REFUSED", missionId: missionId ?? null, missing: [`Missions are handled for PRJ-BUNTY only; ${context.projectId} was refused.`], input: null, criteria: [] }, path: null, nextAction: "None: wrong project." };
  }
  const compiled = compileWorkOrderDraft(context.root, missionId, closure ? { closure } : {});
  if (compiled.status !== "READY" || !compiled.input) {
    const nextAction = compiled.status === "REFUSED" ? "Nothing was written. Approve the mission first (node scripts/bunty.mjs approve) or fix the mission state." : "Nothing was written. A human must supply what is listed under MISSING; criteria are never guessed.";
    return { compiled, path: null, nextAction };
  }
  const store = new MissionStore(context.root, "PRJ-BUNTY", context.now);
  const state = store.load();
  const mission = state.CURRENT_MISSION!;
  const path = draftPath(context.root, mission.PROJECT_ID, mission.MISSION_ID);
  const text = `${JSON.stringify(compiled.input, null, 2)}\n`;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  const nextAction = `Review the generated work-order input ${path}, then run: node scripts/self-dev.mjs plan --as ${mission.APPROVED_BY} --input "${path}"; then node scripts/bunty.mjs link --mission ${mission.MISSION_ID}`;
  store.commit(
    "WORK_ORDER_DRAFT_PREPARED",
    { ...state, CURRENT_MISSION: { ...mission, NEXT_ACTION: nextAction }, PENDING_APPROVAL: { GATE: "WORK_ORDER_DRAFT", REF: path, ACTION: nextAction } },
    {},
    { draft: path, draftSha256: createHash("sha256").update(text).digest("hex"), status: compiled.status, criteria: compiled.criteria.map((item) => item.id), modelCalls: 0 },
  );
  return { compiled, path, nextAction };
}
