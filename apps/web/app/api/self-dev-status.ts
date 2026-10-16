import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { IncidentRegistry } from "../../../../services/self-development/src/phase5/incident-registry";
import { blockedMissionAction } from "../../../../services/self-development/src/phase5/mission-replan.js";
import type { BuntyId } from "../../../../packages/contracts/src/ids.js";
import type { Mission } from "../../../../services/self-development/src/phase5/mission-contract.js";

/** Read-only view of BUNTY's self-development state (DEC-041). Nothing here writes, runs or approves anything. */
export interface SelfDevStatus {
  readonly head: string | null;
  readonly certifiedCore: SelfDevCertification;
  readonly controlPlane: {
    readonly status: string;
    readonly verification: string;
    readonly decision: string;
    readonly autopilotV2Stable: string;
    readonly dockerAttestation: string;
    readonly operational: string;
    readonly autoMerge: boolean;
    readonly externalWrites: boolean;
  } | null;
  readonly certifications: readonly SelfDevCertification[];
  readonly frozenFiles: number;
  readonly killPoints: readonly string[];
  readonly mission: SelfDevMission | null;
  readonly incidents: readonly SelfDevIncident[];
  readonly autopilot: { readonly stage: string; readonly workId: string | null; readonly gate: string | null; readonly updatedAt: string | null } | null;
  readonly workOrders: readonly { readonly id: string; readonly status: string; readonly slice: string; readonly role: string }[];
  readonly decisions: readonly { readonly id: string; readonly title: string }[];
  readonly nextAction: string;
  readonly commands: readonly { readonly label: string; readonly command: string }[];
  /** Accepted branches that only a human merges. */
  readonly acceptedBranches: readonly string[];
}

export interface SelfDevCertification {
  readonly name: string;
  readonly tag: string;
  readonly commit: string | null;
  readonly state: "CERTIFIED_AT_HEAD" | "CERTIFIED_ELSEWHERE" | "NOT_CERTIFIED";
  readonly detail: string;
}

export interface SelfDevMission {
  readonly id: string;
  readonly capability: string;
  readonly backlog: string;
  readonly goal: string;
  readonly status: string;
  readonly slices: readonly { readonly id: string; readonly index: number; readonly workId: string | null; readonly workStatus: string }[];
  readonly workIds: readonly string[];
  readonly incidentIds: readonly string[];
  readonly incidents: number;
  readonly superseded: number;
  readonly nextAction: string;
}

export interface SelfDevIncident {
  readonly id: string;
  readonly class: string;
  readonly rootCause: string;
  readonly summary: string;
  readonly workId: string;
  readonly missionId: string;
  readonly humanRequired: boolean;
  readonly failureCode: string;
  readonly remediationId: string;
}

const PROJECT = "PRJ-BUNTY";
const USER = "USR-SHASHANK001";

