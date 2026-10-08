import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { replaceFileSync } from "../../atomic-file.js";
import { dirname, join, resolve } from "node:path";
import { isProjectId } from "../error-intelligence.js";
import { assertPortable, relativizePaths } from "./checkpoint.js";

/**
 * Project-local state (CAP-MP-006, DEC-028/DEC-034). Each project repository owns its detailed operational truth in
 * `.bunty/`; BUNTY's central registry keeps only a summary and a pointer. Unknown is recorded as UNKNOWN, never guessed.
 * A store is bound to one project: writing another project's state, or into another project's root, fails closed.
 */
export const BUNTY_STATE_DIR = ".bunty";
export const UNKNOWN = "UNKNOWN" as const;

export const PROJECT_STATE_FILES = {
  project: "PROJECT.json",
  currentState: "CURRENT_STATE.json",
  roadmap: "ROADMAP.md",
  backlog: "BACKLOG.json",
  capabilities: "CAPABILITIES.json",
  decisions: "DECISIONS.md",
  lessons: "LESSONS.json",
  incidents: "INCIDENTS.json",
  uiUxIssues: "UI_UX_ISSUES.json",
  securityFindings: "SECURITY_FINDINGS.json",
  deployment: "DEPLOYMENT.json",
  runHistory: "RUN_HISTORY.json",
} as const;
export type ProjectStateFile = keyof typeof PROJECT_STATE_FILES;

export interface BuntyProjectRecord {
  readonly SCHEMA: 1;
  readonly PROJECT_ID: string;
  readonly NAME: string;
  /** Who owns the detailed truth: always this repository. */
  readonly TRUTH: "PROJECT_LOCAL";
  /** Repo-relative files that are canonical instead of the `.bunty/` copy (PRJ-BUNTY keeps its registries in docs/). */
  readonly CANONICAL_SOURCES: Readonly<Partial<Record<ProjectStateFile, string>>>;
  /** Whether a human confirmed the import, so BUNTY may later modify this project. */
  readonly IMPORT_CONFIRMED_BY: string | null;
  readonly CREATED_AT: string;
}

/** Progression ladder (NO_FALSE_DONE). Routine technical success never becomes product-level DONE by itself. */
export const VERIFICATION_LADDER = ["NONE", "IMPLEMENTED", "SUBSYSTEM_VERIFIED", "INTEGRATION_VERIFIED", "FULL_REGRESSION_VERIFIED", "SECURITY_VERIFIED", "END_TO_END_CERTIFIED", "PROVEN"] as const;

export interface CurrentState {
  readonly SCHEMA: 1;
  readonly PROJECT_ID: string;
  readonly CURRENT_PHASE: string;
  readonly CURRENT_MISSION: string;
  readonly CURRENT_SLICE: string;
  readonly LAST_COMPLETED_MISSION: string;
  readonly COMPLETED_WORK: readonly string[];
  readonly PENDING_WORK: readonly string[];
  readonly BLOCKERS: readonly string[];
  readonly KNOWN_ERRORS: readonly string[];
  readonly KNOWN_BAD_APPROACHES: readonly string[];
  readonly LAST_APPROVED_COMMIT: string;
  readonly DEPLOYMENT_STATE: string;
  readonly VERIFICATION_LEVEL: (typeof VERIFICATION_LADDER)[number] | typeof UNKNOWN;
  readonly NEXT_RECOMMENDED_ACTION: string;
  readonly UPDATED_AT: string;
}

export interface RunHistoryEntry {
  readonly AT: string;
  readonly RUN_ID: string;
  readonly COMMAND: string;
  readonly OUTCOME: string;
  readonly SUMMARY: string;
}

export class ProjectStateError extends Error {
  constructor(readonly code: "PROJECT_NOT_ALLOWED" | "PROJECT_STATE_MISSING" | "PROJECT_STATE_INVALID", message: string) {
    super(message);
    this.name = "ProjectStateError";
  }
}

export function unknownCurrentState(projectId: string, at: string): CurrentState {
  return {
    SCHEMA: 1,
    PROJECT_ID: projectId,
    CURRENT_PHASE: UNKNOWN,
    CURRENT_MISSION: UNKNOWN,
    CURRENT_SLICE: UNKNOWN,
    LAST_COMPLETED_MISSION: UNKNOWN,
    COMPLETED_WORK: [],
    PENDING_WORK: [],
    BLOCKERS: [],
    KNOWN_ERRORS: [],
    KNOWN_BAD_APPROACHES: [],
    LAST_APPROVED_COMMIT: UNKNOWN,
    DEPLOYMENT_STATE: UNKNOWN,
    VERIFICATION_LEVEL: UNKNOWN,
    NEXT_RECOMMENDED_ACTION: UNKNOWN,
    UPDATED_AT: at,
  };
}

/** Empty, schema-valid contents for each `.bunty/` file. */
export function initialStateFiles(project: BuntyProjectRecord, at: string, overrides: Partial<Record<ProjectStateFile, unknown>> = {}): Record<ProjectStateFile, unknown> {
  const id = project.PROJECT_ID;
  const list = (key: string) => ({ SCHEMA: 1, PROJECT_ID: id, [key]: [] as unknown[] });
  return {
    project,
    currentState: unknownCurrentState(id, at),
    roadmap: `# ${project.NAME} roadmap\n\nStatus: ${UNKNOWN}. No roadmap has been recorded for ${id} yet; BUNTY does not invent one.\n`,
    backlog: list("ITEMS"),
    capabilities: list("CAPABILITIES"),
    decisions: `# ${project.NAME} decisions\n\nNo decisions recorded yet.\n`,
    lessons: list("LESSONS"),
    incidents: list("INCIDENTS"),
    uiUxIssues: list("ISSUES"),
    securityFindings: list("FINDINGS"),
    deployment: { SCHEMA: 1, PROJECT_ID: id, STATUS: UNKNOWN, ENVIRONMENTS: [], LAST_DEPLOYED_COMMIT: UNKNOWN },
    runHistory: list("RUNS"),
    ...overrides,
  };
}

