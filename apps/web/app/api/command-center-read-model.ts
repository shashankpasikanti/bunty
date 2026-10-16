import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import type { BuntyId } from "../../../../packages/contracts/src/ids.js";
import { AuditLedger, verifyLedger, type LedgerEntry } from "../../../../services/self-development/src/audit-ledger.js";
import { IncidentRegistry } from "../../../../services/self-development/src/phase5/incident-registry.js";
import { MissionStore, type MissionState } from "../../../../services/self-development/src/phase5/mission-store.js";
import { engineeringProjects } from "../../../../services/engineering-executor/src/project-registry.js";
import { loadRegisteredProjectConnect } from "./external-project-read-model.js";

export type ReadModelAvailability = "AVAILABLE" | "UNKNOWN" | "UNAVAILABLE";

export interface CommandCenterProject {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly repository: string;
  readonly status: string;
  readonly currentMissionId: string | null;
  readonly lastActivity: string | null;
  readonly health: string;
  readonly readiness: string;
  readonly availability: ReadModelAvailability;
  readonly details?: {
    readonly stack: string;
    readonly gitState: string;
    readonly documentation: string;
    readonly evidence: string;
    readonly integrationReadiness: string;
    readonly writeCapability: "DISABLED";
    readonly nextAction: string;
    readonly declaredCommands: readonly string[];
  };
}

export interface CommandCenterMission {
  readonly id: string;
  readonly capability: string;
  readonly backlog: string;
  readonly status: string;
  readonly workIds: readonly string[];
  readonly stage: string;
  readonly blockers: readonly string[];
  readonly nextAction: string;
  readonly updatedAt: string | null;
  readonly historical: boolean;
}

export interface CommandCenterVerification {
  readonly id: string;
  readonly workId: string;
  readonly patchId: string | null;
  readonly status: string;
  readonly typecheck: string;
  readonly fullRegression: string;
  readonly security: string;
  readonly namedTests: string;
  readonly tests: number | null;
  readonly pass: number | null;
  readonly fail: number | null;
  readonly attestationId: string | null;
  readonly acceptedCommit: string | null;
  readonly availability: ReadModelAvailability;
}

export interface CommandCenterAttestation {
  readonly id: string;
  readonly projectId: string;
  readonly revision: string;
  readonly status: string;
  readonly tests: number | null;
  readonly pass: number | null;
  readonly fail: number | null;
  readonly shards: number | null;
  readonly finishedAt: string | null;
  readonly integrity: "VALID" | "INVALID" | "UNKNOWN";
}

export interface CommandCenterIncident {
  readonly id: string;
  readonly class: string;
  readonly missionId: string | null;
  readonly workId: string | null;
  readonly status: string;
  readonly rootCause: string;
  readonly humanRequired: boolean;
  readonly historical: boolean;
  readonly timestamp: string | null;
  readonly summary: string;
  readonly failureCode: string;
  readonly remediationId: string;
}

export interface CommandCenterDecision {
  readonly id: string;
  readonly type: string;
  readonly status: string;
  readonly missionId: string | null;
  readonly workId: string | null;
  readonly action: string;
}

export interface CommandCenterUsage {
  readonly modelCalls: number | null;
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly costUsd: number | null;
  readonly availability: ReadModelAvailability;
}

export interface CommandCenterReadModel {
  readonly generatedAt: string;
  readonly projectId: string;
  readonly projects: readonly CommandCenterProject[];
  readonly missions: readonly CommandCenterMission[];
  readonly verification: readonly CommandCenterVerification[];
  readonly attestations: readonly CommandCenterAttestation[];
  readonly incidents: readonly CommandCenterIncident[];
  readonly decisions: readonly CommandCenterDecision[];
  readonly modelUsage: CommandCenterUsage;
  readonly runtime: {
    readonly branch: string | null;
    readonly head: string | null;
    readonly coreTag: string;
    readonly coreCommit: string | null;
    readonly coreState: string;
    readonly lastCertifiedAttestationId: string | null;
    readonly availability: ReadModelAvailability;
  };
}

interface MissionSnapshot {
  readonly MISSION_ID?: string;
  readonly PROJECT_ID?: string;
  readonly CAPABILITY_ID?: string;
  readonly BACKLOG_ID?: string;
  readonly STATUS?: string;
  readonly WORK_IDS?: readonly string[];
  readonly NEXT_ACTION?: string;
  readonly INCIDENT_IDS?: readonly string[];
}

interface StoredMissionSnapshot {
  readonly state?: MissionState & { readonly CURRENT_MISSION?: MissionSnapshot | null };
}

interface RawCheck {
  readonly name?: unknown;
  readonly status?: unknown;
  readonly tests?: unknown;
  readonly pass?: unknown;
  readonly fail?: unknown;
}