function readJson<T>(path: string): T | null {
  try {
    return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as T) : null;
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

interface WorkOrderFile {
  readonly STATUS?: string;
  readonly SLICE?: { readonly SLICE_ID?: string; readonly INDEX?: number };
}

interface SupersededEntry {
  readonly WORK_ID: string;
  readonly HALT?: string;
  readonly DECISION?: string;
}

function workOrder(root: string, workId: string): WorkOrderFile | null {
  return readJson<WorkOrderFile>(join(root, "artifacts", "self-dev", workId, "work-order.json"));
}

function supersededOf(mission: Mission): readonly SupersededEntry[] {
  return [...(mission.SLICE_PLAN?.SUPERSEDED_WORK ?? []), ...(mission.SUPERSEDED_WORK ?? [])] as readonly SupersededEntry[];
}

function statusWords(code: string): string {
  return code.toLowerCase().replaceAll("_", " ");
}

function sliceLabel(index: number | undefined): string {
  return index === undefined ? "unsliced" : `SLICE-${String(index).padStart(2, "0")}`;
}

function certification(root: string, name: string, tag: string, head: string | null): SelfDevCertification {
  const commit = git(root, "rev-parse", "--verify", "--quiet", `refs/tags/${tag}^{commit}`);
  if (!commit) return { name, tag, commit: null, state: "NOT_CERTIFIED", detail: "No tag yet: a human runs the exact-HEAD gate." };
  if (commit === head) return { name, tag, commit, state: "CERTIFIED_AT_HEAD", detail: "The current HEAD is the certified commit." };
  return { name, tag, commit, state: "CERTIFIED_ELSEWHERE", detail: `Certifies ${commit.slice(0, 7)} only; the current HEAD does not inherit it.` };
}

function recentDecisions(root: string): SelfDevStatus["decisions"] {
  try {
    const rows = readFileSync(join(root, "docs", "roadmap", "BUNTY_DECISION_LOG.md"), "utf8").split(/\r?\n/).filter((line) => /^\| DEC-\d+ \|/.test(line));
    return rows.slice(-5).reverse().map((line) => {
      const [, id = "", text = ""] = line.split("|").map((cell) => cell.trim());
      const title = text.split(/(?<=[.:])\s/)[0] ?? text;
      return { id, title: title.length > 160 ? `${title.slice(0, 157)}...` : title };
    });
  } catch {
    return [];
  }
}

function missionView(root: string, mission: Mission | null | undefined): SelfDevMission | null {
  if (!mission) return null;
  let nextAction = mission.NEXT_ACTION;
  if (mission.STATUS === "BLOCKED") {
    try {
      nextAction = blockedMissionAction(root, mission);
    } catch {
      // The stored NEXT_ACTION is shown when the ledgers cannot be read.
    }
  }
  const superseded = new Set(supersededOf(mission).map((item) => item.WORK_ID));
  const active = mission.WORK_IDS.filter((id) => !superseded.has(id));
  const slices = mission.SLICE_PLAN?.SLICES ?? [];
  const accepted = (workId: string | null) => workId !== null && ["ACCEPTED", "MERGED", "COMPLETE"].includes(workOrder(root, workId)?.STATUS ?? "");
  const linked = new Map(slices.map((slice) => [slice.SLICE_ID as string, (slice.WORK_ID as string | undefined) ?? active.find((id) => workOrder(root, id)?.SLICE?.SLICE_ID === slice.SLICE_ID) ?? null]));
  return {
    id: mission.MISSION_ID,
    capability: mission.CAPABILITY_ID,
    backlog: mission.BACKLOG_ID,
    goal: mission.GOAL,
    status: mission.STATUS,
    slices: slices.map((slice) => {
      const workId = linked.get(slice.SLICE_ID) ?? null;
      const waiting = slice.DEPENDS_ON ? !accepted(linked.get(slice.DEPENDS_ON) ?? null) : false;
      return { id: slice.SLICE_ID, index: slice.INDEX, workId, workStatus: workId ? (workOrder(root, workId)?.STATUS ?? "UNKNOWN") : waiting ? "WAITING_ON_DEPENDENCY" : "READY_TO_PLAN" };
    }),
    workIds: active,
    incidentIds: mission.INCIDENT_IDS,
    incidents: mission.INCIDENT_IDS.length,
    superseded: superseded.size,
    nextAction: nextAction.replaceAll("USR-<YOU>", USER),
  };
}

export function loadSelfDevStatus(root = process.cwd()): SelfDevStatus {
  const head = git(root, "rev-parse", "--verify", "HEAD^{commit}");
  const state = readJson<{ phase5_self_improvement?: { self_development_control_plane?: Record<string, unknown> }; recommended_next_action?: string }>(join(root, "docs", "status", "BUNTY_CURRENT_STATE.json"));
  const plane = state?.phase5_self_improvement?.self_development_control_plane;
  const baseline = readJson<{ FROZEN_CORE_BLOBS?: Record<string, string>; CERTIFICATION?: { KILL_POINTS?: string[] } }>(join(root, "docs", "self-improvement", "AUTOPILOT_V2_BASELINE.json"));
  const missionState = readJson<{ CURRENT_MISSION?: Mission | null }>(join(root, "artifacts", "phase5", PROJECT, "mission-state.json"));
  const checkpoint = readJson<{ CURRENT_STAGE?: string; CURRENT_WORK_ID?: string | null; PENDING_APPROVAL?: { GATE?: string } | null; UPDATED_AT?: string }>(join(root, "artifacts", "phase5", PROJECT, "autopilot", "checkpoint.json"));
  const mission = missionView(root, missionState?.CURRENT_MISSION);
  const incidents = (() => {
    try {
      return new IncidentRegistry(root, PROJECT as BuntyId<"PRJ">).failures().map((failure) => ({
        id: failure.INCIDENT_ID,
        class: failure.CLASS,
        rootCause: failure.ROOT_CAUSE_STATUS,
        summary: failure.SUMMARY,
        workId: failure.WORK_ID ?? "NOT_AVAILABLE",
        missionId: failure.MISSION_ID ?? "NOT_AVAILABLE",
        humanRequired: failure.HUMAN_REQUIRED,
        failureCode: failure.FAILURE_CODE ?? "NOT_AVAILABLE",
        remediationId: failure.REMEDIATION_ID ?? "NOT_AVAILABLE",
      }));
    } catch {
      return [];
    }
  })();
  const current = missionState?.CURRENT_MISSION;
  const superseded = new Map((current ? supersededOf(current) : []).map((item) => [item.WORK_ID, item]));
  const workOrders = (current?.WORK_IDS ?? []).map((id) => {
    const order = workOrder(root, id);
    const replaced = superseded.get(id);
    const role = replaced ? ["superseded", replaced.HALT ? statusWords(replaced.HALT) : null, replaced.DECISION].filter(Boolean).join(" · ") : "active";
    return { id, status: order?.STATUS ?? "UNKNOWN", slice: sliceLabel(order?.SLICE?.INDEX), role };
  }).reverse();
  const text = (key: string, fallback = "UNKNOWN") => (typeof plane?.[key] === "string" ? (plane[key] as string) : fallback);
  const certifyCommand = `node scripts/autopilot-v2-certify-head.mjs --as ${USER}`;
  return {
    head,
    certifiedCore: certification(root, "Certified core", "bunty-v0.1-core", head),
    controlPlane: plane
      ? {
          status: text("status"),
          verification: text("verification"),
          decision: text("decision"),
          autopilotV2Stable: text("autopilot_v2_stable").startsWith("NO") ? "NO" : text("autopilot_v2_stable"),
          dockerAttestation: text("docker_attestation"),
          operational: text("self_development_operational"),
          autoMerge: plane.auto_merge === true,
          externalWrites: plane.external_project_writes_enabled === true,
        }
      : null,
    certifications: [certification(root, "Autopilot V2", "bunty-autopilot-v2-stable", head), certification(root, "Autopilot V1", "bunty-autopilot-v1-stable", head)],
    frozenFiles: Object.keys(baseline?.FROZEN_CORE_BLOBS ?? {}).length,
    killPoints: baseline?.CERTIFICATION?.KILL_POINTS ?? [],
    mission,
    incidents,
    autopilot: checkpoint ? { stage: checkpoint.CURRENT_STAGE ?? "UNKNOWN", workId: checkpoint.CURRENT_WORK_ID ?? null, gate: checkpoint.PENDING_APPROVAL?.GATE ?? null, updatedAt: checkpoint.UPDATED_AT ?? null } : null,
    workOrders,
    decisions: recentDecisions(root),
    nextAction: state?.recommended_next_action ?? "See docs/status/BUNTY_CURRENT_STATE.md.",
    commands: [
      { label: "Certify Autopilot V2 (PowerShell, Cursor closed)", command: certifyCommand },
      { label: "Mission status", command: "node scripts/bunty.mjs status" },
      { label: "Run the autopilot", command: `node scripts/bunty.mjs autopilot --as ${USER} --project ${PROJECT}` },
      ...(mission?.status === "BLOCKED" ? [{ label: "Replan the blocked mission", command: `node scripts/bunty.mjs replan --as ${USER} --mission ${mission.id} --reason "..."` }] : []),
      { label: "Merge an accepted work order", command: `node scripts/bunty.mjs merge --as ${USER} --work WORK-<ID>` },
      { label: "Workspace cleanup (dry run)", command: `node scripts/bunty.mjs maintenance --as ${USER}` },
    ],
    acceptedBranches: (git(root, "branch", "--list", "bunty/accepted/*", "--no-merged", "HEAD", "--format=%(refname:short)") ?? "").split(/\r?\n/).filter(Boolean),
  };
}
