import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { attestationReuseDecision } from "../services/self-development/src/attestation-reuse.js";
import type { AttestationCheck, AttestationIssue, BaselineAttestation } from "../services/self-development/src/baseline-attestation.js";

const S = "2c4151c27351ef5d1371a3ca3566fc7652bda4a0";
const gate = { revision: S, gateStartedAt: "2026-10-09T07:38:21.351Z", now: "2026-10-09T07:49:22.000Z" };

function attestation(overrides: Partial<BaselineAttestation> = {}): BaselineAttestation {
  const shards = Array.from({ length: 3 }, (_, index) => ({ source: `dist/tests/shard-${index}.test.js` }));
  return {
    schema: 1,
    attestationId: "ATTEST-2C4151C27351-04F6B332",
    projectId: "PRJ-PHASE1000",
    revision: S,
    treeSha: "5c4412aaec91cd30101f07496353abb23867092c",
    manifestSha256: "m".repeat(64),
    packageJsonSha256: "p".repeat(64),
    packageLockSha256: "l".repeat(64),
    sandbox: { isolation: "DOCKER_SANDBOX", image: "bunty-executor-node22:1", imageId: "sha256:a3233198", nodeVersion: "v22.23.3" },
    operator: "USR-SHASHANK001",
    startedAt: "2026-10-09T07:03:15.533Z",
    finishedAt: "2026-10-09T07:21:03.336Z",
    commands: [],
    shards,
    totals: { tests: 622, pass: 621, fail: 0, shards: 3 },
    status: "PASS",
    failures: [],
    bodySha256: "66a7767d056e3d44885f8f111647842897bbe6c2a51f5d90b2a6c08aebda3078",
    ...overrides,
  } as unknown as BaselineAttestation;
}

const valid = (overrides: Partial<BaselineAttestation> = {}): AttestationCheck => ({ valid: true, issues: [], attestation: attestation(overrides) });
const issue = (code: AttestationIssue): AttestationCheck => ({ valid: false, issues: [{ code, detail: code }], attestation: attestation() });

describe("p5q exact-HEAD attestation reuse (V3 gate)", () => {
  it("reuses a verified exact-HEAD attestation that finished before the gate started", () => {
    const decision = attestationReuseDecision(valid(), gate);
    assert.equal(decision.reuse, true);
    if (!decision.reuse) return;
    assert.equal(decision.attestationId, "ATTEST-2C4151C27351-04F6B332");
    assert.equal(decision.revision, S);
    assert.equal(decision.ageMs, Date.parse(gate.now) - Date.parse("2026-10-09T07:21:03.336Z"));
    assert.match(decision.integrity, /^VERIFIED: body sha256 66a7767d/);
    assert.match(decision.integrity, /DOCKER_SANDBOX image sha256:a3233198, node v22\.23\.3/);
  });

  it("attests fresh when no attestation exists", () => {
    const decision = attestationReuseDecision({ valid: false, issues: [{ code: "ATTESTATION_MISSING", detail: `no attestation for PRJ-PHASE1000 at ${S}` }] }, gate);
    assert.deepEqual(decision, { reuse: false, reason: `no attestation for PRJ-PHASE1000 at ${S}` });
  });

  it("never reuses an attestation that failed any verification check", () => {
    const codes: AttestationIssue[] = ["BODY_HASH_MISMATCH", "REVISION_MISMATCH", "TREE_MISMATCH", "MANIFEST_MISMATCH", "PACKAGE_JSON_MISMATCH", "SHARDS_INCOMPLETE", "SHARD_FAILED", "NOT_PASSED", "IMAGE_MISMATCH", "NODE_VERSION_MISMATCH", "NOT_LEDGERED", "LEDGER_INVALID", "ISOLATION_MISMATCH"];
    for (const code of codes) {
      const decision = attestationReuseDecision(issue(code), gate);
      assert.equal(decision.reuse, false, code);
      assert.match(decision.reason, new RegExp(code), code);
    }
    assert.equal(attestationReuseDecision({ valid: true, issues: [{ code: "NOT_LEDGERED", detail: "x" }], attestation: attestation() }, gate).reuse, false, "issues always win over a valid flag");
  });

  it("never reuses an attestation of another revision", () => {
    assert.equal(attestationReuseDecision(valid({ revision: "b661fd2f3e896b5080be6a076cf583fda7ea00e7" }), gate).reuse, false);
    assert.equal(attestationReuseDecision(valid(), { ...gate, revision: "HEAD" }).reuse, false, "only a resolved commit, never a symbolic revision");
  });

  it("never reuses a failed, partial or empty attestation", () => {
    assert.equal(attestationReuseDecision(valid({ status: "FAIL" }), gate).reuse, false);
    assert.equal(attestationReuseDecision(valid({ failures: ["shard 3 failed"] }), gate).reuse, false);
    assert.equal(attestationReuseDecision(valid({ totals: { tests: 622, pass: 620, fail: 1, shards: 3 } }), gate).reuse, false);
    assert.equal(attestationReuseDecision(valid({ totals: { tests: 0, pass: 0, fail: 0, shards: 3 } }), gate).reuse, false);
    assert.equal(attestationReuseDecision(valid({ totals: { tests: 622, pass: 621, fail: 0, shards: 4 } }), gate).reuse, false);
  });

  it("never reuses an attestation that finished after the gate started or has an unreadable time", () => {
    assert.equal(attestationReuseDecision(valid({ finishedAt: "2026-10-09T07:40:00.000Z" }), gate).reuse, false);
    assert.equal(attestationReuseDecision(valid({ finishedAt: "not a time" }), gate).reuse, false);
    assert.equal(attestationReuseDecision(valid(), { ...gate, gateStartedAt: "" }).reuse, false);
  });
});
