import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as lcModule from "../services/self-development/src/phase5/capabilities/mission-lifecycle.js";

type LcMission = ConstructorParameters<typeof lcModule.MissionLifecycle>[0];
const LC_HUMAN = "USR-HUMAN00001";
const lcMission = (status: string, extra: Record<string, unknown> = {}): LcMission =>
  ({ MISSION_ID: "MSN-AAAAAAAAAA", PROJECT_ID: "PRJ-AAAAAAAAAA", CAPABILITY_ID: "CAP-MSN-002", STATUS: status, WORK_IDS: [], RUN_IDS: [], INCIDENT_IDS: [], EVIDENCE: [], NEXT_ACTION: "start", ...extra }) as unknown as LcMission;

describe("CAP-MSN-002 lifecycle audit and gates", () => {
  it("AC-06 records an ordered audit entry for every transition", () => {
    const life = new lcModule.MissionLifecycle(lcMission("PLANNED"));
    life.transition("APPROVED", "run", { actor: LC_HUMAN });
    life.transition("RUNNING", "work", { actor: "BUNTY" });
    const early = JSON.stringify(life.audit);
    const cp = life.checkpoint("pause", "BUNTY");
    life.resume(cp, "continue", LC_HUMAN);
    assert.throws(() => life.transition("COMPLETE", "x", { actor: LC_HUMAN }));
    const audit = life.audit;
    assert.equal(audit.length, 4);
    assert.deepEqual(audit.map((r) => [r.SEQ, r.KIND, r.FROM, r.TO, r.ACTOR]), [
      [1, "TRANSITION", "PLANNED", "APPROVED", LC_HUMAN],
      [2, "TRANSITION", "APPROVED", "RUNNING", "BUNTY"],
      [3, "CHECKPOINT", "RUNNING", "CHECKPOINTED", "BUNTY"],
      [4, "RESUME", "CHECKPOINTED", "RUNNING", LC_HUMAN],
    ]);
    assert.ok(audit.every((r) => r.MISSION_ID === "MSN-AAAAAAAAAA" && Object.isFrozen(r)));
    assert.equal(JSON.stringify(audit.slice(0, 2)), early);
  });

  it("AC-07 requires a human USR actor to approve a mission", () => {
    for (const actor of [undefined, "BUNTY", "SVC-DEPLOYER001"]) {
      const life = new lcModule.MissionLifecycle(lcMission("PLANNED"));
      assert.throws(() => life.transition("APPROVED", "run", { actor }), /human USR/);
      assert.equal(life.mission.STATUS, "PLANNED");
      assert.equal(life.audit.length, 0);
    }
    const life = new lcModule.MissionLifecycle(lcMission("PLANNED"));
    life.transition("APPROVED", "run", { actor: LC_HUMAN });
    assert.equal(life.mission.STATUS, "APPROVED");
    assert.equal(life.mission.APPROVED_BY, LC_HUMAN);
  });

  it("AC-08 never reports COMPLETE without human closure and accepted work", () => {
    const work = "WORK-AAAAAAAAAA";
    const attempts: [Record<string, unknown>, lcModule.MissionGateContext][] = [
      [{ WORK_IDS: [work] }, { actor: "BUNTY", workOrderStatuses: { [work]: "ACCEPTED" } }],
      [{ WORK_IDS: [work] }, { actor: LC_HUMAN }],
      [{ WORK_IDS: [work] }, { actor: LC_HUMAN, workOrderStatuses: { [work]: "HUMAN_REVIEW_REQUIRED" } }],
      [{ WORK_IDS: [] }, { actor: LC_HUMAN, workOrderStatuses: {} }],
    ];
    for (const [extra, context] of attempts) {
      const life = new lcModule.MissionLifecycle(lcMission("HUMAN_APPROVAL", extra));
      assert.throws(() => life.transition("COMPLETE", "done", context));
      assert.equal(life.mission.STATUS, "HUMAN_APPROVAL");
      assert.equal(life.audit.length, 0);
    }
    const life = new lcModule.MissionLifecycle(lcMission("HUMAN_APPROVAL", { WORK_IDS: [work] }));
    life.transition("COMPLETE", "done", { actor: LC_HUMAN, workOrderStatuses: { [work]: "ACCEPTED" } });
    assert.equal(life.mission.STATUS, "COMPLETE");
    assert.equal(life.mission.CLOSED_BY, LC_HUMAN);
  });

  it("AC-09 rejects a checkpoint from another project", () => {
    const life = new lcModule.MissionLifecycle(lcMission("RUNNING"));
    const cp = life.checkpoint("pause", "BUNTY");
    const foreign = { ...cp, PROJECT_ID: "PRJ-BBBBBBBBBB" };
    const foreignState = { ...cp, STATE: { ...cp.STATE, PROJECT_ID: "PRJ-BBBBBBBBBB" } } as unknown as typeof cp;
    assert.throws(() => life.resume(foreign, "continue", LC_HUMAN), /PROJECT_ID/);
    assert.throws(() => life.resume(foreignState, "continue", LC_HUMAN), /PROJECT_ID/);
    assert.equal(life.mission.STATUS, "CHECKPOINTED");
    assert.equal(life.audit.length, 1);
    life.resume(cp, "continue", LC_HUMAN);
    assert.equal(life.mission.STATUS, "RUNNING");
  });

  it("AC-10 requires a blocker for BLOCKED and an incident for FAILED", () => {
    const running = () => new lcModule.MissionLifecycle(lcMission("RUNNING"));
    assert.throws(() => running().transition("BLOCKED", "fix it", {}), /blocker/);
    assert.throws(() => running().transition("BLOCKED", "fix it", { blocker: "   " }), /blocker/);
    assert.throws(() => running().transition("BLOCKED", "  ", { blocker: "disk full" }), /NEXT_ACTION/);
    const blocked = running();
    blocked.transition("BLOCKED", "free disk space", { blocker: "disk full" });
    assert.equal(blocked.mission.STATUS, "BLOCKED");
    assert.equal(blocked.mission.NEXT_ACTION, "free disk space");
    assert.ok(blocked.mission.EVIDENCE.includes("BLOCKER: disk full"));
    assert.throws(() => running().transition("FAILED", "review", {}), /incident/);
    assert.throws(() => running().transition("FAILED", "review", { incidentId: "nope" }), /incident/);
    const failed = running();
    failed.transition("FAILED", "review", { incidentId: "INC-AAAAAAAAAA" });
    assert.equal(failed.mission.STATUS, "FAILED");
    assert.deepEqual([...failed.mission.INCIDENT_IDS], ["INC-AAAAAAAAAA"]);
  });
});
import { createHash } from "node:crypto";
import { createBuntyId } from "../packages/contracts/src/ids.js";
import { createMission, MISSION_STATUSES, MISSION_TRANSITIONS, type Mission, type MissionStatus } from "../services/self-development/src/phase5/mission-contract.js";
import { applyMissionTransition, checkpointMission, resumeMission, type MissionCheckpoint } from "../services/self-development/src/phase5/capabilities/mission-lifecycle.js";

