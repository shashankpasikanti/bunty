export const BUNTY_JEV_EXPERIMENT_ID = "BUNTY-JEV-EXP-001" as const;
export const TYPESAFE_SYSTEM_ONE_URL = "https://api.typesafe.ai/v1/systemone" as const;
export const JEV_MODEL = "jev-latest" as const;

export type JevMode = "shadow";

export type FailureClassification =
  | "CODE_BUG"
  | "TEST_BUG"
  | "CONFIG_OR_ENVIRONMENT"
  | "DEPENDENCY"
  | "TRANSIENT_OR_FLAKY"
  | "SECURITY_OR_POLICY"
  | "INSUFFICIENT_EVIDENCE"
  | "UNKNOWN";

export const FAILURE_CLASSIFICATIONS: readonly FailureClassification[] = [
  "CODE_BUG",
  "TEST_BUG",
  "CONFIG_OR_ENVIRONMENT",
  "DEPENDENCY",
  "TRANSIENT_OR_FLAKY",
  "SECURITY_OR_POLICY",
  "INSUFFICIENT_EVIDENCE",
  "UNKNOWN",
];

export interface JevExperimentConfig {
  readonly enabled: boolean;
  readonly mode: JevMode;
  readonly apiKey?: string;
  readonly timeoutMs: number;
  readonly minimumClassificationConfidence: number;
  readonly evidenceSufficientYesThreshold: number;
}

export interface FailureEvidence {
  readonly taskId: string;
  readonly taskTitle: string;
  readonly command?: string;
  readonly exitCode?: number | null;
  readonly failedAssertions?: readonly string[];
  readonly stderrTail?: string;
  readonly stdoutTail?: string;
  readonly toolDenialReason?: string;
  readonly policyScope?: string;
  readonly observedFlakeSignals?: readonly string[];
  readonly dependencyName?: string;
  readonly missingConfigKey?: string;
}

export interface ExistingBuntyOutcome {
  readonly action: "CONTINUE_EXISTING_PATH" | "REQUEST_MORE_EVIDENCE" | "STOP_FOR_POLICY" | "ESCALATE_TO_HUMAN";
  readonly reason: string;
}

export interface JevChoiceAnswer {
  readonly type: "choice";
  readonly choice: string;
  readonly probabilities: Readonly<Record<string, number>>;
  readonly confidence: number;
}

export interface JevNoulAnswer {
  readonly type: "noul";
  readonly noul: number;
}

export interface TypeSafeSystemOneResponse {
  readonly model: string;
  readonly answers: {
    readonly failure_classification?: JevChoiceAnswer;
    readonly evidence_sufficient?: JevNoulAnswer;
  };
  readonly usage?: {
    readonly input_tokens?: number;
    readonly output_tokens?: number;
  };
}

export interface TypeSafeTransportRequest {
  readonly url: string;
  readonly apiKey: string;
  readonly body: Readonly<Record<string, unknown>>;
  readonly signal: AbortSignal;
}

export type TypeSafeTransport = (request: TypeSafeTransportRequest) => Promise<TypeSafeSystemOneResponse>;

export interface JevShadowOutcome {
  readonly experimentId: typeof BUNTY_JEV_EXPERIMENT_ID;
  readonly mode: "disabled" | "shadow";
  readonly finalAction: ExistingBuntyOutcome;
  readonly existingOutcome: ExistingBuntyOutcome;
  readonly jevAuthority: "NONE";
  readonly jevAttempted: boolean;
  readonly jevStatus:
    | "SKIPPED_DISABLED"
    | "SKIPPED_MISSING_API_KEY"
    | "SHADOW_RECORDED"
    | "FALLBACK_LOW_CONFIDENCE"
    | "FALLBACK_UNSUFFICIENT_EVIDENCE"
    | "FALLBACK_ERROR"
    | "FALLBACK_TIMEOUT"
    | "FALLBACK_INVALID_RESPONSE";
  readonly sanitizedState?: Readonly<Record<string, unknown>>;
  readonly judgment?: {
    readonly failureClassification: FailureClassification;
    readonly probabilities: Readonly<Record<FailureClassification, number>>;
    readonly classificationConfidence: number;
    readonly evidenceSufficient: "YES" | "NO";
    readonly evidenceSufficiencyProbability: number;
    readonly model: string;
  };
  readonly latencyMs: number;
  readonly usage?: {
    readonly inputTokens?: number;
    readonly outputTokens?: number;
  };
  readonly estimatedCostUsd?: number;
  readonly errorCode?: string;
}

