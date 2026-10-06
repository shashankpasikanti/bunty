import assert from "node:assert/strict";
import test from "node:test";
import { ModelRegistry } from "../intelligence/models/src/index.js";
import {
  FAILURE_CLASSIFICATIONS,
  BUNTY_JEV_EXPERIMENT_ID,
  createJevQuestions,
  jevExperimentEvaluationSet,
  loadDotEnvFile,
  loadJevExperimentConfig,
  mergeEnv,
  runJevShadowExperiment,
  summarizeEnvPresence,
  toMinimalJevState,
  type ExistingBuntyOutcome,
  type FailureClassification,
  type TypeSafeSystemOneResponse,
  type TypeSafeTransport,
} from "../intelligence/models/src/index.js";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const existingOutcome: ExistingBuntyOutcome = {
  action: "CONTINUE_EXISTING_PATH",
  reason: "BUNTY baseline policy remains authoritative.",
};

function response(label: FailureClassification, confidence = 0.82, noul = 0.91): TypeSafeSystemOneResponse {
  const probabilities = Object.fromEntries(FAILURE_CLASSIFICATIONS.map((item) => [item, item === label ? 0.86 : 0.02]));
  return {
    model: "jev-1.13.0",
    answers: {
      failure_classification: {
        type: "choice",
        choice: label,
        probabilities,
        confidence,
      },
      evidence_sufficient: {
        type: "noul",
        noul,
      },
    },
    usage: {
      input_tokens: 240,
      output_tokens: 24,
    },
  };
}

test("jev disabled: skips Jev and preserves existing BUNTY action", async () => {
  const outcome = await runJevShadowExperiment({
    evidence: jevExperimentEvaluationSet[0]!.evidence,
    existingOutcome,
    config: {
      enabled: false,
      mode: "shadow",
      timeoutMs: 20,
      minimumClassificationConfidence: 0.55,
      evidenceSufficientYesThreshold: 0.8,
    },
  });
  assert.equal(outcome.experimentId, BUNTY_JEV_EXPERIMENT_ID);
  assert.equal(outcome.jevStatus, "SKIPPED_DISABLED");
  assert.equal(outcome.jevAttempted, false);
  assert.equal(outcome.jevAuthority, "NONE");
  assert.deepEqual(outcome.finalAction, existingOutcome);
});

test("jev shadow mode: records successful typed judgments without changing final action", async () => {
  let capturedBody: Readonly<Record<string, unknown>> | undefined;
  const transport: TypeSafeTransport = async (request) => {
    capturedBody = request.body;
    assert.equal(request.apiKey, "local-test-key");
    return response("CODE_BUG");
  };

  const outcome = await runJevShadowExperiment({
    evidence: jevExperimentEvaluationSet[0]!.evidence,
    existingOutcome,
    config: {
      enabled: true,
      mode: "shadow",
      apiKey: "local-test-key",
      timeoutMs: 100,
      minimumClassificationConfidence: 0.55,
      evidenceSufficientYesThreshold: 0.8,
    },
    transport,
  });

  assert.equal(outcome.jevStatus, "SHADOW_RECORDED");
  assert.equal(outcome.judgment?.failureClassification, "CODE_BUG");
  assert.equal(outcome.judgment?.evidenceSufficient, "YES");
  assert.equal(outcome.usage?.inputTokens, 240);
  assert.deepEqual(outcome.finalAction, existingOutcome);
  assert.equal((capturedBody?.questions as Record<string, unknown>).failure_classification !== undefined, true);
});

test("jev low confidence: falls back to existing BUNTY behaviour", async () => {
  const outcome = await runJevShadowExperiment({
    evidence: jevExperimentEvaluationSet[1]!.evidence,
    existingOutcome,
    config: enabledConfig(),
    transport: async () => response("TEST_BUG", 0.2, 0.9),
  });
  assert.equal(outcome.jevStatus, "FALLBACK_LOW_CONFIDENCE");
  assert.deepEqual(outcome.finalAction, existingOutcome);
});

test("jev insufficient evidence: falls back and does not diagnose", async () => {
  const outcome = await runJevShadowExperiment({
    evidence: jevExperimentEvaluationSet[6]!.evidence,
    existingOutcome,
    config: enabledConfig(),
    transport: async () => response("INSUFFICIENT_EVIDENCE", 0.9, 0.22),
  });
  assert.equal(outcome.jevStatus, "FALLBACK_UNSUFFICIENT_EVIDENCE");
  assert.equal(outcome.judgment, undefined);
  assert.deepEqual(outcome.finalAction, existingOutcome);
});

test("jev api failure: falls back to existing BUNTY behaviour", async () => {
  const outcome = await runJevShadowExperiment({
    evidence: jevExperimentEvaluationSet[2]!.evidence,
    existingOutcome,
    config: enabledConfig(),
    transport: async () => {
      throw new Error("TYPESAFE_HTTP_500");
    },
  });
  assert.equal(outcome.jevStatus, "FALLBACK_ERROR");
  assert.deepEqual(outcome.finalAction, existingOutcome);
});

