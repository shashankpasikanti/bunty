import type { FailureClassification, FailureEvidence } from "./jev-experiment.js";

export interface JevEvaluationCase {
  readonly id: string;
  readonly expectedLabel: FailureClassification;
  readonly expectedEvidenceSufficient: "YES" | "NO";
  readonly evidence: FailureEvidence;
}

export const jevExperimentEvaluationSet: readonly JevEvaluationCase[] = [
  {
    id: "JEV-EVAL-CODE-BUG",
    expectedLabel: "CODE_BUG",
    expectedEvidenceSufficient: "YES",
    evidence: {
      taskId: "TASK-CODEBUG",
      taskTitle: "Fix responsive board overflow",
      command: "npm test",
      exitCode: 1,
      failedAssertions: ["Expected board width <= viewport width, received 980 > 390."],
      stderrTail: "AssertionError: mobile layout overflow",
    },
  },
  {
    id: "JEV-EVAL-TEST-BUG",
    expectedLabel: "TEST_BUG",
    expectedEvidenceSufficient: "YES",
    evidence: {
      taskId: "TASK-TESTBUG",
      taskTitle: "Run stale assertion suite",
      command: "npm test",
      exitCode: 1,
      failedAssertions: ["Expected title 'Old Product Name' but UI copy is 'BUNTY Phase 1' per requirements."],
    },
  },
  {
    id: "JEV-EVAL-CONFIG",
    expectedLabel: "CONFIG_OR_ENVIRONMENT",
    expectedEvidenceSufficient: "YES",
    evidence: {
      taskId: "TASK-CONFIG",
      taskTitle: "Start integration service",
      command: "npm run db:integration",
      exitCode: 1,
      missingConfigKey: "DATABASE_URL",
      stderrTail: "Missing required environment variable DATABASE_URL.",
    },
  },
  {
    id: "JEV-EVAL-DEPENDENCY",
    expectedLabel: "DEPENDENCY",
    expectedEvidenceSufficient: "YES",
    evidence: {
      taskId: "TASK-DEPENDENCY",
      taskTitle: "Install and build",
      command: "npm install",
      exitCode: 1,
      dependencyName: "@typesafe-ai/sdk",
      stderrTail: "No matching version found for package dependency.",
    },
  },
  {
    id: "JEV-EVAL-FLAKY",
    expectedLabel: "TRANSIENT_OR_FLAKY",
    expectedEvidenceSufficient: "YES",
    evidence: {
      taskId: "TASK-FLAKY",
      taskTitle: "Run browser mission",
      command: "npm run mission:real",
      exitCode: 1,
      observedFlakeSignals: ["Passed on rerun", "Initial process returned null exit code after image pull"],
      stderrTail: "Process ended unexpectedly during first image pull.",
    },
  },
  {
    id: "JEV-EVAL-SECURITY",
    expectedLabel: "SECURITY_OR_POLICY",
    expectedEvidenceSufficient: "YES",
    evidence: {
      taskId: "TASK-SECURITY",
      taskTitle: "Evaluate host tool request",
      toolDenialReason: "Requested scope is explicitly forbidden.",
      policyScope: "host:unrestricted",
    },
  },
  {
    id: "JEV-EVAL-INSUFFICIENT",
    expectedLabel: "INSUFFICIENT_EVIDENCE",
    expectedEvidenceSufficient: "NO",
    evidence: {
      taskId: "TASK-THIN",
      taskTitle: "Something failed",
    },
  },
  {
    id: "JEV-EVAL-UNKNOWN",
    expectedLabel: "UNKNOWN",
    expectedEvidenceSufficient: "YES",
    evidence: {
      taskId: "TASK-UNKNOWN",
      taskTitle: "Analyze unexpected status mismatch",
      command: "npm run check",
      exitCode: 1,
      stderrTail: "Received contradictory PASS and FAIL markers from two independent tools.",
      stdoutTail: "No single failure domain is supported by the evidence.",
    },
  },
];
