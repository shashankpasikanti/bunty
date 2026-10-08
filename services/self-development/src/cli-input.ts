import { createHash } from "node:crypto";
import type { BuntyId } from "../../../packages/contracts/src/ids.js";
import type { WorkOrderDraft, WorkOrderRisk } from "./work-order.js";

/** Structured self-development input. Values are used exactly as received; nothing is trimmed, unescaped or repaired. */
export interface SelfDevInput {
  readonly goal: string;
  readonly project?: string;
  readonly criteria: readonly string[];
  readonly scope: readonly string[];
  readonly tests: readonly string[];
  readonly prohibited?: readonly string[];
  readonly maxFiles?: number;
  readonly maxRepairs?: number;
  /** Lowers MODEL_BUDGET.maxModelCalls; never above the work-order default. */
  readonly maxModelCalls?: number;
  readonly risk?: WorkOrderRisk;
  /** Human-approved mission whose scope grant the work order relies on; checked against the mission store, never trusted. */
  readonly mission?: string;
  /** Mission provenance written by `bunty prepare`; only valid with `mission` and re-checked at plan against the mission store. */
  readonly capabilityId?: string;
  readonly backlogId?: string;
  readonly scopeHash?: string;
  /** DEC-033 slice provenance written by `bunty prepare`; only valid with `mission` and re-checked against the mission's slice plan. */
  readonly slice?: SelfDevSliceInput;
}

export interface SelfDevSliceInput {
  readonly sliceId: string;
  readonly parentMission: string;
  readonly index: number;
  readonly count: number;
  readonly dependsOn: string | null;
  readonly inheritedAcceptanceIds: readonly string[];
}

/** Equal to the createWorkOrder default, so input can only tighten the model-call budget. */
export const MAX_INPUT_MODEL_CALLS = 6;

export class SelfDevInputError extends Error {
  constructor(readonly code: "INPUT_INVALID" | "SHELL_ARGUMENT_MUTATION", message: string) {
    super(`${code}: ${message}`);
    this.name = "SelfDevInputError";
  }
}

const INPUT_KEYS = new Set(["goal", "project", "criteria", "scope", "tests", "prohibited", "maxFiles", "maxRepairs", "maxModelCalls", "risk", "mission", "capabilityId", "backlogId", "scopeHash", "slice"]);
const SLICE_KEYS = ["sliceId", "parentMission", "index", "count", "dependsOn", "inheritedAcceptanceIds"];

function sliceInput(value: unknown, mission: unknown): SelfDevSliceInput | undefined {
  if (value === undefined) return undefined;
  if (mission === undefined) throw new SelfDevInputError("INPUT_INVALID", "slice is valid only together with mission.");
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new SelfDevInputError("INPUT_INVALID", "slice must be an object.");
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length !== SLICE_KEYS.length || keys.some((key) => !SLICE_KEYS.includes(key))) throw new SelfDevInputError("INPUT_INVALID", `slice must have exactly: ${SLICE_KEYS.join(", ")}.`);
  const sliceId = /^SLC-[A-Z0-9]{10,}$/;
  if (typeof record.sliceId !== "string" || !sliceId.test(record.sliceId)) throw new SelfDevInputError("INPUT_INVALID", "slice.sliceId must be a SLC-<ID> string.");
  if (record.parentMission !== mission) throw new SelfDevInputError("INPUT_INVALID", "slice.parentMission must equal mission.");
  if (!Number.isInteger(record.index) || !Number.isInteger(record.count)) throw new SelfDevInputError("INPUT_INVALID", "slice.index and slice.count must be integers.");
  if (record.dependsOn !== null && (typeof record.dependsOn !== "string" || !sliceId.test(record.dependsOn))) throw new SelfDevInputError("INPUT_INVALID", "slice.dependsOn must be null or a SLC-<ID> string.");
  const inherited = stringList(record.inheritedAcceptanceIds, "slice.inheritedAcceptanceIds", true) ?? [];
  if (inherited.some((id) => !/^AC-\d{2,3}$/.test(id))) throw new SelfDevInputError("INPUT_INVALID", "slice.inheritedAcceptanceIds must be AC-NN IDs.");
  return { sliceId: record.sliceId, parentMission: record.parentMission as string, index: record.index as number, count: record.count as number, dependsOn: record.dependsOn as string | null, inheritedAcceptanceIds: inherited };
}
const PROVENANCE_FORMATS = { capabilityId: /^CAP-[A-Z]+(-[A-Z]+)*-\d{3}$/, backlogId: /^[A-Z][A-Z0-9]*-[A-Z0-9]+(-[A-Z0-9]+)*$/, scopeHash: /^[a-f0-9]{64}$/ } as const;