test("jev timeout: bounded wait falls back safely", async () => {
  const outcome = await runJevShadowExperiment({
    evidence: jevExperimentEvaluationSet[3]!.evidence,
    existingOutcome,
    config: { ...enabledConfig(), timeoutMs: 5 },
    transport: () => new Promise(() => undefined),
  });
  assert.equal(outcome.jevStatus, "FALLBACK_TIMEOUT");
  assert.deepEqual(outcome.finalAction, existingOutcome);
});

test("jev invalid result: rejects invented labels and malformed answers", async () => {
  const outcome = await runJevShadowExperiment({
    evidence: jevExperimentEvaluationSet[4]!.evidence,
    existingOutcome,
    config: enabledConfig(),
    transport: async () => ({
      model: "jev-1.13.0",
      answers: {
        failure_classification: {
          type: "choice",
          choice: "ROOT_CAUSE_STORY",
          probabilities: {},
          confidence: 0.9,
        },
        evidence_sufficient: {
          type: "noul",
          noul: 0.9,
        },
      },
    }),
  });
  assert.equal(outcome.jevStatus, "FALLBACK_INVALID_RESPONSE");
  assert.deepEqual(outcome.finalAction, existingOutcome);
});

test("jev missing api key: enabled shadow mode skips safely", async () => {
  const outcome = await runJevShadowExperiment({
    evidence: jevExperimentEvaluationSet[5]!.evidence,
    existingOutcome,
    config: {
      enabled: true,
      mode: "shadow",
      timeoutMs: 20,
      minimumClassificationConfidence: 0.55,
      evidenceSufficientYesThreshold: 0.8,
    },
  });
  assert.equal(outcome.jevStatus, "SKIPPED_MISSING_API_KEY");
  assert.equal(outcome.jevAttempted, false);
});

test("jev redaction and minimum state: secrets and unrelated source are not sent", () => {
  const state = toMinimalJevState({
    taskId: "TASK-SECRET",
    taskTitle: "Failure with secret-bearing logs",
    command: "npm test",
    stderrTail: "TYPESAFE_API_KEY=secret-value Authorization: Bearer abc.def.ghi postgres://user:pass@localhost/db",
    stdoutTail: "short relevant output",
  });
  const asText = JSON.stringify(state);
  assert.match(asText, /TYPESAFE_API_KEY=\[REDACTED\]/);
  assert.doesNotMatch(asText, /secret-value/);
  assert.doesNotMatch(asText, /abc\.def\.ghi/);
  assert.doesNotMatch(asText, /user:pass@/);
  assert.equal("repositoryFiles" in state, false);
});

test("jev questions use bounded Choice and Noul primitives", () => {
  const questions = createJevQuestions();
  const failure = questions.failure_classification as { type: string; criteria: Record<string, unknown> };
  const sufficiency = questions.evidence_sufficient as { type: string };
  assert.equal(failure.type, "choice");
  assert.deepEqual(Object.keys(failure.criteria), [...FAILURE_CLASSIFICATIONS]);
  assert.equal(sufficiency.type, "noul");
});

test("jev evaluation set covers expected controlled failure classes", () => {
  assert.equal(jevExperimentEvaluationSet.length, 8);
  assert.deepEqual(
    jevExperimentEvaluationSet.map((item) => item.expectedLabel),
    [...FAILURE_CLASSIFICATIONS],
  );
});

test("jev stays in existing provider registry as evaluating optional semantic judgment provider", () => {
  const entry = new ModelRegistry().experimentalJevEntry();
  assert.equal(entry?.provider, "typesafe-jev");
  assert.equal(entry?.lifecycle, "EVALUATING");
  assert.deepEqual(entry?.approvedUses, ["semantic_judgment"]);
  assert.equal(entry?.restrictedUses.includes("workflow_authority"), true);
});

test("jev env defaults keep provider disabled", () => {
  const config = loadJevExperimentConfig({});
  assert.equal(config.enabled, false);
  assert.equal(config.mode, "shadow");
  assert.equal(config.apiKey, undefined);
});

test("jev env loader accepts local alias keys without leaking values", () => {
  const dir = join(process.cwd(), "artifacts", "tests", "jev-env-loader");
  const path = join(dir, ".env");
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(path, "Jev-typesafeai=secret-typesafe\nopenrouter-api-key=secret-openrouter\n", "utf8");

  const env = loadDotEnvFile(path);
  const merged = mergeEnv(env, { JEV_ENABLED: "true" });
  const summary = summarizeEnvPresence(merged);
  const config = loadJevExperimentConfig(merged);

  assert.equal(summary.TYPESAFE_API_KEY, "SET");
  assert.equal(summary.OPENROUTER_API_KEY, "SET");
  assert.equal(config.apiKey, "secret-typesafe");
  assert.equal(config.enabled, true);
});

function enabledConfig() {
  return {
    enabled: true,
    mode: "shadow" as const,
    apiKey: "local-test-key",
    timeoutMs: 30,
    minimumClassificationConfidence: 0.55,
    evidenceSufficientYesThreshold: 0.8,
  };
}