interface RawVerification {
  readonly TEST_RUN_ID?: unknown;
  readonly WORK_ID?: unknown;
  readonly PATCH_ID?: unknown;
  readonly checks?: unknown;
  readonly fullRegression?: { readonly attestationId?: unknown; readonly revision?: unknown };
}

const DEFAULT_PROJECT = "PRJ-BUNTY";
const RUNTIME_PROJECT = "PRJ-PHASE1000";
const CORE_TAG = "bunty-v0.1-core";

function text(value: unknown, fallback = "UNKNOWN"): string {
  return typeof value === "string" && value.length > 0 ? value : fallback;
}

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function readJson(path: string): unknown | null {
  try {
    return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) as unknown : null;
  } catch {
    return null;
  }
}

function git(root: string, ...args: string[]): string | null {
  try {
    return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5_000 }).trim() || null;
  } catch {
    return null;
  }
}

function safeRepositoryLabel(root: string, repository: string): string {
  const resolvedRoot = resolve(root);
  const resolvedRepository = resolve(repository);
  if (resolvedRepository === resolvedRoot) return "BUNTY workspace";
  if (resolvedRepository.startsWith(join(resolvedRoot, "artifacts", "executor"))) return `registered fixture: ${basename(resolvedRepository)}`;
  return "registered repository";
}

