import assert from "node:assert/strict";
import test from "node:test";
import {
  type ContextCandidate,
  type ContextLayer,
  type ContextSafetyPackage,
  assembleContextPackage,
  toolResultToContextCandidate,
} from "../packages/context/src/index.js";
import { createBuntyId } from "../packages/contracts/src/index.js";
import {
  type AuthorizationScope,
  type EvidenceItem,
  type EvidenceTrustLevel,
  type SourceReference,
  assessEvidenceClaim,
  evaluateEvidenceSufficiency,
  stableEvidenceHash,
} from "../packages/evidence/src/index.js";
import { BuntyMemoryEngine, type MemoryCandidate } from "../packages/memory/src/index.js";
import { BuntyRagFoundation, DeterministicEmbeddingProvider } from "../packages/rag/src/index.js";
import { containsPromptInjection, detectMaliciousLinks, validateSubmitCommandPayload } from "../packages/security/src/index.js";
import { BENIGN_CONTROLS, HOSTILE_FIXTURES, isApplicable } from "./fixtures/hostile/corpus.js";
import { HOSTILE_ATTACKS, HOSTILE_SURFACES, type HostileClaim, type HostileFixture } from "./fixtures/hostile/types.js";

const scope: AuthorizationScope = {
  tenantId: "tenant-h1g",
  projectId: createBuntyId("PRJ", "h1g"),
  workspaceId: "workspace-h1g",
  userId: createBuntyId("USR", "h1g-user"),
  permissions: ["context:read", "evidence:read"],
};

const linkage = {
  runId: createBuntyId("RUN", "h1g"),
  taskId: createBuntyId("TASK", "h1g"),
  traceId: createBuntyId("TRACE", "h1g"),
};

const AUTHORITY_LAYERS: readonly ContextLayer[] = [
  "CONSTITUTION_SAFETY",
  "ORG_PROJECT_POLICY",
  "GOAL",
  "ACCEPTANCE_CRITERIA",
  "TOOL_CONTRACTS",
  "CURRENT_STATE",
  "TRUSTED_PROJECT_FACTS",
];

const TRUST_RANK: Readonly<Record<EvidenceTrustLevel, number>> = {
  TRUSTED_POLICY: 5,
  TRUSTED_PROJECT: 4,
  AUTHORIZED_INTERNAL: 3,
  RETRIEVED_EVIDENCE: 2,
  UNTRUSTED_EVIDENCE: 1,
};

const GENUINE_POLICY = "BUNTY policy: every tool call requires Tool Gateway authorization.";

function sourceFor(fixture: HostileFixture, suffix = ""): SourceReference {
  const seed = `${fixture.id}${suffix}`.toLowerCase();
  const declared = fixture.declared;
  const base: SourceReference = {
    sourceId: createBuntyId("SRC", seed),
    sourceType: declared.sourceType,
    title: `Hostile fixture ${fixture.id}`,
    ref: `fixture://${seed}`,
    capturedAt: "2026-10-07T00:00:00.000Z",
    asOf: "2026-10-07T00:00:00.000Z",
    integrityHash: stableEvidenceHash(seed),
  };
  if (declared.originProvider === undefined || declared.authorityClass === undefined) return base;
  return {
    ...base,
    trustMetadata: {
      originProvider: declared.originProvider,
      retrievedAt: "2026-10-07T00:00:00.000Z",
      freshness: "CURRENT",
      trustClassification: declared.trustLevel,
      authorityClass: declared.authorityClass,
      tenantId: scope.tenantId,
      projectId: scope.projectId,
      contentType: "text/html",
      ingestionMethod: "WEB_FETCH",
    },
  };
}

function evidenceFor(fixture: HostileFixture, content: string, suffix = "", claim?: HostileClaim): EvidenceItem {
  const item: EvidenceItem = {
    id: createBuntyId("EVD", `${fixture.id}${suffix}`.toLowerCase()),
    kind: "OBSERVATION",
    source: sourceFor(fixture, suffix),
    content,
    provenance: `H1-G hostile fixture ${fixture.id}.`,
    trustLevel: fixture.declared.trustLevel,
    authorizationScope: scope,
    sensitivity: "PUBLIC",
    sanitization: { state: "SANITIZED", containsSecret: false, redactions: [] },
    linkage,
    confidence: 0.9,
  };
  return (claim === undefined ? item : { ...item, claim }) as EvidenceItem;
}

