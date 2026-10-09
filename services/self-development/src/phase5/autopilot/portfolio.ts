import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { writeFileAtomicSync } from "../../atomic-file.js";
import { dirname, join, resolve } from "node:path";
import { isProjectId } from "../error-intelligence.js";
import { HUMAN_PLACEHOLDER, docsDecision, humanCommand } from "../human-actions.js";
import type { AutopilotResult } from "./autopilot.js";
import { assertPortable, relativizePaths } from "./checkpoint.js";
import type { FeasibilityVerdict } from "./feasibility.js";
import { ProjectStateError, ProjectStateStore, UNKNOWN, type CurrentState } from "./project-state.js";

/**
 * Central portfolio (CAP-MP-008, DEC-028): BUNTY keeps a short summary per project and a pointer to the project's own
 * `.bunty/` truth. Repository locations are machine-specific, so they live in a separate machine-local file that is
 * never part of portable state.
 */
export interface PortfolioEntry {
  readonly PROJECT_ID: string;
  readonly NAME: string;
  readonly STATUS: string;
  readonly CURRENT_MISSION: string;
  readonly NEXT_ACTION: string;
  readonly LAST_APPROVED_COMMIT: string;
  readonly LAST_RUN_AT: string;
  readonly LAST_OUTCOME: string;
}

export interface PortfolioState {
  readonly SCHEMA: 1;
  /** Detailed truth stays in each project; this is a summary only. */
  readonly TRUTH_POINTER: ".bunty/CURRENT_STATE.json";
  readonly PROJECTS: readonly PortfolioEntry[];
}

const writeJson = (path: string, value: unknown) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileAtomicSync(path, `${JSON.stringify(value, null, 2)}\n`);
};

export class PortfolioStore {
  readonly statePath: string;
  readonly locationsPath: string;

  constructor(readonly buntyRoot: string) {
    this.statePath = join(buntyRoot, "artifacts", "portfolio", "PORTFOLIO_STATE.json");
    this.locationsPath = join(buntyRoot, "artifacts", "portfolio", "locations.local.json");
  }

  state(): PortfolioState {
    if (!existsSync(this.statePath)) return { SCHEMA: 1, TRUTH_POINTER: ".bunty/CURRENT_STATE.json", PROJECTS: [] };
    return JSON.parse(readFileSync(this.statePath, "utf8")) as PortfolioState;
  }

  entry(projectId: string): PortfolioEntry | undefined {
    return this.state().PROJECTS.find((project) => project.PROJECT_ID === projectId);
  }

  upsert(raw: PortfolioEntry): PortfolioState {
    if (!isProjectId(raw.PROJECT_ID)) throw new ProjectStateError("PROJECT_NOT_ALLOWED", `${raw.PROJECT_ID} is not a project ID.`);
    const entry = relativizePaths(raw, this.buntyRoot);
    const current = this.state();
    const next: PortfolioState = { ...current, PROJECTS: [...current.PROJECTS.filter((project) => project.PROJECT_ID !== entry.PROJECT_ID), entry].sort((a, b) => a.PROJECT_ID.localeCompare(b.PROJECT_ID)) };
    assertPortable(next, "portfolio state");
    writeJson(this.statePath, next);
    return next;
  }

  /** Machine-local: maps a project to its checkout on this machine. Not portable by design. */
  setLocation(projectId: string, path: string): void {
    if (!isProjectId(projectId)) throw new ProjectStateError("PROJECT_NOT_ALLOWED", `${projectId} is not a project ID.`);
    const locations = this.locations();
    const owner = Object.entries(locations).find(([id, location]) => id !== projectId && resolve(location) === resolve(path));
    if (owner) throw new ProjectStateError("PROJECT_NOT_ALLOWED", `That repository is already registered as ${owner[0]}; one repository cannot be two projects.`);
    writeJson(this.locationsPath, { ...locations, [projectId]: resolve(path) });
  }

  locationOf(projectId: string): string | undefined {
    return this.locations()[projectId];
  }

  private locations(): Record<string, string> {
    return existsSync(this.locationsPath) ? (JSON.parse(readFileSync(this.locationsPath, "utf8")) as Record<string, string>) : {};
  }
}

export interface ProjectContinueResult {
  readonly projectId: string;
  readonly verdict: FeasibilityVerdict;
  readonly messages: readonly string[];
  readonly state: CurrentState | null;
  readonly nextAction: string;
  readonly exitCode: 0 | 2;
}

const listCount = (store: ProjectStateStore, file: "incidents" | "uiUxIssues" | "securityFindings", key: string): number | typeof UNKNOWN => {
  const content = store.read<Record<string, unknown>>(file);
  const items = content?.[key];
  return Array.isArray(items) ? items.length : UNKNOWN;
};

/**
 * `project continue` for projects other than PRJ-BUNTY. It reloads the project's own `.bunty/` truth and reports where
 * work stopped. Governed execution is enabled only for PRJ-BUNTY (DEC-029/DEC-034), so it never runs the engine here:
 * the verdict is POLICY_BLOCKED until a human enables that project, and it never starts another project's work.
 */