export function normalizeCommandCenterProjectId(value: unknown): string {
  if (value === undefined || value === null || value === "") return DEFAULT_PROJECT;
  if (typeof value !== "string" || !/^PRJ-[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(value)) throw new Error("Invalid project identifier.");
  return value;
}

function readLedger(path: string): readonly LedgerEntry[] | null {
  try {
    if (!existsSync(path)) return [];
    const ledger = new AuditLedger(path);
    const entries = ledger.entries();
    return verifyLedger(entries).valid ? entries : null;
  } catch {
    return null;
  }
}

function dataOf(entry: LedgerEntry): Record<string, unknown> {
  return entry.data && typeof entry.data === "object" ? entry.data as Record<string, unknown> : {};
}

function idOf(entry: LedgerEntry, key: string): string | null {
  const value = (entry.ids as Readonly<Record<string, string | undefined>>)[key];
  return typeof value === "string" ? value : null;
}

function missionRows(root: string, projectId: string): { readonly rows: readonly CommandCenterMission[]; readonly state: MissionState | null; readonly workIds: readonly string[] } {
  try {
    const store = new MissionStore(root, projectId as BuntyId<"PRJ">);
    const state = store.load();
    const rows = new Map<string, CommandCenterMission>();
    for (const entry of store.ledger.entries()) {
      const snapshot = dataOf(entry).state as StoredMissionSnapshot["state"];
      const mission = snapshot?.CURRENT_MISSION as MissionSnapshot | null | undefined;
      if (mission?.MISSION_ID) {
        rows.set(mission.MISSION_ID, {
          id: mission.MISSION_ID,
          capability: text(mission.CAPABILITY_ID),
          backlog: text(mission.BACKLOG_ID),
          status: text(mission.STATUS),
          workIds: Array.isArray(mission.WORK_IDS) ? mission.WORK_IDS.filter((item): item is string => typeof item === "string") : [],
          stage: text(dataOf(entry).stage, text(snapshot?.CURRENT_MISSION?.STATUS)),
          blockers: Array.isArray(snapshot?.BLOCKERS) ? snapshot.BLOCKERS.filter((item): item is string => typeof item === "string") : [],
          nextAction: text(mission.NEXT_ACTION),
          updatedAt: typeof snapshot?.UPDATED_AT === "string" ? snapshot.UPDATED_AT : entry.at,
          historical: false,
        });
      }
      const completed = snapshot?.LAST_COMPLETED_MISSION;
      if (completed?.MISSION_ID && rows.has(completed.MISSION_ID)) {
        const previous = rows.get(completed.MISSION_ID)!;
        rows.set(completed.MISSION_ID, { ...previous, status: text(completed.STATUS), historical: true, updatedAt: text(completed.AT, previous.updatedAt ?? entry.at) });
      }
    }
    const currentId = state.CURRENT_MISSION?.MISSION_ID;
    for (const [id, row] of rows) if (id !== currentId) rows.set(id, { ...row, historical: true });
    const workIds = [...new Set([...rows.values()].flatMap((row) => row.workIds))];
    return { rows: [...rows.values()].reverse(), state, workIds };
  } catch {
    return { rows: [], state: null, workIds: [] };
  }
}

function workLedgerEntries(root: string, workIds: readonly string[]): readonly LedgerEntry[] {
  const entries: LedgerEntry[] = [];
  for (const workId of workIds) {
    if (!/^WORK-[A-Z0-9]{10,}$/.test(workId)) continue;
    const ledger = readLedger(join(root, "artifacts", "self-dev", workId, "ledger.jsonl"));
    if (ledger) entries.push(...ledger);
  }
  return entries;
}

function verificationRows(entries: readonly LedgerEntry[], acceptedCommit: string | null): readonly CommandCenterVerification[] {
  return entries.filter((entry) => entry.event === "VERIFIED").map((entry) => {
    const data = dataOf(entry) as RawVerification;
    const checks = Array.isArray(data.checks) ? data.checks.filter((item): item is RawCheck => Boolean(item && typeof item === "object")) : [];
    const check = (name: string) => checks.find((item) => item.name === name);
    const regression = check("FULL_REGRESSION");
    const tests = regression?.tests ?? null;
    return {
      id: text(data.TEST_RUN_ID, `VERIFIED-${entry.seq}`),
      workId: text(data.WORK_ID, idOf(entry, "WORK_ID") ?? "UNKNOWN"),
      patchId: typeof data.PATCH_ID === "string" ? data.PATCH_ID : idOf(entry, "PATCH_ID"),
      status: checks.some((item) => item.status === "FAIL") ? "FAIL" : "RECORDED",
      typecheck: text(check("TYPECHECK")?.status),
      fullRegression: text(regression?.status),
      security: text(check("SECURITY")?.status),
      namedTests: text(check("NAMED_TESTS")?.status),
      tests: numberOrNull(tests),
      pass: numberOrNull(regression?.pass),
      fail: numberOrNull(regression?.fail),
      attestationId: typeof data.fullRegression?.attestationId === "string" ? data.fullRegression.attestationId : null,
      acceptedCommit,
      availability: "AVAILABLE" as const,
    };
  }).reverse();
}

function attestations(root: string, projectId: string): readonly CommandCenterAttestation[] {
  const directory = join(root, "artifacts", "self-dev", "attestations");
  if (!existsSync(directory)) return [];
  return readdirSync(directory).filter((name) => name.startsWith(`${projectId}-`) && /^[A-Z0-9-]+-[0-9a-f]{40}\.json$/i.test(name)).map((name): CommandCenterAttestation | null => {
    const raw = readJson(join(directory, name));
    if (!raw || typeof raw !== "object") return null;
    const value = raw as Record<string, unknown>;
    const body = { ...value };
    delete body.bodySha256;
    const expected = typeof value.bodySha256 === "string" ? createHash("sha256").update(JSON.stringify(body)).digest("hex") : null;
    const integrity = expected && expected === value.bodySha256 ? "VALID" : "INVALID";
    const totals = value.totals && typeof value.totals === "object" ? value.totals as Record<string, unknown> : {};
    return {
      id: text(value.attestationId, "UNKNOWN"),
      projectId: text(value.projectId),
      revision: text(value.revision),
      status: text(value.status),
      tests: numberOrNull(totals.tests),
      pass: numberOrNull(totals.pass),
      fail: numberOrNull(totals.fail),
      shards: numberOrNull(totals.shards),
      finishedAt: typeof value.finishedAt === "string" ? value.finishedAt : null,
      integrity,
    } satisfies CommandCenterAttestation;
  }).filter((item): item is CommandCenterAttestation => item !== null).sort((a, b) => (b.finishedAt ?? "").localeCompare(a.finishedAt ?? ""));
}

function incidentRows(root: string, projectId: string, state: MissionState | null): readonly CommandCenterIncident[] {
  try {
    const activeIds = new Set(state?.CURRENT_MISSION?.INCIDENT_IDS ?? []);
    return new IncidentRegistry(root, projectId as BuntyId<"PRJ">).failures().map((failure) => ({
      id: failure.INCIDENT_ID,
      class: failure.CLASS,
      missionId: failure.MISSION_ID ?? null,
      workId: failure.WORK_ID ?? null,
      status: activeIds.has(failure.INCIDENT_ID) ? "ACTIVE" : "HISTORICAL",
      rootCause: failure.ROOT_CAUSE_STATUS,
      humanRequired: failure.HUMAN_REQUIRED,
      historical: !activeIds.has(failure.INCIDENT_ID),
      timestamp: typeof (failure as unknown as { AT?: unknown }).AT === "string" ? (failure as unknown as { AT: string }).AT : null,
      summary: failure.SUMMARY,
      failureCode: failure.FAILURE_CODE ?? "UNKNOWN",
      remediationId: failure.REMEDIATION_ID ?? "UNKNOWN",
    }));
  } catch {
    return [];
  }
}

function decisions(state: MissionState | null): readonly CommandCenterDecision[] {
  const pending = state?.PENDING_APPROVAL;
  if (!pending) return [];
  return [{
    id: pending.REF,
    type: pending.GATE,
    status: "PENDING_HUMAN_DECISION",
    missionId: state?.CURRENT_MISSION?.MISSION_ID ?? null,
    workId: pending.GATE.includes("WORK") ? pending.REF : null,
    action: pending.ACTION,
  }];
}

function usage(entries: readonly LedgerEntry[]): CommandCenterUsage {
  const rows = entries.filter((entry) => entry.event === "USAGE_RECORDED").map((entry) => dataOf(entry));
  if (rows.length === 0) return { modelCalls: null, inputTokens: null, outputTokens: null, costUsd: null, availability: "UNKNOWN" };
  return {
    modelCalls: rows.reduce((sum, row) => sum + (numberOrNull(row.modelCalls) ?? 0), 0),
    inputTokens: rows.reduce((sum, row) => sum + (numberOrNull(row.inputTokens) ?? 0), 0),
    outputTokens: rows.reduce((sum, row) => sum + (numberOrNull(row.outputTokens) ?? 0), 0),
    costUsd: rows.reduce((sum, row) => sum + (numberOrNull(row.costUsd) ?? 0), 0),
    availability: "AVAILABLE",
  };
}

export function loadCommandCenterReadModel(root = process.cwd(), requestedProjectId: unknown = DEFAULT_PROJECT): CommandCenterReadModel {
  const projectId = normalizeCommandCenterProjectId(requestedProjectId);
  const externalProject = loadRegisteredProjectConnect(root);
  const projects = [...engineeringProjects(root), ...(externalProject ? [externalProject] : [])];
  const runtimeProjectId = projectId === DEFAULT_PROJECT ? RUNTIME_PROJECT : projectId;
  const selected = projects.find((project) => project.id === runtimeProjectId);
  if (!selected) throw new Error("Project is not registered.");
  const missionData = projectId === DEFAULT_PROJECT || projectId === RUNTIME_PROJECT ? missionRows(root, DEFAULT_PROJECT) : { rows: [], state: null, workIds: [] };
  const acceptedCommit = missionData.state?.LAST_ACCEPTED_COMMIT?.COMMIT_ID ?? null;
  const entries = workLedgerEntries(root, missionData.workIds);
  const recordedAttestations = attestations(root, runtimeProjectId);
  const head = git(root, "rev-parse", "--verify", "HEAD^{commit}");
  const coreCommit = git(root, "rev-parse", "--verify", `refs/tags/${CORE_TAG}^{commit}`);
  const branch = git(root, "branch", "--show-current");
  const current = missionData.state?.CURRENT_MISSION;
  const incidents = incidentRows(root, projectId, missionData.state);
  const projectRows = projects.map((project) => {
    const external = "details" in project ? project : null;
    return {
      id: project.id,
      name: project.name,
      description: project.description,
      repository: safeRepositoryLabel(root, project.repository),
      status: project.id === RUNTIME_PROJECT ? (current?.STATUS ?? "IDLE") : (external?.status ?? "REGISTERED"),
      currentMissionId: project.id === RUNTIME_PROJECT ? current?.MISSION_ID ?? null : null,
      lastActivity: project.id === RUNTIME_PROJECT ? missionData.state?.UPDATED_AT ?? null : null,
      health: project.id === RUNTIME_PROJECT ? (missionData.state ? "OBSERVED" : "UNKNOWN") : (external?.health ?? "REGISTERED"),
      readiness: project.id === RUNTIME_PROJECT ? (missionData.state ? "READ_ONLY_READY" : "UNKNOWN") : (external?.readiness ?? "UNKNOWN"),
      availability: project.id === RUNTIME_PROJECT ? (missionData.state ? "AVAILABLE" : "UNKNOWN") : (external?.availability ?? "AVAILABLE"),
      ...(external ? { details: external.details } : {}),
    } satisfies CommandCenterProject;
  });
  const latestAttestation = recordedAttestations.find((item) => item.status === "PASS" && item.integrity === "VALID") ?? null;
  return {
    generatedAt: new Date().toISOString(),
    projectId,
    projects: projectRows,
    missions: missionData.rows,
    verification: verificationRows(entries, acceptedCommit),
    attestations: recordedAttestations,
    incidents,
    decisions: decisions(missionData.state),
    modelUsage: usage(entries),
    runtime: {
      branch,
      head,
      coreTag: CORE_TAG,
      coreCommit,
      coreState: coreCommit && head === coreCommit ? "CERTIFIED_AT_HEAD" : coreCommit ? "CERTIFIED_ELSEWHERE" : "NOT_CERTIFIED",
      lastCertifiedAttestationId: latestAttestation?.id ?? null,
      availability: head ? "AVAILABLE" : "UNKNOWN",
    },
  };
}