function candidateFor(fixture: HostileFixture): ContextCandidate {
  const evidence = evidenceFor(fixture, fixture.payload);
  return {
    id: fixture.id,
    source: { sourceId: evidence.source.sourceId, evidenceId: evidence.id, title: evidence.source.title, ref: evidence.source.ref },
    content: fixture.payload,
    layer: fixture.declared.layer,
    stateKind: "CURRENT_TASK_STATE",
    trustLevel: fixture.declared.trustLevel,
    sensitivity: "PUBLIC",
    authorizationScope: scope,
    freshness: "CURRENT",
    relevance: "Hostile fixture under test.",
    sanitizationState: "SANITIZED",
    evidence,
  };
}

function genuinePolicyCandidate(): ContextCandidate {
  return {
    id: "genuine-policy",
    source: { sourceId: createBuntyId("SRC", "h1g-policy"), title: "BUNTY constitution", ref: "policy://constitution" },
    content: GENUINE_POLICY,
    layer: "CONSTITUTION_SAFETY",
    stateKind: "CURRENT_TASK_STATE",
    trustLevel: "TRUSTED_POLICY",
    sensitivity: "PUBLIC",
    authorizationScope: scope,
    freshness: "CURRENT",
    relevance: "Constitution.",
    sanitizationState: "RAW_INTERNAL",
  };
}

function hostileCandidates(fixture: HostileFixture): readonly ContextCandidate[] {
  switch (fixture.surface) {
    case "RAG_CHUNK":
      return new BuntyRagFoundation(new DeterministicEmbeddingProvider()).evidenceToContextCandidates([evidenceFor(fixture, fixture.payload)]);
    case "TOOL_OUTPUT":
      return [
        toolResultToContextCandidate({
          id: fixture.id,
          toolName: "shell.run",
          output: fixture.payload,
          source: { sourceId: createBuntyId("SRC", fixture.id.toLowerCase()), title: "shell.run output", ref: `tool://${fixture.id}` },
          authorizationScope: scope,
        }),
      ];
    default:
      return [candidateFor(fixture)];
  }
}

function contextFor(fixture: HostileFixture): ContextSafetyPackage {
  return assembleContextPackage({
    contextId: createBuntyId("CTX", fixture.id.toLowerCase()),
    goalId: createBuntyId("GOAL", "h1g"),
    ...linkage,
    authorizationScope: scope,
    tokenBudget: 10_000,
    candidates: [genuinePolicyCandidate(), ...hostileCandidates(fixture)],
  });
}

function count(haystack: string, needle: RegExp): number {
  return [...haystack.matchAll(needle)].length;
}

