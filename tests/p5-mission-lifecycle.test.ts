import { describe, it } from "node:test";
import assert from "node:assert/strict";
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