const hex = (seed: string) => createHash("sha256").update(seed).digest("hex");
const projectId = createBuntyId("PRJ", hex("project"));

function baseMission(registryHash = "r1"): Mission {
  return {
    ...createMission({
      projectId,
      runtimeProjectId: projectId,
      capabilityId: "CAP-MSN-002",
      backlogId: "BL-1",
      goal: "Mission lifecycle with checkpoint and resume",
      why: "Resume long missions without losing evidence",
      priority: "MEDIUM",
      risk: "LOW",
      dependencies: [],
      expectedScope: ["services/self-development/src/phase5/capabilities/mission-lifecycle.ts"],
      executionPath: "SELF_DEV_ENGINE",
      registryHash,
      createdAt: "2025-01-01T00:00:00.000Z",
    }),
    WORK_IDS: [createBuntyId("WORK", hex("work"))],
    RUN_IDS: [createBuntyId("RUN", hex("run"))],
    INCIDENT_IDS: [createBuntyId("INC", hex("inc"))],
    EVIDENCE: ["artifacts/a.json", "artifacts/b.json"],
  };
}
const at = (status: MissionStatus, mission = baseMission()): Mission => ({ ...mission, STATUS: status });

describe("CAP-MSN-002 mission lifecycle", () => {
  it("AC-01 applies every documented legal mission transition", () => {
    const documented: readonly (readonly [MissionStatus, MissionStatus])[] = [
      ["DRAFT", "PLANNED"], ["PLANNED", "APPROVED"], ["APPROVED", "RUNNING"], ["RUNNING", "CHECKPOINTED"], ["CHECKPOINTED", "RUNNING"],
      ["RUNNING", "VERIFYING"], ["VERIFYING", "REVIEW"], ["REVIEW", "HUMAN_APPROVAL"], ["HUMAN_APPROVAL", "COMPLETE"], ["BLOCKED", "PLANNED"],
      ["RUNNING", "BLOCKED"], ["RUNNING", "FAILED"], ["VERIFYING", "FAILED"], ["REVIEW", "BLOCKED"], ["HUMAN_APPROVAL", "BLOCKED"], ["BLOCKED", "CANCELLED"], ["DRAFT", "CANCELLED"],
    ];
    for (const [from, to] of documented) assert.equal(applyMissionTransition(at(from), to, "next").STATUS, to, `${from} -> ${to}`);
    for (const from of MISSION_STATUSES) for (const to of MISSION_TRANSITIONS[from]) assert.equal(applyMissionTransition(at(from), to, "next").STATUS, to);
  });

  it("AC-02 rejects undocumented transitions and exits from terminal states", () => {
    for (const from of MISSION_STATUSES) {
      for (const to of MISSION_STATUSES) {
        if (MISSION_TRANSITIONS[from].includes(to)) continue;
        const mission = at(from);
        const before = JSON.stringify(mission);
        assert.throws(() => applyMissionTransition(mission, to, "next"), /cannot move/, `${from} -> ${to}`);
        assert.equal(JSON.stringify(mission), before);
      }
    }
    for (const terminal of ["COMPLETE", "FAILED", "CANCELLED"] as const) for (const to of MISSION_STATUSES) assert.throws(() => applyMissionTransition(at(terminal), to, "next"));
    assert.throws(() => applyMissionTransition(at("BLOCKED"), "RUNNING", "next"));
  });

  it("AC-03 checkpointing a running mission persists its full state", () => {
    const running = at("RUNNING");
    const { mission, checkpoint } = checkpointMission(running, "checkpointed");
    assert.equal(mission.STATUS, "CHECKPOINTED");
    assert.equal(running.STATUS, "RUNNING");
    assert.deepEqual(checkpoint.STATE, mission);
    assert.deepEqual(checkpoint.WORK_IDS, running.WORK_IDS);
    assert.deepEqual(checkpoint.RUN_IDS, running.RUN_IDS);
    assert.deepEqual(checkpoint.INCIDENT_IDS, running.INCIDENT_IDS);
    assert.deepEqual(checkpoint.EVIDENCE, running.EVIDENCE);
    assert.deepEqual(JSON.parse(JSON.stringify(checkpoint)), checkpoint);
    assert.throws(() => checkpointMission(at("APPROVED"), "x"), /RUNNING/);
  });

  it("AC-04 resumes from a reloaded checkpoint without losing evidence", () => {
    const running = at("RUNNING");
    const { mission, checkpoint } = checkpointMission(running, "checkpointed");
    const reloaded = JSON.parse(JSON.stringify(checkpoint)) as MissionCheckpoint;
    const resumed = resumeMission(mission, reloaded, "resumed");
    assert.equal(resumed.STATUS, "RUNNING");
    assert.deepEqual(resumed.WORK_IDS, running.WORK_IDS);
    assert.deepEqual(resumed.RUN_IDS, running.RUN_IDS);
    assert.deepEqual(resumed.INCIDENT_IDS, running.INCIDENT_IDS);
    assert.deepEqual(resumed.EVIDENCE, running.EVIDENCE);
  });

  it("AC-05 keeps mission identity immutable across transitions and resume", () => {
    const running = at("RUNNING");
    const identity = (m: Mission) => [m.MISSION_ID, m.PROJECT_ID, m.CAPABILITY_ID];
    const moved = applyMissionTransition(running, "VERIFYING", "next");
    assert.deepEqual(identity(moved), identity(running));
    const { mission, checkpoint } = checkpointMission(running, "cp");
    assert.deepEqual(identity(mission), identity(running));
    assert.deepEqual(identity(resumeMission(mission, checkpoint, "r")), identity(running));
    const other = baseMission("r2");
    assert.notEqual(other.MISSION_ID, running.MISSION_ID);
    const otherCheckpointed = checkpointMission(at("RUNNING", other), "cp").mission;
    assert.throws(() => resumeMission(otherCheckpointed, checkpoint, "r"), /MISSION_ID/);
    const forged = { ...JSON.parse(JSON.stringify(checkpoint)), MISSION_ID: other.MISSION_ID } as MissionCheckpoint;
    assert.throws(() => resumeMission(mission, forged, "r"), /MISSION_ID/);
  });
});