function modelCallLimit(value: number | undefined): number | undefined {
  if (value !== undefined && (!Number.isInteger(value) || value < 1 || value > MAX_INPUT_MODEL_CALLS)) {
    throw new SelfDevInputError("INPUT_INVALID", `maxModelCalls must be an integer from 1 to ${MAX_INPUT_MODEL_CALLS}.`);
  }
  return value;
}

function stringList(value: unknown, key: string, required: boolean): string[] | undefined {
  if (value === undefined && !required) return undefined;
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) throw new SelfDevInputError("INPUT_INVALID", `${key} must be an array of strings.`);
  return [...value];
}

function optionalInteger(value: unknown, key: string): number | undefined {
  if (value === undefined) return undefined;
  if (!Number.isInteger(value)) throw new SelfDevInputError("INPUT_INVALID", `${key} must be an integer.`);
  return value as number;
}

/** Parses a JSON input file. A leading UTF-8 byte-order mark is an encoding artefact, not content, and is the only thing removed. */
export function parseSelfDevInput(json: string): SelfDevInput {
  let raw: unknown;
  try {
    raw = JSON.parse(json.startsWith("\uFEFF") ? json.slice(1) : json);
  } catch (error) {
    throw new SelfDevInputError("INPUT_INVALID", `input is not valid JSON (${(error as Error).message}).`);
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new SelfDevInputError("INPUT_INVALID", "input must be a JSON object.");
  const record = raw as Record<string, unknown>;
  const unknown = Object.keys(record).filter((key) => !INPUT_KEYS.has(key));
  if (unknown.length) throw new SelfDevInputError("INPUT_INVALID", `unknown field(s): ${unknown.join(", ")}.`);
  if (typeof record.goal !== "string") throw new SelfDevInputError("INPUT_INVALID", "goal must be a string.");
  if (record.project !== undefined && typeof record.project !== "string") throw new SelfDevInputError("INPUT_INVALID", "project must be a string.");
  if (record.risk !== undefined && record.risk !== "LOW" && record.risk !== "MEDIUM" && record.risk !== "HIGH") throw new SelfDevInputError("INPUT_INVALID", "risk must be LOW, MEDIUM or HIGH.");
  if (record.mission !== undefined && (typeof record.mission !== "string" || !/^MSN-[A-Z0-9]{10,}$/.test(record.mission))) throw new SelfDevInputError("INPUT_INVALID", "mission must be a MSN-<ID> string.");
  for (const [key, format] of Object.entries(PROVENANCE_FORMATS)) {
    const value = record[key];
    if (value !== undefined && (typeof value !== "string" || !format.test(value))) throw new SelfDevInputError("INPUT_INVALID", `${key} is malformed.`);
  }
  const provenance = Object.fromEntries(Object.keys(PROVENANCE_FORMATS).filter((key) => record[key] !== undefined).map((key) => [key, record[key] as string]));
  const prohibited = stringList(record.prohibited, "prohibited", false);
  const maxFiles = optionalInteger(record.maxFiles, "maxFiles");
  const maxRepairs = optionalInteger(record.maxRepairs, "maxRepairs");
  const maxModelCalls = modelCallLimit(optionalInteger(record.maxModelCalls, "maxModelCalls"));
  const slice = sliceInput(record.slice, record.mission);
  return {
    goal: record.goal,
    ...(record.project !== undefined ? { project: record.project as string } : {}),
    criteria: stringList(record.criteria, "criteria", true) ?? [],
    scope: stringList(record.scope, "scope", true) ?? [],
    tests: stringList(record.tests, "tests", true) ?? [],
    ...(prohibited ? { prohibited } : {}),
    ...(maxFiles !== undefined ? { maxFiles } : {}),
    ...(maxRepairs !== undefined ? { maxRepairs } : {}),
    ...(maxModelCalls !== undefined ? { maxModelCalls } : {}),
    ...(record.risk !== undefined ? { risk: record.risk as WorkOrderRisk } : {}),
    ...(record.mission !== undefined ? { mission: record.mission as string } : {}),
    ...provenance,
    ...(slice ? { slice } : {}),
  };
}

/**
 * cmd.exe escapes metacharacters with a caret. When arguments pass through more than one cmd.exe parse (for example
 * `npm run script -- args` with an `&&`-chained script), the carets survive into the program's argv.
 * A caret before whitespace, a quote, a cmd metacharacter, or at either end of a value is that signature.
 */
const CARET_ESCAPE = /\^(?=[\s"'()&|<>%!^])|^\^|\^$/;

/** Returns one issue per argument that carries a shell-escape signature. Values are never modified. */
export function detectShellMutation(values: Readonly<Record<string, string | undefined>>): string[] {
  const issues: string[] = [];
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && CARET_ESCAPE.test(value)) issues.push(`--${key} contains a cmd.exe caret-escape sequence: ${JSON.stringify(value.slice(0, 80))}`);
  }
  return issues;
}

/** Throws SHELL_ARGUMENT_MUTATION instead of accepting or repairing a mutated argument. */
export function assertNoShellMutation(values: Readonly<Record<string, string | undefined>>): void {
  const issues = detectShellMutation(values);
  if (issues.length) {
    throw new SelfDevInputError("SHELL_ARGUMENT_MUTATION", `${issues.join("; ")}. The shell altered the input in transit; nothing was accepted. Pass the work order as a JSON file with --input, or invoke node scripts/self-dev.mjs directly.`);
  }
}

const canonical = (value: unknown): unknown =>
  Array.isArray(value) ? value.map(canonical) : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical((value as Record<string, unknown>)[key])])) : value;

