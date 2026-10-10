import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CAPABILITY_REGISTRY_PATH, CapabilityRegistryRuntime, validateCapabilityRegistry } from "../services/self-development/src/phase5/capabilities/capability-registry-runtime.js";

const GOOD = [
  { CAPABILITY_ID: "CAP-GAP", STATUS: "PARTIAL", VERIFICATION_LEVEL: "L2" },
  { CAPABILITY_ID: "CAP-GAP-001", PARENT_ID: "CAP-GAP", STATUS: "PROVEN", VERIFICATION_LEVEL: "L4", EVIDENCE: ["docs/evidence/one.md", "tests/one.test.ts"] },
  { CAPABILITY_ID: "CAP-BARE", STATUS: "PLANNED", VERIFICATION_LEVEL: "L0" },
];

function fixtureRoot(capabilities: unknown): { readonly root: string; readonly file: string } {
  const root = mkdtempSync(join(tmpdir(), "bunty-cap-registry-"));
  const file = join(root, CAPABILITY_REGISTRY_PATH);
  mkdirSync(join(root, "docs", "roadmap"), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ capabilities }, null, 2)}\n`);
  return { root, file };
}

describe("capability registry runtime", () => {
  it("AC-01 loads the canonical capability registry without modifying it", () => {
    const { root, file } = fixtureRoot(GOOD);
    const before = readFileSync(file);
    const runtime = CapabilityRegistryRuntime.load(root);
    assert.equal(runtime.valid, true);
    assert.deepEqual(runtime.issues, []);
    assert.deepEqual(runtime.list().map((item) => item.id), ["CAP-GAP", "CAP-GAP-001", "CAP-BARE"]);
    assert.ok(readFileSync(file).equals(before));
  });

  it("AC-02 validates registry identity state verification and evidence fields", () => {
    assert.deepEqual(validateCapabilityRegistry(GOOD), []);
    assert.ok(validateCapabilityRegistry([{ CAPABILITY_ID: "bad id", STATUS: "PLANNED", VERIFICATION_LEVEL: "L0" }]).some((issue) => issue.includes("CAPABILITY_ID")));
    assert.ok(validateCapabilityRegistry([GOOD[0], GOOD[0]]).some((issue) => issue.includes("duplicated")));
    assert.ok(validateCapabilityRegistry([{ CAPABILITY_ID: "CAP-X", PARENT_ID: "CAP-MISSING", STATUS: "PLANNED", VERIFICATION_LEVEL: "L0" }]).some((issue) => issue.includes("PARENT_ID")));
    assert.ok(validateCapabilityRegistry([{ CAPABILITY_ID: "CAP-X", STATUS: "", VERIFICATION_LEVEL: "L0" }]).some((issue) => issue.includes("STATUS")));
    assert.ok(validateCapabilityRegistry([{ CAPABILITY_ID: "CAP-X", STATUS: "WEIRD", VERIFICATION_LEVEL: "L0" }], { statuses: ["PLANNED"] }).some((issue) => issue.includes("STATUS")));
    assert.ok(validateCapabilityRegistry([{ CAPABILITY_ID: "CAP-X", STATUS: "PLANNED" }]).some((issue) => issue.includes("VERIFICATION_LEVEL")));
    assert.ok(validateCapabilityRegistry([{ CAPABILITY_ID: "CAP-X", STATUS: "PLANNED", VERIFICATION_LEVEL: "L0", EVIDENCE: [""] }]).some((issue) => issue.includes("EVIDENCE")));
    assert.ok(validateCapabilityRegistry("nope").length > 0);
    const { root } = fixtureRoot([{ CAPABILITY_ID: "CAP-X", PARENT_ID: "CAP-MISSING", STATUS: "PLANNED", VERIFICATION_LEVEL: "L0" }]);
    const invalid = CapabilityRegistryRuntime.load(root);
    assert.equal(invalid.valid, false);
    assert.ok(invalid.issues.length > 0);
    assert.deepEqual(invalid.list(), []);
    assert.equal(invalid.get("CAP-X"), undefined);
  });

  it("AC-03 queries a capability by ID with its recorded registry state", () => {
    const { root } = fixtureRoot(GOOD);
    const found = CapabilityRegistryRuntime.load(root).get("CAP-GAP-001");
    assert.ok(found);
    assert.equal(found.id, "CAP-GAP-001");
    assert.equal(found.parent, "CAP-GAP");
    assert.equal(found.status, "PROVEN");
    assert.equal(found.verificationLevel, "L4");
    assert.deepEqual(found.evidence, ["docs/evidence/one.md", "tests/one.test.ts"]);
  });

  it("AC-04 does not invent missing capability state or evidence", () => {
    const { root } = fixtureRoot(GOOD);
    const runtime = CapabilityRegistryRuntime.load(root);
    const bare = runtime.get("CAP-BARE");
    assert.ok(bare);
    assert.equal(bare.parent, null);
    assert.equal(bare.evidence, null);
    assert.equal("EVIDENCE" in bare.record, false);
    assert.equal("PARENT_ID" in bare.record, false);
    assert.equal(runtime.get("CAP-UNKNOWN"), undefined);
    (bare.record as Record<string, unknown>).STATUS = "TAMPERED";
    assert.equal(runtime.get("CAP-BARE")?.status, "PLANNED");
  });
});