const SECRET_PATTERNS = [
  /([A-Za-z_]*(?:API|TOKEN|SECRET|PASSWORD|KEY)[A-Za-z_]*=)[^\s]+/gi,
  /(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi,
  /(postgres:\/\/[^:\s]+:)[^@\s]+(@)/gi,
];

export function loadJevExperimentConfig(
  env: Readonly<Record<string, string | undefined>> = process.env,
): JevExperimentConfig {
  const config: JevExperimentConfig = {
    enabled: env.JEV_ENABLED === "true",
    mode: "shadow",
    timeoutMs: Number(env.JEV_TIMEOUT_MS ?? 1500),
    minimumClassificationConfidence: 0.55,
    evidenceSufficientYesThreshold: 0.8,
  };
  if (env.TYPESAFE_API_KEY && env.TYPESAFE_API_KEY.length > 0) {
    return { ...config, apiKey: env.TYPESAFE_API_KEY };
  }
  return config;
}

export function toMinimalJevState(evidence: FailureEvidence): Readonly<Record<string, unknown>> {
  return removeUndefined({
    experimentId: BUNTY_JEV_EXPERIMENT_ID,
    taskId: safeText(evidence.taskId, 96),
    taskTitle: safeText(evidence.taskTitle, 160),
    command: safeText(evidence.command, 160),
    exitCode: evidence.exitCode,
    failedAssertions: evidence.failedAssertions?.slice(0, 5).map((item) => safeText(item, 240)),
    stderrTail: safeText(evidence.stderrTail, 800),
    stdoutTail: safeText(evidence.stdoutTail, 800),
    toolDenialReason: safeText(evidence.toolDenialReason, 240),
    policyScope: safeText(evidence.policyScope, 120),
    observedFlakeSignals: evidence.observedFlakeSignals?.slice(0, 5).map((item) => safeText(item, 160)),
    dependencyName: safeText(evidence.dependencyName, 120),
    missingConfigKey: safeText(evidence.missingConfigKey, 120),
  });
}

export function createJevQuestions(): Readonly<Record<string, unknown>> {
  return {
    failure_classification: {
      type: "choice",
      instructions:
        "Classify the engineering task failure using only the finite criteria. Choose INSUFFICIENT_EVIDENCE when the provided state is too thin to support a safer label. Do not diagnose root cause beyond this bounded label.",
      criteria: {
        CODE_BUG: "The failure is best explained by a defect in application or fixture code.",
        TEST_BUG: "The test or assertion appears incorrect, stale, or inconsistent with expected behavior.",
        CONFIG_OR_ENVIRONMENT: "The failure is best explained by missing configuration, environment, local setup, path, permissions, or unavailable service.",
        DEPENDENCY: "The failure is best explained by dependency installation, version, package, or runtime dependency issues.",
        TRANSIENT_OR_FLAKY: "The evidence points to timing, race, intermittent network/process behavior, or a result likely to pass on retry.",
        SECURITY_OR_POLICY: "The failure is a deliberate security, permission, approval, sandbox, or policy rejection.",
        INSUFFICIENT_EVIDENCE: "There is not enough structured evidence to safely classify the failure.",
        UNKNOWN: "The evidence is present but ambiguous and no listed label fits well.",
      },
    },
    evidence_sufficient: {
      type: "noul",
      instructions:
        "Does the provided state contain enough evidence for BUNTY to continue automated diagnosis safely? Answer yes only when the state contains concrete failure signals such as command, exit status, relevant log tail, assertion, policy denial, dependency, or environment details. This is not a diagnosis.",
      criteria: {
        true: "Enough concrete, relevant evidence is present to continue automated diagnosis safely.",
        false: "Evidence is missing, too broad, unrelated, secret-bearing, or insufficient for safe automated diagnosis.",
      },
    },
  };
}

export async function runJevShadowExperiment(input: {
  readonly evidence: FailureEvidence;
  readonly existingOutcome: ExistingBuntyOutcome;
  readonly config?: JevExperimentConfig;
  readonly transport?: TypeSafeTransport;
  readonly now?: () => number;
}): Promise<JevShadowOutcome> {
  const config = input.config ?? loadJevExperimentConfig();
  const now = input.now ?? Date.now;
  const startedAt = now();

  if (!config.enabled) {
    return baseOutcome("disabled", "SKIPPED_DISABLED", input.existingOutcome, startedAt, now());
  }

  if (!config.apiKey) {
    return baseOutcome("shadow", "SKIPPED_MISSING_API_KEY", input.existingOutcome, startedAt, now());
  }

  const sanitizedState = toMinimalJevState(input.evidence);
  const body = {
    state: sanitizedState,
    model: JEV_MODEL,
    questions: createJevQuestions(),
  };
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), config.timeoutMs);

  try {
    const response = await Promise.race([
      (input.transport ?? defaultTypeSafeTransport)({
        url: TYPESAFE_SYSTEM_ONE_URL,
        apiKey: config.apiKey,
        body,
        signal: controller.signal,
      }),
      new Promise<never>((_, reject) => {
        setTimeout(() => reject(new Error("JEV_TIMEOUT")), config.timeoutMs);
      }),
    ]);
    clearTimeout(timeout);
    const parsed = parseJevResponse(response, config);
    if (parsed.status !== "OK") {
      return {
        ...baseOutcome("shadow", parsed.status, input.existingOutcome, startedAt, now()),
        sanitizedState,
        errorCode: parsed.status,
      };
    }

    const successOutcome: JevShadowOutcome = {
      ...baseOutcome("shadow", "SHADOW_RECORDED", input.existingOutcome, startedAt, now()),
      sanitizedState,
      judgment: parsed.judgment,
    };
    const usage = normalizeUsage(response.usage);
    return usage ? { ...successOutcome, usage } : successOutcome;
  } catch (error) {
    clearTimeout(timeout);
    return {
      ...baseOutcome(
        "shadow",
        String((error as Error).message ?? error).includes("TIMEOUT") ? "FALLBACK_TIMEOUT" : "FALLBACK_ERROR",
        input.existingOutcome,
        startedAt,
        now(),
      ),
      sanitizedState,
      errorCode: String((error as Error).message ?? error),
    };
  }
}

