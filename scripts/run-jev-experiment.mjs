import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  jevExperimentEvaluationSet,
  loadDotEnvFile,
  loadJevExperimentConfig,
  mergeEnv,
  runJevShadowExperiment,
  summarizeEnvPresence,
} from "../dist/intelligence/models/src/index.js";

const artifactDir = join(process.cwd(), "artifacts", "experiments", "BUNTY-JEV-EXP-001");
const artifactPath = join(artifactDir, "live-shadow-result.json");
const env = mergeEnv(loadDotEnvFile(".env"), process.env);
const config = {
  ...loadJevExperimentConfig(env),
  enabled: Boolean(env.TYPESAFE_API_KEY),
  mode: "shadow",
};

const existingOutcome = {
  action: "CONTINUE_EXISTING_PATH",
  reason: "BUNTY baseline policy remains authoritative during Jev shadow evaluation.",
};

const evaluationCase = jevExperimentEvaluationSet[0];
if (!evaluationCase) {
  throw new Error("BUNTY-JEV-EXP-001 evaluation set is empty.");
}

const outcome = await runJevShadowExperiment({
  evidence: evaluationCase.evidence,
  existingOutcome,
  config,
});

const report = {
  status: outcome.jevStatus,
  envPresence: summarizeEnvPresence(env),
  evaluationCase: {
    id: evaluationCase.id,
    expectedLabel: evaluationCase.expectedLabel,
    expectedEvidenceSufficient: evaluationCase.expectedEvidenceSufficient,
  },
  outcome: {
    experimentId: outcome.experimentId,
    mode: outcome.mode,
    jevAuthority: outcome.jevAuthority,
    jevAttempted: outcome.jevAttempted,
    jevStatus: outcome.jevStatus,
    finalAction: outcome.finalAction,
    judgment: outcome.judgment,
    latencyMs: outcome.latencyMs,
    usage: outcome.usage,
    estimatedCostUsd: outcome.estimatedCostUsd,
    errorCode: outcome.errorCode,
  },
};

await mkdir(artifactDir, { recursive: true });
await writeFile(artifactPath, JSON.stringify(report, null, 2), "utf8");

console.log(`BUNTY-JEV-EXP-001 status: ${outcome.jevStatus}`);
console.log(`TypeSafe key: ${report.envPresence.TYPESAFE_API_KEY}`);
console.log(`OpenRouter key: ${report.envPresence.OPENROUTER_API_KEY}`);
console.log(`Jev authority: ${outcome.jevAuthority}`);
console.log(`Latency ms: ${outcome.latencyMs}`);
console.log(`Evidence written: ${artifactPath}`);