/** Project state bound to one project root. Every read and write re-checks the project identity. */
export class ProjectStateStore {
  readonly dir: string;

  constructor(readonly projectRoot: string, readonly projectId: string) {
    if (!isProjectId(projectId)) throw new ProjectStateError("PROJECT_NOT_ALLOWED", `${projectId} is not a project ID.`);
    this.dir = join(resolve(projectRoot), BUNTY_STATE_DIR);
  }

  pathOf(file: ProjectStateFile): string {
    return join(this.dir, PROJECT_STATE_FILES[file]);
  }

  exists(): boolean {
    return existsSync(this.pathOf("project"));
  }

  /** The project record; refuses a root that belongs to another project. */
  project(): BuntyProjectRecord {
    if (!this.exists()) throw new ProjectStateError("PROJECT_STATE_MISSING", `${this.projectId} has no ${BUNTY_STATE_DIR}/PROJECT.json; import it first.`);
    let record: BuntyProjectRecord;
    try {
      record = JSON.parse(readFileSync(this.pathOf("project"), "utf8")) as BuntyProjectRecord;
    } catch (error) {
      throw new ProjectStateError("PROJECT_STATE_INVALID", `${BUNTY_STATE_DIR}/PROJECT.json is unreadable: ${(error as Error).message}`);
    }
    if (record.PROJECT_ID !== this.projectId) throw new ProjectStateError("PROJECT_NOT_ALLOWED", `This ${BUNTY_STATE_DIR}/ belongs to ${record.PROJECT_ID}, not ${this.projectId}; cross-project access is refused.`);
    return record;
  }

  read<T = unknown>(file: ProjectStateFile): T | undefined {
    this.project();
    const path = this.pathOf(file);
    if (!existsSync(path)) return undefined;
    const text = readFileSync(path, "utf8");
    return (path.endsWith(".json") ? JSON.parse(text) : text) as T;
  }

  /** The detailed current state; canonical sources (if declared) are reported but never rewritten here. */
  currentState(): CurrentState {
    const state = this.read<CurrentState>("currentState");
    if (!state) return unknownCurrentState(this.projectId, new Date(0).toISOString());
    if (state.PROJECT_ID !== this.projectId) throw new ProjectStateError("PROJECT_NOT_ALLOWED", `CURRENT_STATE.json belongs to ${state.PROJECT_ID}, not ${this.projectId}.`);
    return state;
  }

  /** Atomic, portable write of one file. JSON content must carry this project's ID. */
  write(file: ProjectStateFile, raw: unknown): void {
    if (file !== "project") this.project();
    const content = relativizePaths(raw, this.projectRoot);
    if (typeof content !== "string") {
      const owner = (content as { PROJECT_ID?: unknown }).PROJECT_ID;
      if (owner !== this.projectId) throw new ProjectStateError("PROJECT_NOT_ALLOWED", `Content for ${String(owner)} refused by the ${this.projectId} store.`);
    }
    assertPortable(content, `${BUNTY_STATE_DIR}/${PROJECT_STATE_FILES[file]}`);
    const path = this.pathOf(file);
    mkdirSync(dirname(path), { recursive: true });
    const temporary = `${path}.tmp`;
    writeFileSync(temporary, typeof content === "string" ? content : `${JSON.stringify(content, null, 2)}\n`);
    replaceFileSync(temporary, path);
  }

  updateCurrentState(patch: Partial<Omit<CurrentState, "SCHEMA" | "PROJECT_ID">>, at: string): CurrentState {
    const next: CurrentState = { ...this.currentState(), ...patch, PROJECT_ID: this.projectId, UPDATED_AT: at };
    this.write("currentState", next);
    return next;
  }

  appendRunHistory(entry: RunHistoryEntry, limit = 200): void {
    const history = this.read<{ SCHEMA: 1; PROJECT_ID: string; RUNS: RunHistoryEntry[] }>("runHistory") ?? { SCHEMA: 1 as const, PROJECT_ID: this.projectId, RUNS: [] };
    this.write("runHistory", { ...history, PROJECT_ID: this.projectId, RUNS: [...history.RUNS, entry].slice(-limit) });
  }

  /** Creates the missing `.bunty/` files only; existing files are never overwritten. */
  initialize(project: BuntyProjectRecord, at: string, overrides: Partial<Record<ProjectStateFile, unknown>> = {}): readonly ProjectStateFile[] {
    if (project.PROJECT_ID !== this.projectId) throw new ProjectStateError("PROJECT_NOT_ALLOWED", `Project record for ${project.PROJECT_ID} refused by the ${this.projectId} store.`);
    if (this.exists()) this.project();
    const created: ProjectStateFile[] = [];
    const files = initialStateFiles(project, at, overrides);
    for (const file of Object.keys(PROJECT_STATE_FILES) as ProjectStateFile[]) {
      if (existsSync(this.pathOf(file))) continue;
      if (file === "project") this.write("project", files.project);
      else this.write(file, files[file]);
      created.push(file);
    }
    return created;
  }
}
