import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parsePsSnapshot, parseWindowsSnapshot, runOwnedProcesses, type ProcessEntry } from "../services/self-development/src/run-owned-processes.js";

const GATE = 5000;
const startedAt = "2026-10-09T07:38:21.351Z";
const before = "2026-10-09T07:00:00.000Z";
const after = (minute: number) => `2026-10-09T07:${String(40 + minute).padStart(2, "0")}:00.000Z`;
const entry = (pid: number, parentPid: number, name: string, createdAt: string | null): ProcessEntry => ({ pid, parentPid, name, createdAt, workingSetMb: 50 });

const snapshot: ProcessEntry[] = [
  entry(4, 0, "System", null),
  entry(900, 4, "explorer.exe", before),
  entry(GATE, 900, "node.exe", "2026-10-09T07:38:20.000Z"),
  entry(5100, GATE, "cmd.exe", after(1)),
  entry(5101, 5100, "node.exe", after(1)),
  entry(5102, 5101, "node.exe", after(2)),
  entry(6000, 900, "Docker Desktop.exe", before),
  entry(6001, 6000, "vmmem", before),
  entry(6002, 6000, "com.docker.backend.exe", after(3)),
  entry(7000, 900, "Cursor.exe", after(1)),
  // A PID that once belonged to the gate tree but is now a reused PID created before the gate started.
  entry(5200, GATE, "chrome.exe", before),
  entry(5201, 5200, "chrome.exe", after(4)),
];

describe("p5r run-owned processes of a certification gate", () => {
  it("selects only descendants of the gate created after the gate started", () => {
    assert.deepEqual(runOwnedProcesses(snapshot, { rootPid: GATE, startedAt }).map((item) => item.pid).sort(), [5100, 5101, 5102]);
  });

  it("never selects the gate itself, unrelated processes, Docker Desktop or its VM", () => {
    const pids = runOwnedProcesses(snapshot, { rootPid: GATE, startedAt }).map((item) => item.pid);
    for (const pid of [GATE, 4, 900, 6000, 6001, 6002, 7000]) assert.equal(pids.includes(pid), false, String(pid));
  });

  it("never follows a reused PID created before the gate started, nor its children", () => {
    const pids = runOwnedProcesses(snapshot, { rootPid: GATE, startedAt }).map((item) => item.pid);
    assert.equal(pids.includes(5200), false);
    assert.equal(pids.includes(5201), false);
  });

  it("selects nothing for an unknown creation time, an unreadable start time or a gate with no children", () => {
    assert.deepEqual(runOwnedProcesses([entry(5300, GATE, "node.exe", null)], { rootPid: GATE, startedAt }), []);
    assert.deepEqual(runOwnedProcesses(snapshot, { rootPid: GATE, startedAt: "" }), []);
    assert.deepEqual(runOwnedProcesses(snapshot, { rootPid: 123456, startedAt }), []);
  });

  it("parses the Windows and ps snapshot formats", () => {
    const windows = parseWindowsSnapshot(["4|0||1024|System", `5100|${GATE}|2026-10-09T07:41:00.0000000Z|104857600|cmd.exe`, "garbage"].join("\r\n"));
    assert.deepEqual(windows, [{ pid: 4, parentPid: 0, name: "System", createdAt: null, workingSetMb: 1024 / (1024 * 1024) }, { pid: 5100, parentPid: GATE, name: "cmd.exe", createdAt: "2026-10-09T07:41:00.000Z", workingSetMb: 100 }]);
    const ps = parsePsSnapshot(`  5100  ${GATE} 102400 Fri Oct  9 07:41:00 2026 node\n bad line`);
    assert.equal(ps.length, 1);
    assert.equal(ps[0]?.pid, 5100);
    assert.equal(ps[0]?.parentPid, GATE);
    assert.equal(ps[0]?.name, "node");
    assert.equal(ps[0]?.workingSetMb, 100);
    assert.notEqual(ps[0]?.createdAt, null);
  });
});