/** SHA-256 of the input with sorted keys, so input before and after transport can be compared exactly. */
export function canonicalInputHash(input: SelfDevInput): string {
  return createHash("sha256").update(JSON.stringify(canonical(input))).digest("hex");
}

export function draftFromInput(input: SelfDevInput, requester: BuntyId<"USR">, createdAt?: string): WorkOrderDraft {
  return {
    goal: input.goal,
    requester,
    projectId: (input.project ?? "PRJ-PHASE1000") as BuntyId<"PRJ">,
    acceptanceCriteria: input.criteria,
    allowedScope: input.scope,
    ...(input.prohibited ? { prohibitedScope: input.prohibited } : {}),
    riskLevel: input.risk ?? "LOW",
    maxFiles: input.maxFiles ?? 3,
    maxRepairAttempts: input.maxRepairs ?? 2,
    ...(input.maxModelCalls !== undefined ? { modelBudget: { maxModelCalls: modelCallLimit(input.maxModelCalls) as number } } : {}),
    testRequirements: input.tests,
    ...(createdAt ? { createdAt } : {}),
    ...(input.mission !== undefined ? { missionId: input.mission as BuntyId<"MSN"> } : {}),
    ...(input.slice !== undefined
      ? {
          slice: {
            SLICE_ID: input.slice.sliceId as BuntyId<"SLC">,
            PARENT_MISSION_ID: input.slice.parentMission as BuntyId<"MSN">,
            INDEX: input.slice.index,
            COUNT: input.slice.count,
            DEPENDS_ON: input.slice.dependsOn as BuntyId<"SLC"> | null,
            INHERITED_ACCEPTANCE_IDS: [...input.slice.inheritedAcceptanceIds],
          },
        }
      : {}),
  };
}

/** Parses `--key value` pairs. A flag followed by another flag (or nothing) is the boolean "true". */
export function parseFlags(args: readonly string[]): Record<string, string> {
  const flags: Record<string, string> = {};
  for (let position = 0; position < args.length; position += 1) {
    const arg = args[position] ?? "";
    if (!arg.startsWith("--")) continue;
    const next = args[position + 1];
    flags[arg.slice(2)] = next !== undefined && !next.startsWith("--") ? next : "true";
  }
  return flags;
}

/** Builds input from text flags after rejecting any shell-mutated value. */
export function inputFromFlags(flags: Readonly<Record<string, string>>): SelfDevInput {
  assertNoShellMutation({ goal: flags.goal, criteria: flags.criteria, scope: flags.scope, tests: flags.tests, prohibited: flags.prohibited, project: flags.project, mission: flags.mission });
  const list = (value: string | undefined, separator: string) => (value ? value.split(separator).map((item) => item.trim()).filter(Boolean) : []);
  const integer = (value: string | undefined) => (value === undefined ? undefined : Number(value));
  const maxFiles = integer(flags["max-files"]);
  const maxRepairs = integer(flags["max-repairs"]);
  const maxModelCalls = modelCallLimit(integer(flags["max-model-calls"]));
  const prohibited = list(flags.prohibited, ",");
  return {
    goal: flags.goal ?? "",
    ...(flags.project ? { project: flags.project } : {}),
    criteria: list(flags.criteria, "|"),
    scope: list(flags.scope, ","),
    tests: list(flags.tests, "|"),
    ...(prohibited.length ? { prohibited } : {}),
    ...(maxFiles !== undefined ? { maxFiles } : {}),
    ...(maxRepairs !== undefined ? { maxRepairs } : {}),
    ...(maxModelCalls !== undefined ? { maxModelCalls } : {}),
    ...(flags.risk ? { risk: flags.risk as WorkOrderRisk } : {}),
    ...(flags.mission && flags.mission !== "true" ? { mission: flags.mission } : {}),
  };
}
