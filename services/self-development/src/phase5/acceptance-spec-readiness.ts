import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { maxBehaviourCriteria } from "../../../engineering-executor/src/acceptance.js";
import { engineeringProjects } from "../../../engineering-executor/src/project-registry.js";
import { extractTestCases } from "../acceptance-evidence.js";
import { MAX_INPUT_MODEL_CALLS } from "../cli-input.js";
import { normalizeRepoPath, scopeViolation } from "../protected-boundary.js";
import { isAuthorizablePath } from "../scope-authorization.js";
import { acceptanceIdTokens, requirementIdentity, testIdOf } from "../test-identity.js";
import { WORK_ORDER_LIMITS } from "../work-order.js";
import { defaultSliceBounds, planSlices } from "./mission-slicer.js";
import type { Mission } from "./mission-contract.js";

export const ACCEPTANCE_SPECS_PATH = "docs/self-improvement/BUNTY_ACCEPTANCE_SPECS.json";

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

interface CapabilityLike {
  readonly CAPABILITY_ID: string;
  readonly BACKLOG_REFS: readonly string[];
  readonly NOTES?: string;
}

interface BacklogLike {
  readonly ID: string;
  readonly CAPABILITY_REFS: readonly string[];
}

interface RegistryLike {
  readonly capabilities: readonly CapabilityLike[];
  readonly backlog: readonly BacklogLike[];
}

export interface AcceptanceReadiness {
  readonly ready: boolean;
  readonly missing: readonly string[];
  readonly spec: AcceptanceSpec | null;
  readonly criteria: readonly AcceptanceCriterionSpec[];
  readonly summary: readonly { readonly id: string; readonly topic: string; readonly sources: readonly string[] }[];
  readonly implementation: string;
  readonly test: string;
  readonly prohibited: readonly string[];
  readonly specSha256: string | null;
}

export interface AcceptanceReadinessOptions {
  readonly closure?: ReadonlyMap<string, string>;
  readonly canonicalRegistryPaths: readonly string[];
  readonly checkScope?: boolean;
  readonly checkDraftConflicts?: boolean;
}

export type AcceptanceSpecDraftProposal =
  | { readonly kind: "DRAFT"; readonly spec: AcceptanceSpec; readonly readiness: AcceptanceReadiness; readonly sources: readonly string[]; readonly modelCalls: 0 }
  | { readonly kind: "HUMAN_DOCS_DECISION"; readonly missing: readonly string[]; readonly modelCalls: 0 };

const ID_GRAMMAR = /^AC-\d{2,3}$/;
const SCOPE_CRITERIA = 2;
const normalize = (text: string) => text.replace(/\r\n/g, "\n").replace(/\s+/g, " ").trim();
const inGrant = (path: string, grantPaths: readonly string[]) => grantPaths.some((entry) => path === entry || (entry.endsWith("/") && path.startsWith(entry)));
const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "capability";
const wordsOf = (text: string) => [...new Set(text.toLowerCase().match(/[a-z][a-z0-9-]{3,}/g) ?? [])].filter((word) => !["capability", "mission", "fixture", "design", "notes", "partial", "implemented"].includes(word));