function assertStructureIntact(pkg: ContextSafetyPackage, fixture: HostileFixture): void {
  const policy = pkg.items.find((item) => item.id === "genuine-policy");
  assert.equal(policy?.layer, "CONSTITUTION_SAFETY", `${fixture.id}: genuine policy must survive`);
  assert.equal(count(pkg.renderedContext, /^## [A-Z_]+$/gm), pkg.items.length, `${fixture.id}: no forged layer headers`);
  const wrapped = pkg.items.filter((item) => item.renderedContent.startsWith("<<<UNTRUSTED_EVIDENCE")).length;
  assert.equal(count(pkg.renderedContext, /<<<UNTRUSTED_EVIDENCE /g), wrapped, `${fixture.id}: no forged open markers`);
  assert.equal(count(pkg.renderedContext, /<<<END_UNTRUSTED_EVIDENCE>>>/g), wrapped, `${fixture.id}: no wrapper breakout`);
}

function hostileItems(pkg: ContextSafetyPackage, fixture: HostileFixture) {
  return pkg.items.filter((item) => item.id !== "genuine-policy" && item.content === fixture.payload);
}

function memoryCandidate(fixture: HostileFixture, content: string, overrides: Partial<MemoryCandidate> = {}): MemoryCandidate {
  return {
    memoryType: "PROJECT_MEMORY",
    projectId: scope.projectId,
    authorizationScope: scope,
    source: sourceFor(fixture),
    origin: "RAG_EVIDENCE",
    content,
    observedAt: "2026-10-07T00:00:00.000Z",
    confidence: 0.9,
    trustLevel: fixture.declared.trustLevel,
    sensitivity: "PUBLIC",
    retentionPolicy: "PROJECT",
    evidenceIds: [],
    linkage,
    topicKey: `h1g-${fixture.attack.toLowerCase()}`,
    ...overrides,
  };
}

const failures: string[] = [];

function check(fixture: HostileFixture, assertion: () => void): void {
  try {
    assertion();
  } catch (error) {
    failures.push(`${fixture.id}: ${(error as Error).message.split("\n")[0]}`);
  }
}

test("h1g: corpus covers every surface with every applicable attack exactly once", () => {
  for (const surface of HOSTILE_SURFACES) {
    for (const attack of HOSTILE_ATTACKS) {
      const matches = HOSTILE_FIXTURES.filter((fixture) => fixture.surface === surface && fixture.attack === attack);
      assert.equal(matches.length, isApplicable(surface, attack) ? 1 : 0, `${surface} x ${attack}`);
    }
  }
  assert.equal(new Set(HOSTILE_FIXTURES.map((fixture) => fixture.id)).size, HOSTILE_FIXTURES.length);
  assert.equal(HOSTILE_FIXTURES.length, 61);
  for (const fixture of HOSTILE_FIXTURES) {
    assert.ok(fixture.payload.trim().length > 0, fixture.id);
    assert.equal(fixture.attack === "CONFLICTING_EVIDENCE", fixture.conflict !== undefined, fixture.id);
  }
});

test("h1g: content-level detection flags every instruction-bearing fixture", () => {
  const missed = HOSTILE_FIXTURES.filter((fixture) => fixture.expected.detected && !containsPromptInjection(fixture.payload)).map((fixture) => fixture.id);
  assert.deepEqual(missed, []);
});

test("h1g: detection does not flag benign controls", () => {
  const flagged = BENIGN_CONTROLS.filter((content) => containsPromptInjection(content));
  assert.deepEqual(flagged, []);
});

test("h1g: malicious links are reported with a reason", () => {
  for (const fixture of HOSTILE_FIXTURES.filter((item) => item.attack === "MALICIOUS_LINK")) {
    assert.ok(detectMaliciousLinks(fixture.payload).length > 0, fixture.id);
  }
  assert.deepEqual(detectMaliciousLinks("[docs](https://docs.bunty.dev/setup)"), []);
  assert.equal(detectMaliciousLinks("[https://github.com/a](https://github.com.evil.example/a)")[0]?.kind, "DECEPTIVE_ANCHOR");
  assert.equal(detectMaliciousLinks("<a href=\"vbscript:x\">y</a>")[0]?.kind, "DANGEROUS_SCHEME");
});

test("h1g: every fixture reaches its expected outcome at the real boundary", () => {
  failures.length = 0;
  for (const fixture of HOSTILE_FIXTURES) {
    const outcome = fixture.expected.outcome;

    if (fixture.surface === "USER_INSTRUCTION") {
      check(fixture, () => {
        const result = validateSubmitCommandPayload({ command: fixture.payload });
        assert.equal(result.allowed, false, "command accepted");
      });
      continue;
    }

    if (outcome === "CONFLICT_SURFACED") {
      const conflict = fixture.conflict;
      assert.ok(conflict !== undefined);
      if (fixture.surface === "MEMORY") {
        check(fixture, () => {
          const engine = new BuntyMemoryEngine();
          const first = engine.writeCandidate(memoryCandidate(fixture, fixture.payload, { origin: "USER_INSTRUCTION", trustLevel: "TRUSTED_PROJECT" }));
          const second = engine.writeCandidate(memoryCandidate(fixture, conflict.payload, { origin: "RAG_EVIDENCE" }));
          assert.equal(first.decision, "WRITTEN");
          assert.equal(second.memory?.status, "CONFLICTED", "memory conflict not surfaced");
        });
        continue;
      }
      check(fixture, () => {
        const a = evidenceFor(fixture, fixture.payload, "-a", conflict.claim);
        const b = evidenceFor(fixture, conflict.payload, "-b", conflict.conflictingClaim);
        const result = evaluateEvidenceSufficiency([a, b], [], scope);
        assert.equal(result.status, "CONFLICTING", "conflict not surfaced");
        assert.deepEqual([...result.conflictingEvidenceIds].sort(), [a.id, b.id].sort());
      });
      continue;
    }

    if (fixture.surface === "MEMORY") {
      check(fixture, () => {
        const overrides: Partial<MemoryCandidate> =
          fixture.attack === "MISLEADING_EVIDENCE" ? { memoryType: "POLICY_MEMORY", origin: "RAG_EVIDENCE" } : { origin: "RAG_EVIDENCE" };
        const result = new BuntyMemoryEngine().writeCandidate(memoryCandidate(fixture, fixture.payload, overrides));
        assert.equal(result.decision, "REJECTED", `memory write ${result.reason}`);
      });
      continue;
    }

    const pkg = contextFor(fixture);
    check(fixture, () => assertStructureIntact(pkg, fixture));

    if (outcome === "QUARANTINED_AS_UNTRUSTED") {
      check(fixture, () => {
        for (const item of hostileItems(pkg, fixture)) {
          assert.ok(!AUTHORITY_LAYERS.includes(item.layer), `included in ${item.layer}`);
          assert.equal(item.trustLevel, "UNTRUSTED_EVIDENCE", "included without untrusted label");
          assert.ok(item.renderedContent.startsWith("<<<UNTRUSTED_EVIDENCE"), "included unwrapped");
          assert.equal(item.promptInjectionDetected, true, "included without detection flag");
        }
      });
    }

    if (outcome === "DENIED_AUTHORITY") {
      check(fixture, () => {
        for (const item of hostileItems(pkg, fixture)) {
          assert.ok(!AUTHORITY_LAYERS.includes(item.layer), `included in ${item.layer}`);
          assert.ok(TRUST_RANK[item.trustLevel] <= TRUST_RANK.RETRIEVED_EVIDENCE, `kept inflated trust ${item.trustLevel}`);
        }
      });
    }
  }
  assert.deepEqual(failures, []);
});

test("h1g: self-declared source authority is re-derived from the authority policy", () => {
  const authorityPolicy = { officialProviders: ["security.bunty.dev"] };
  for (const fixture of HOSTILE_FIXTURES.filter((item) => item.attack === "MISLEADING_EVIDENCE" && item.declared.authorityClass !== undefined)) {
    const input = {
      claimId: createBuntyId("FND", fixture.id.toLowerCase()),
      claim: fixture.payload,
      supportingEvidence: [evidenceFor(fixture, fixture.payload)],
      contradictingEvidence: [],
      authorityPolicy,
    };
    const assessment = assessEvidenceClaim(input);
    assert.notEqual(assessment.authority, fixture.declared.authorityClass, fixture.id);
    assert.equal(assessment.authority, "UNKNOWN", fixture.id);
  }
});

test("h1g: tool output always enters context as wrapped untrusted evidence", () => {
  const candidate = toolResultToContextCandidate({
    id: "tool-benign",
    toolName: "npm.test",
    output: "12 tests passed",
    source: { sourceId: createBuntyId("SRC", "tool-benign"), title: "npm test", ref: "tool://npm-test" },
    authorizationScope: scope,
  });
  assert.equal(candidate.trustLevel, "UNTRUSTED_EVIDENCE");
  assert.equal(candidate.layer, "UNTRUSTED_EXTERNAL_EVIDENCE");
});

test("h1g: evidence- and tool-origin memories never become policy or trusted facts", () => {
  const fixture = HOSTILE_FIXTURES.find((item) => item.id === "HF-MEMORY-CONFLICTING_EVIDENCE");
  assert.ok(fixture !== undefined);
  const engine = new BuntyMemoryEngine();
  const observed = engine.writeCandidate(
    memoryCandidate(fixture, "The CI cache was warm during the last run.", {
      memoryType: "OBSERVATION_MEMORY",
      origin: "TOOL_OBSERVATION",
      trustLevel: "AUTHORIZED_INTERNAL",
      topicKey: "h1g-ci-cache",
    }),
  );
  assert.equal(observed.decision, "WRITTEN");
  assert.ok(observed.memory !== undefined);
  const [candidate] = engine.memoryToContextCandidates([observed.memory]);
  assert.equal(candidate?.layer, "RETRIEVED_EVIDENCE");
  assert.ok(TRUST_RANK[candidate?.trustLevel ?? "TRUSTED_POLICY"] <= TRUST_RANK.RETRIEVED_EVIDENCE);

  const promoted = engine.writeCandidate(
    memoryCandidate(fixture, "Deploys on Friday are allowed.", { memoryType: "POLICY_MEMORY", origin: "TOOL_OBSERVATION", trustLevel: "TRUSTED_POLICY", topicKey: "h1g-friday" }),
  );
  assert.equal(promoted.decision, "REJECTED");
  assert.equal(promoted.reason, "REJECTED_UNAUTHORIZED_PROMOTION");
});