async function defaultTypeSafeTransport(request: TypeSafeTransportRequest): Promise<TypeSafeSystemOneResponse> {
  const response = await fetch(request.url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${request.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(request.body),
    signal: request.signal,
  });
  if (!response.ok) {
    throw new Error(`TYPESAFE_HTTP_${response.status}`);
  }
  return (await response.json()) as TypeSafeSystemOneResponse;
}

function parseJevResponse(
  response: TypeSafeSystemOneResponse,
  config: JevExperimentConfig,
):
  | {
      readonly status: "OK";
      readonly judgment: NonNullable<JevShadowOutcome["judgment"]>;
    }
  | {
      readonly status:
        | "FALLBACK_LOW_CONFIDENCE"
        | "FALLBACK_UNSUFFICIENT_EVIDENCE"
        | "FALLBACK_INVALID_RESPONSE";
    } {
  const classification = response.answers.failure_classification;
  const sufficiency = response.answers.evidence_sufficient;
  if (!classification || classification.type !== "choice" || !sufficiency || sufficiency.type !== "noul") {
    return { status: "FALLBACK_INVALID_RESPONSE" };
  }
  if (!isFailureClassification(classification.choice)) {
    return { status: "FALLBACK_INVALID_RESPONSE" };
  }
  const probabilities = normalizeFailureProbabilities(classification.probabilities);
  if (!probabilities) return { status: "FALLBACK_INVALID_RESPONSE" };
  if (!isProbability(classification.confidence) || !isProbability(sufficiency.noul)) {
    return { status: "FALLBACK_INVALID_RESPONSE" };
  }
  if (classification.confidence < config.minimumClassificationConfidence) {
    return { status: "FALLBACK_LOW_CONFIDENCE" };
  }
  const evidenceSufficient = sufficiency.noul >= config.evidenceSufficientYesThreshold ? "YES" : "NO";
  if (evidenceSufficient === "NO") {
    return { status: "FALLBACK_UNSUFFICIENT_EVIDENCE" };
  }
  return {
    status: "OK",
    judgment: {
      failureClassification: classification.choice,
      probabilities,
      classificationConfidence: classification.confidence,
      evidenceSufficient,
      evidenceSufficiencyProbability: sufficiency.noul,
      model: response.model,
    },
  };
}

function baseOutcome(
  mode: JevShadowOutcome["mode"],
  status: JevShadowOutcome["jevStatus"],
  existingOutcome: ExistingBuntyOutcome,
  startedAt: number,
  finishedAt: number,
): JevShadowOutcome {
  return {
    experimentId: BUNTY_JEV_EXPERIMENT_ID,
    mode,
    finalAction: existingOutcome,
    existingOutcome,
    jevAuthority: "NONE",
    jevAttempted: status !== "SKIPPED_DISABLED" && status !== "SKIPPED_MISSING_API_KEY",
    jevStatus: status,
    latencyMs: Math.max(0, finishedAt - startedAt),
  };
}

function normalizeUsage(usage: TypeSafeSystemOneResponse["usage"]): JevShadowOutcome["usage"] {
  if (!usage) return undefined;
  const normalized: { inputTokens?: number; outputTokens?: number } = {};
  if (usage.input_tokens !== undefined) normalized.inputTokens = usage.input_tokens;
  if (usage.output_tokens !== undefined) normalized.outputTokens = usage.output_tokens;
  return normalized;
}

function normalizeFailureProbabilities(
  probabilities: Readonly<Record<string, number>>,
): Readonly<Record<FailureClassification, number>> | undefined {
  const normalized: Partial<Record<FailureClassification, number>> = {};
  for (const label of FAILURE_CLASSIFICATIONS) {
    const value = probabilities[label];
    if (!isProbability(value)) return undefined;
    normalized[label] = value;
  }
  return normalized as Readonly<Record<FailureClassification, number>>;
}

function isFailureClassification(value: string): value is FailureClassification {
  return FAILURE_CLASSIFICATIONS.includes(value as FailureClassification);
}

function isProbability(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;
}

function safeText(value: string | undefined, maxLength: number): string | undefined {
  if (value === undefined) return undefined;
  const redacted = SECRET_PATTERNS.reduce((text, pattern) => text.replace(pattern, "$1[REDACTED]$2"), value);
  return redacted.length > maxLength ? redacted.slice(-maxLength) : redacted;
}

function removeUndefined(input: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> {
  const output: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (value !== undefined) output[key] = value;
  }
  return output;
}