export function continueExternalProject(input: { buntyRoot: string; projectId: string; runId: string; now?: () => Date }): ProjectContinueResult {
  const { buntyRoot, projectId } = input;
  const at = (input.now ?? (() => new Date()))().toISOString();
  if (!isProjectId(projectId) || projectId === "PRJ-BUNTY") throw new ProjectStateError("PROJECT_NOT_ALLOWED", `${projectId} is not an external project; PRJ-BUNTY continues through autopilot.`);
  const portfolio = new PortfolioStore(buntyRoot);
  const location = portfolio.locationOf(projectId);
  if (!location) {
    return { projectId, verdict: "HUMAN_DECISION_REQUIRED", messages: [`I don't know where ${projectId} lives on this machine. Import it first: node scripts/bunty.mjs project import <repo-path>.`], state: null, nextAction: "Human: node scripts/bunty.mjs project import <repo-path>", exitCode: 2 };
  }
  const store = new ProjectStateStore(location, projectId);
  if (!store.exists()) {
    return { projectId, verdict: "HUMAN_DECISION_REQUIRED", messages: [`${projectId} was inspected but its import was never confirmed, so it has no project state yet.`], state: null, nextAction: `Human: node scripts/bunty.mjs project import --project ${projectId} --confirm --as USR-<YOU>`, exitCode: 2 };
  }
  const record = store.project();
  const state = store.currentState();
  const messages = [
    `Loaded ${projectId} from its own project state.`,
    `Current mission: ${state.CURRENT_MISSION}. Current slice: ${state.CURRENT_SLICE}. Last approved commit: ${state.LAST_APPROVED_COMMIT}.`,
    `Blockers: ${state.BLOCKERS.length}. Known errors: ${state.KNOWN_ERRORS.length}. Incidents: ${listCount(store, "incidents", "INCIDENTS")}. UI/UX issues: ${listCount(store, "uiUxIssues", "ISSUES")}. Security findings: ${listCount(store, "securityFindings", "FINDINGS")}.`,
    `Deployment: ${state.DEPLOYMENT_STATE}. Verification level: ${state.VERIFICATION_LEVEL}. Completion: ${UNKNOWN} until evidence says otherwise.`,
  ];
  let verdict: FeasibilityVerdict = "POLICY_BLOCKED";
  let nextAction = `Governed execution is enabled only for PRJ-BUNTY. ${docsDecision("PROJECT_ENABLEMENT", `record a scope policy and a decision enabling ${projectId}`)}`;
  if (!record.IMPORT_CONFIRMED_BY) {
    verdict = "HUMAN_DECISION_REQUIRED";
    nextAction = `Human: confirm the import of ${projectId} before BUNTY may modify it: ${humanCommand("PROJECT_IMPORT", { project: projectId, confirm: "", as: HUMAN_PLACEHOLDER })}`;
  }
  messages.push(verdict === "POLICY_BLOCKED" ? `I can't build in ${projectId} yet: governed execution is enabled only for PRJ-BUNTY. Nothing was changed.` : `${projectId} has state but no confirmed import, so nothing runs.`);
  if (state.NEXT_RECOMMENDED_ACTION !== UNKNOWN) messages.push(`The project's own next step: ${state.NEXT_RECOMMENDED_ACTION}`);
  store.appendRunHistory({ AT: at, RUN_ID: input.runId, COMMAND: "project continue", OUTCOME: verdict, SUMMARY: nextAction });
  portfolio.upsert({ PROJECT_ID: projectId, NAME: record.NAME, STATUS: verdict, CURRENT_MISSION: state.CURRENT_MISSION, NEXT_ACTION: nextAction, LAST_APPROVED_COMMIT: state.LAST_APPROVED_COMMIT, LAST_RUN_AT: at, LAST_OUTCOME: verdict });
  return { projectId, verdict, messages, state, nextAction, exitCode: 2 };
}

/**
 * After an autopilot run, mirrors the checkpoint summary into the project's `.bunty/CURRENT_STATE.json` (if the project
 * has one) and the central portfolio. Verification level is never raised here: only evidence-backed registries do that.
 */
export function recordProjectRun(input: { buntyRoot: string; projectRoot: string; projectId: string; result: AutopilotResult; command: string; now?: () => Date }): void {
  const at = (input.now ?? (() => new Date()))().toISOString();
  const cp = input.result.checkpoint;
  const store = new ProjectStateStore(input.projectRoot, input.projectId);
  let name = input.projectId;
  let lastApproved = cp?.LAST_ACCEPTED_COMMIT ?? UNKNOWN;
  if (store.exists()) {
    name = store.project().NAME;
    const patch: Partial<Omit<CurrentState, "SCHEMA" | "PROJECT_ID">> = {
      CURRENT_MISSION: cp?.CURRENT_MISSION ?? UNKNOWN,
      CURRENT_SLICE: cp?.CURRENT_SLICE ?? UNKNOWN,
      BLOCKERS: cp?.BLOCKERS ?? [],
      NEXT_RECOMMENDED_ACTION: input.result.nextAction,
      PENDING_WORK: cp?.PENDING_APPROVAL ? [`${cp.PENDING_APPROVAL.GATE} ${cp.PENDING_APPROVAL.REF}`] : [],
      ...(cp?.LAST_ACCEPTED_COMMIT ? { LAST_APPROVED_COMMIT: cp.LAST_ACCEPTED_COMMIT } : {}),
    };
    lastApproved = store.updateCurrentState(patch, at).LAST_APPROVED_COMMIT;
    store.appendRunHistory({ AT: at, RUN_ID: cp?.RUN_ID ?? UNKNOWN, COMMAND: input.command, OUTCOME: input.result.gate ? `${input.result.outcome}:${input.result.gate}` : input.result.outcome, SUMMARY: input.result.nextAction });
  }
  new PortfolioStore(input.buntyRoot).upsert({
    PROJECT_ID: input.projectId,
    NAME: name,
    STATUS: input.result.outcome,
    CURRENT_MISSION: cp?.CURRENT_MISSION ?? UNKNOWN,
    NEXT_ACTION: input.result.nextAction,
    LAST_APPROVED_COMMIT: lastApproved,
    LAST_RUN_AT: at,
    LAST_OUTCOME: input.result.gate ? `${input.result.outcome}:${input.result.gate}` : input.result.outcome,
  });
}