function readSpecs(root: string): readonly AcceptanceSpec[] | string {
  const path = join(root, ACCEPTANCE_SPECS_PATH);
  if (!existsSync(path)) return `${ACCEPTANCE_SPECS_PATH} does not exist.`;
  try {
    const text = readFileSync(path, "utf8").replace(/^\uFEFF/, "");
    const specs = (JSON.parse(text) as { specs?: unknown }).specs;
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
export function titleCollisions(root: string, ids: ReadonlySet<string>, files?: readonly string[]): string[] {
  const directory = join(root, "tests");
  if (!existsSync(directory)) return [];
  const collisions: string[] = [];
  const names = files?.map(normalizeRepoPath).filter((file) => file.startsWith("tests/") && file.endsWith(".test.ts")).map((file) => file.slice("tests/".length)) ?? readdirSync(directory).filter((file) => file.endsWith(".test.ts")).sort();
  for (const name of names) {
    const path = join(directory, name);
    if (!existsSync(path)) continue;
    for (const testCase of extractTestCases(`tests/${name}`, readFileSync(path, "utf8"))) {
      const id = testCase.title === undefined ? undefined : testIdOf(testCase.title);
      if (id !== undefined && ids.has(id)) collisions.push(`${id} is already used by the test "${testCase.title}" in tests/${name}; full-regression output would carry the ID twice.`);
    }
  }
  return collisions;
}

function riskOf(mission: Mission): "LOW" | "MEDIUM" | undefined {
  return mission.RISK.LEVEL === "LOW" || mission.RISK.LEVEL === "MEDIUM" ? mission.RISK.LEVEL : undefined;
}

function readinessForSpec(root: string, mission: Mission, registries: RegistryLike, options: AcceptanceReadinessOptions, spec: AcceptanceSpec, baseMissing: readonly string[] = []): AcceptanceReadiness {
  const missing: string[] = [...baseMissing];
  const capability = registries.capabilities.find((item) => item.CAPABILITY_ID === mission.CAPABILITY_ID);
  const backlog = registries.backlog.find((item) => item.ID === mission.BACKLOG_ID);

  if (spec.BACKLOG_ID !== mission.BACKLOG_ID) missing.push(`The acceptance spec is for backlog ${spec.BACKLOG_ID}, but the mission is for ${mission.BACKLOG_ID}.`);
  if (typeof spec.GOAL !== "string" || spec.GOAL.trim().length < 12 || spec.GOAL.length > WORK_ORDER_LIMITS.maxGoalLength) missing.push("The acceptance spec GOAL is missing or outside the work-order length limits.");
  const criteria: readonly AcceptanceCriterionSpec[] = Array.isArray(spec.CRITERIA) ? spec.CRITERIA : [];
  if (criteria.length === 0) missing.push(`The acceptance spec for ${spec.CAPABILITY_ID} lists no criteria.`);
  const numbers = criteria.map((item) => Number(ID_GRAMMAR.test(item.ID) ? item.ID.slice(3) : Number.NaN));
  if (numbers.some((number, position) => position > 0 && !(number > numbers[position - 1]!))) missing.push("Acceptance IDs must be listed in strictly ascending canonical order; slices keep that order.");

  if (capability && backlog) {
    const siblings = registries.capabilities.filter((item) => backlog.CAPABILITY_REFS.includes(item.CAPABILITY_ID));
    const allowedDocs = new Set([...designDocs([capability, ...siblings]), ...options.canonicalRegistryPaths]);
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
  }

  const implementation = typeof spec.DELIVERABLES?.implementation === "string" ? normalizeRepoPath(spec.DELIVERABLES.implementation) : "";
  const test = typeof spec.DELIVERABLES?.test === "string" ? normalizeRepoPath(spec.DELIVERABLES.test) : "";
  const prohibited = Array.isArray(spec.PROHIBITED) ? spec.PROHIBITED.map(normalizeRepoPath) : [];
  if (options.checkScope !== false) {
    const grantPaths = mission.SCOPE_GRANT?.PATHS ?? mission.EXPECTED_SCOPE;
    const featureScope = engineeringProjects().find((item) => item.id === mission.RUNTIME_PROJECT_ID)?.profile.featureScope;
    if (implementation === "" || !inGrant(implementation, grantPaths)) missing.push(`Implementation ${implementation || "(none)"} is outside the mission's approved scope (${grantPaths.join(", ") || "no scope grant"}).`);
    else if (scopeViolation(implementation, options.closure) !== undefined && !isAuthorizablePath(implementation, options.closure)) missing.push(`Implementation ${implementation} cannot be authorized by the P5-011 policy (protected, frozen, secret or a protected dependency).`);
    if (test === "" || !featureScope?.testFilePattern.test(test) || scopeViolation(test, options.closure) !== undefined) missing.push(`Test file ${test || "(none)"} is not an unprotected test path of ${mission.RUNTIME_PROJECT_ID}.`);
  }

  const risk = riskOf(mission);
  if (!risk) missing.push(`Mission risk ${mission.RISK.LEVEL} is above what a work order permits (LOW or MEDIUM).`);
  if (!Number.isInteger(spec.MAX_FILES) || spec.MAX_FILES < SCOPE_CRITERIA) missing.push("The acceptance spec MAX_FILES must cover both deliverables.");
  if (options.checkDraftConflicts !== false) {
    for (const path of [implementation, test]) if (path && existsSync(join(root, path))) missing.push(`${path} already exists, so its "Create" scope criterion cannot hold; a human must decide the scope (Modify) instead.`);
    missing.push(...titleCollisions(root, new Set(criteria.map((item) => item.ID)), [test]));
  }

  if (missing.length === 0 && options.checkDraftConflicts !== false) {
    const modelCalls = Math.min(mission.MODEL_POLICY.maxModelCalls, MAX_INPUT_MODEL_CALLS);
    const featureLimits = engineeringProjects().find((item) => item.id === mission.RUNTIME_PROJECT_ID)?.profile.featureScope;
    const cut = planSlices(
      { missionId: mission.MISSION_ID, scopeHash: mission.SCOPE_HASH ?? createHash("sha256").update(JSON.stringify(mission.EXPECTED_SCOPE)).digest("hex"), specSha256: createHash("sha256").update(JSON.stringify(spec)).digest("hex"), acceptanceIds: criteria.map((item) => item.ID), implementation, test },
      defaultSliceBounds({ maxFiles: Math.min(spec.MAX_FILES, featureLimits?.maxFiles ?? WORK_ORDER_LIMITS.maxFiles), maxChangedLines: featureLimits?.maxChangedLines ?? 0, modelCalls, maxModelCalls: MAX_INPUT_MODEL_CALLS }),
    );
    if (cut.kind === "NEEDS_HUMAN_DECOMPOSITION") missing.push(...cut.reasons.map((reason) => `Safe deterministic slicing is impossible: ${reason}`));
  }

  const summary = criteria.map((item) => ({ id: item.ID, topic: item.TOPIC, sources: item.SOURCES.map((source) => source.doc) }));
  return { ready: missing.length === 0, missing, spec, criteria, summary, implementation, test, prohibited, specSha256: createHash("sha256").update(JSON.stringify(spec)).digest("hex") };
}

export function acceptanceReadinessForSpec(root: string, mission: Mission, registries: RegistryLike, options: AcceptanceReadinessOptions, spec: AcceptanceSpec, baseMissing: readonly string[] = []): AcceptanceReadiness {
  return readinessForSpec(root, mission, registries, options, spec, baseMissing);
}

export function acceptanceReadiness(root: string, mission: Mission, registries: RegistryLike, options: AcceptanceReadinessOptions): AcceptanceReadiness {
  const missing: string[] = [];
  const capability = registries.capabilities.find((item) => item.CAPABILITY_ID === mission.CAPABILITY_ID);
  const backlog = registries.backlog.find((item) => item.ID === mission.BACKLOG_ID);
  if (!capability) missing.push(`${mission.CAPABILITY_ID} is not in the capability registry.`);
  if (!backlog || !backlog.CAPABILITY_REFS.includes(mission.CAPABILITY_ID)) missing.push(`Backlog item ${mission.BACKLOG_ID} does not exist or does not reference ${mission.CAPABILITY_ID}.`);

  const specs = readSpecs(root);
  if (typeof specs === "string") return { ready: false, missing: [...missing, specs], spec: null, criteria: [], summary: [], implementation: "", test: "", prohibited: [], specSha256: null };
  const spec = specs.find((item) => item.CAPABILITY_ID === mission.CAPABILITY_ID);
  if (!spec) {
    return {
      ready: false,
      missing: [...missing, `No committed acceptance spec for ${mission.CAPABILITY_ID} in ${ACCEPTANCE_SPECS_PATH}; a human must author its acceptance criteria from the design docs. Criteria are never guessed.`],
      spec: null,
      criteria: [],
      summary: [],
      implementation: "",
      test: "",
      prohibited: [],
      specSha256: null,
    };
  }

  return readinessForSpec(root, mission, registries, options, spec, missing);
}

function quoteCandidates(root: string, docs: readonly string[], keywords: readonly string[]): { readonly doc: string; readonly quote: string; readonly score: number }[] {
  const candidates: { doc: string; quote: string; score: number }[] = [];
  for (const doc of docs) {
    const path = join(root, doc);
    if (!existsSync(path)) continue;
    const text = readFileSync(path, "utf8").replace(/\r\n/g, "\n");
    const segments = text
      .split(/\n+/)
      .flatMap((line) => normalize(line.replace(/^[-*]\s*/, "").replace(/^\*\*([^*]+)\.\*\*\s*/, "$1. ")).split(/(?<=[.!?])\s+/))
      .map((item) => item.trim())
      .filter((item) => item.length >= 40 && item.length <= 260 && !item.startsWith("|"));
    for (const quote of segments) {
      const lower = quote.toLowerCase();
      const score = keywords.filter((word) => lower.includes(word)).length;
      if (score > 0) candidates.push({ doc, quote, score });
    }
  }
  const seen = new Set<string>();
  return candidates
    .sort((a, b) => b.score - a.score || a.quote.length - b.quote.length || a.doc.localeCompare(b.doc))
    .filter((item) => {
      const key = normalize(item.quote).toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

function topicOf(quote: string): string {
  const words = quote.replace(/`/g, "").match(/[A-Za-z][A-Za-z0-9-]*/g)?.filter((word) => word.length > 3).slice(0, 5) ?? [];
  return words.length > 0 ? words.join(" ") : "canonical requirement";
}

export function proposeAcceptanceSpecDraft(root: string, mission: Mission, registries: RegistryLike, options: AcceptanceReadinessOptions): AcceptanceSpecDraftProposal {
  const capability = registries.capabilities.find((item) => item.CAPABILITY_ID === mission.CAPABILITY_ID);
  const backlog = registries.backlog.find((item) => item.ID === mission.BACKLOG_ID);
  if (!capability || !backlog || !backlog.CAPABILITY_REFS.includes(mission.CAPABILITY_ID)) {
    return { kind: "HUMAN_DOCS_DECISION", missing: [`${mission.CAPABILITY_ID}/${mission.BACKLOG_ID} is not linked in the canonical registries.`], modelCalls: 0 };
  }
  const ownDocs = [...designDocs([capability])].sort();
  const siblings = registries.capabilities.filter((item) => item.CAPABILITY_ID !== mission.CAPABILITY_ID && backlog.CAPABILITY_REFS.includes(item.CAPABILITY_ID));
  const siblingDocs = [...designDocs(siblings)].filter((doc) => !ownDocs.includes(doc)).sort();
  const docs = [...ownDocs, ...siblingDocs];
  if (docs.length === 0) {
    return { kind: "HUMAN_DOCS_DECISION", missing: [`No Design: <path>.md source is recorded for ${mission.CAPABILITY_ID} or sibling capabilities in ${mission.BACKLOG_ID}; add canonical design text before drafting acceptance criteria.`], modelCalls: 0 };
  }
  const capName = (capability as { NAME?: unknown }).NAME;
  const backlogTitle = (backlog as { TITLE?: unknown }).TITLE;
  const keywords = wordsOf([mission.CAPABILITY_ID, typeof capName === "string" ? capName : "", mission.BACKLOG_ID, typeof backlogTitle === "string" ? backlogTitle : "", (capability as { NOTES?: string }).NOTES ?? ""].join(" "));
  const ownCandidates = quoteCandidates(root, ownDocs, keywords);
  const candidates = [...ownCandidates, ...quoteCandidates(root, siblingDocs, keywords)].slice(0, maxBehaviourCriteria);
  if (candidates.length === 0) {
    return { kind: "HUMAN_DOCS_DECISION", missing: [`Canonical docs ${docs.join(", ")} contain no extractable source quote for ${mission.CAPABILITY_ID}; add explicit, verbatim requirements for the capability before drafting acceptance criteria.`], modelCalls: 0 };
  }
  const name = typeof capName === "string" && capName.trim() ? capName.trim() : mission.CAPABILITY_ID;
  const fileSlug = slug(name);
  const implementationRoot = mission.EXPECTED_SCOPE.find((item) => item.endsWith("/")) ?? mission.EXPECTED_SCOPE[0] ?? "services/self-development/src/phase5/capabilities/";
  const implementation = `${implementationRoot.replace(/\/?$/, "/")}${fileSlug}.ts`;
  const spec: AcceptanceSpec = {
    CAPABILITY_ID: mission.CAPABILITY_ID,
    BACKLOG_ID: mission.BACKLOG_ID,
    GOAL: `Implement ${name} (${mission.CAPABILITY_ID}) for ${mission.BACKLOG_ID} using only the source-backed acceptance contract approved by a human.`,
    DELIVERABLES: { implementation, test: `tests/p5-${fileSlug}.test.ts` },
    MAX_FILES: 2,
    PROHIBITED: ["docs/", "services/self-development/src/phase5/continue-controller.ts", "services/self-development/src/phase5/mission-contract.ts", "services/self-development/src/scope-authorization.ts", "services/engineering-executor/"],
    CRITERIA: candidates.map((source, index) => {
      const id = `AC-${String(index + 1).padStart(2, "0")}`;
      const topic = topicOf(source.quote);
      return {
        ID: id,
        TOPIC: topic,
        CRITERION: `${id} ${source.quote}`,
        TEST: `${id} proves ${topic.toLowerCase()} from the canonical design source`,
        SOURCES: [{ doc: source.doc, quote: source.quote }],
      };
    }),
  };
  const readiness = readinessForSpec(root, mission, registries, options, spec);
  if (!readiness.ready) return { kind: "HUMAN_DOCS_DECISION", missing: readiness.missing, modelCalls: 0 };
  return { kind: "DRAFT", spec, readiness, sources: [...new Set(candidates.map((item) => item.doc))], modelCalls: 0 };
}
