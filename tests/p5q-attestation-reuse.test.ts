import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { attestationOutcome, attestationReuseDecision, type AttestationReuseContext } from "../services/self-development/src/attestation-reuse.js";
import type { AttestationCheck, AttestationIssue, BaselineAttestation, RevisionFacts } from "../services/self-development/src/baseline-attestation.js";

const S = "2c4151c27351ef5d1371a3ca3566fc7652bda4a0";
const TREE = "5c4412aaec91cd30101f07496353abb23867092c";
const IMAGE = "sha256:a3233198f898ebb8d0daa68ff7f70fa456cadaf7af419973cc92dd39a4f93169";
const identity = { isolation: "DOCKER_SANDBOX", image: "bunty-executor-node22:1", imageId: IMAGE, nodeVersion: "v22.23.3" } as const;
const gate: AttestationReuseContext = { revision: S, treeSha: TREE, expectedTests: 622, identity, gateStartedAt: "2026-10-09T07:38:21.351Z", now: "2026-10-09T07:49:22.000Z" };
const facts = { revision: S, treeSha: TREE, packageJsonSha256: "a".repeat(64), packageLockSha256: "b".repeat(64), testFiles: [], manifest: {} } as unknown as RevisionFacts;

function attestation(overrides: Record<string, unknown> = {}): BaselineAttestation {
  const shards = Array.from({ length: 3 }, (_, index) => ({ source: `dist/tests/shard-${index}.test.js` }));
  return {
    schema: 1,
    attestationId: "ATTEST-2C4151C27351-04F6B332",
    projectId: "PRJ-PHASE1000",
    revision: S,
    treeSha: TREE,
    manifestSha256: "c".repeat(64),
    packageJsonSha256: "a".repeat(64),
    packageLockSha256: "b".repeat(64),
    sandbox: identity,
    operator: "USR-SHASHANK001",
    startedAt: "2026-10-09T07:03:15.533Z",
    finishedAt: "2026-10-09T07:21:03.336Z",
    preflight: { status: "OK", stage: "ATTEST", checkedAt: "2026-10-09T07:03:15.000Z", readings: {}, thresholds: {}, issues: [] },
    commands: [],
    shards,
    totals: { tests: 622, pass: 621, fail: 0, shards: 3 },
    status: "PASS",
    failures: [],
    bodySha256: "66a7767d056e3d44885f8f111647842897bbe6c2a51f5d90b2a6c08aebda3078",
    ...overrides,
  } as unknown as BaselineAttestation;
}

const valid = (overrides: Record<string, unknown> = {}): AttestationCheck => ({ valid: true, issues: [], attestation: attestation(overrides), facts });
const issue = (code: AttestationIssue): AttestationCheck => ({ valid: false, issues: [{ code, detail: code }], attestation: attestation(), facts });
const reused = (check: AttestationCheck, context: AttestationReuseContext = gate) => attestationReuseDecision(check, context).reuse;

describe("p5q exact-HEAD attestation reuse evidence (V3 gate fallback)", () => {
  it("allows reuse only with every piece of compatibility evidence present and matching", () => {
    const decision = attestationReuseDecision(valid(), gate);
    assert.equal(decision.reuse, true);
    if (!decision.reuse) return;
    assert.equal(decision.attestationId, "ATTEST-2C4151C27351-04F6B332");
    assert.equal(decision.revision, S);
    assert.equal(decision.ageMs, Date.parse(gate.now) - Date.parse("2026-10-09T07:21:03.336Z"));
    assert.match(decision.integrity, /^VERIFIED: body sha256 66a7767d/);
    assert.match(decision.integrity, /622 tests in 3 shards, DOCKER_SANDBOX image sha256:a3233198/);
  });

  it("refuses when no attestation exists", () => {
    assert.deepEqual(attestationReuseDecision({ valid: false, issues: [{ code: "ATTESTATION_MISSING", detail: `no attestation for PRJ-PHASE1000 at ${S}` }] }, gate), { reuse: false, reason: `no attestation for PRJ-PHASE1000 at ${S}` });
  });

  it("refuses an attestation that failed any verification check", () => {
    const codes: AttestationIssue[] = ["UNKNOWN_SCHEMA", "BODY_HASH_MISMATCH", "REVISION_MISMATCH", "TREE_MISMATCH", "MANIFEST_MISMATCH", "PACKAGE_JSON_MISMATCH", "PACKAGE_LOCK_MISMATCH", "SHARDS_INCOMPLETE", "SHARD_FAILED", "NOT_PASSED", "IMAGE_MISMATCH", "NODE_VERSION_MISMATCH", "NOT_LEDGERED", "LEDGER_INVALID", "ISOLATION_MISMATCH"];
    for (const code of codes) {
      const decision = attestationReuseDecision(issue(code), gate);
      assert.equal(decision.reuse, false, code);
      assert.match(decision.reason, new RegExp(code), code);
    }
    assert.equal(reused({ valid: true, issues: [{ code: "NOT_LEDGERED", detail: "x" }], attestation: attestation(), facts }), false, "issues always win over a valid flag");
  });

  it("refuses another revision, a symbolic revision, another tree or a schema mismatch", () => {
    assert.equal(reused(valid({ revision: "b661fd2f3e896b5080be6a076cf583fda7ea00e7" })), false);
    assert.equal(reused(valid(), { ...gate, revision: "HEAD" }), false);
    assert.equal(reused(valid({ treeSha: "f".repeat(40) })), false);
    assert.equal(reused(valid(), { ...gate, treeSha: "f".repeat(40) }), false);
    assert.equal(reused(valid({ schema: 2 })), false);
  });

  it("refuses when compatibility evidence is unavailable", () => {
    const missing: [string, AttestationCheck, AttestationReuseContext][] = [
      ["facts", { valid: true, issues: [], attestation: attestation() }, gate],
      ["tree", valid(), { ...gate, treeSha: "" }],
      ["manifest", valid({ manifestSha256: "" }), gate],
      ["expected tests", valid(), { ...gate, expectedTests: 0 }],
      ["image digest", valid({ sandbox: { ...identity, imageId: undefined } }), gate],
      ["current image digest", valid(), { ...gate, identity: { ...identity, imageId: undefined } } as unknown as AttestationReuseContext],
      ["preflight", valid({ preflight: undefined }), gate],
      ["gate time", valid(), { ...gate, gateStartedAt: "" }],
    ];
    for (const [label, check, context] of missing) {
      const decision = attestationReuseDecision(check, context);
      assert.equal(decision.reuse, false, label);
      assert.match(decision.reason, /^compatibility evidence unavailable/, label);
    }
  });

  it("refuses a different test count, Docker sandbox or package files, and a blocked attestation preflight", () => {
    assert.equal(reused(valid(), { ...gate, expectedTests: 623 }), false);
    assert.equal(reused(valid({ sandbox: { ...identity, imageId: "sha256:other" } })), false);
    assert.equal(reused(valid({ sandbox: { ...identity, nodeVersion: "v24.14.1" } })), false);
    assert.equal(reused(valid({ sandbox: { ...identity, isolation: "LOCAL_PROCESS" } }), { ...gate, identity: { ...identity, isolation: "LOCAL_PROCESS" } } as unknown as AttestationReuseContext), false);
    assert.equal(reused(valid({ packageLockSha256: "d".repeat(64) })), false);
    assert.equal(reused(valid({ preflight: { status: "ENVIRONMENT_RESOURCE_BLOCKED" } })), false);
  });

  it("refuses a failed, partial or empty attestation, or one that finished after the gate started", () => {
    assert.equal(reused(valid({ status: "FAIL" })), false);
    assert.equal(reused(valid({ failures: ["shard 3 failed"] })), false);
    assert.equal(reused(valid({ totals: { tests: 622, pass: 620, fail: 1, shards: 3 } })), false);
    assert.equal(reused(valid({ totals: { tests: 0, pass: 0, fail: 0, shards: 3 } }), { ...gate, expectedTests: 1 }), false);
    assert.equal(reused(valid({ totals: { tests: 622, pass: 621, fail: 0, shards: 4 } })), false);
    assert.equal(reused(valid({ finishedAt: "2026-10-09T07:40:00.000Z" })), false);
  });
});

describe("p5q attestation outcome: FRESH first, reuse only after a resource block", () => {
  const allowed = attestationReuseDecision(valid(), gate);
  const refused = attestationReuseDecision(issue("TREE_MISMATCH"), gate);

  it("a fresh attestation that passed is PASS FRESH, even when reuse would be allowed", () => {
    assert.deepEqual(attestationOutcome({ preflightStatus: "OK", freshExit: 0, freshValid: true, reuse: allowed }), { result: "PASS", mode: "FRESH", safeReuseAllowed: false, reason: "fresh attestation passed" });
  });

  it("a fresh attestation that ran and failed is FAIL and is never replaced by an older attestation", () => {
    for (const [freshExit, freshValid] of [[1, true], [0, false], [1, false], [null, false]] as const) {
      const outcome = attestationOutcome({ preflightStatus: "OK", freshExit, freshValid, reuse: allowed });
      assert.equal(outcome.result, "FAIL", `exit ${freshExit} valid ${freshValid}`);
      assert.equal(outcome.mode, "FRESH");
      assert.equal(outcome.safeReuseAllowed, false);
    }
  });

  it("a resource block falls back to reuse only when the reuse evidence is complete", () => {
    assert.equal(attestationOutcome({ preflightStatus: "ENVIRONMENT_RESOURCE_BLOCKED", reuse: allowed }).result, "PASS_REUSED");
    assert.equal(attestationOutcome({ preflightStatus: "OK", freshExit: 3, freshValid: true, reuse: allowed }).mode, "REUSED_EXACT_HEAD");
    const blocked = attestationOutcome({ preflightStatus: "ENVIRONMENT_RESOURCE_BLOCKED", reuse: refused });
    assert.equal(blocked.result, "FAIL");
    assert.equal(blocked.safeReuseAllowed, false);
    assert.match(blocked.reason, /reuse refused/);
    assert.equal(attestationOutcome({ preflightStatus: "ENVIRONMENT_RESOURCE_BLOCKED" }).result, "FAIL");
  });
});
