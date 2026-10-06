import type { EnvMap } from "../../../intelligence/models/src/env-loader.js";
import type { ModelCompletion } from "../../../intelligence/models/src/model-adapter.js";
import type { BudgetSnapshot } from "./types.js";

export interface BudgetLimits {
  readonly maxModelCalls: number;
  readonly maxRetries: number;
  readonly maxRuntimeMs: number;
}

export const defaultBudgetLimits: BudgetLimits = { maxModelCalls: 12, maxRetries: 2, maxRuntimeMs: 10 * 60 * 1000 };

export class BudgetExhaustedError extends Error {
  constructor(readonly limit: string) {
    super(`Mission budget exhausted: ${limit}.`);
    this.name = "BudgetExhaustedError";
  }
}

export function budgetLimitsFromEnv(env: EnvMap): BudgetLimits {
  return {
    maxModelCalls: positiveInt(env.BUNTY_EXECUTOR_MAX_MODEL_CALLS, defaultBudgetLimits.maxModelCalls),
    maxRetries: positiveInt(env.BUNTY_EXECUTOR_MAX_RETRIES, defaultBudgetLimits.maxRetries, true),
    maxRuntimeMs: positiveInt(env.BUNTY_EXECUTOR_MAX_RUNTIME_MS, defaultBudgetLimits.maxRuntimeMs),
  };
}

export class MissionBudget {
  private modelCalls = 0;
  private inputTokens: number | undefined;
  private outputTokens: number | undefined;
  private costUsd: number | undefined;
  private retries = 0;
  private exhausted: string | undefined;
  private readonly startedAt: number;

  constructor(readonly limits: BudgetLimits = defaultBudgetLimits, private readonly now: () => number = Date.now) {
    this.startedAt = now();
  }

  checkRuntime(): void {
    if (this.now() - this.startedAt > this.limits.maxRuntimeMs) this.exhaust(`max runtime ${this.limits.maxRuntimeMs} ms`);
  }

  beforeModelCall(): void {
    this.checkRuntime();
    if (this.modelCalls >= this.limits.maxModelCalls) this.exhaust(`max model calls ${this.limits.maxModelCalls}`);
  }

  recordModelCall(completion: Pick<ModelCompletion, "usage" | "costUsd">): void {
    this.modelCalls += 1;
    if (completion.usage.inputTokens !== undefined) this.inputTokens = (this.inputTokens ?? 0) + completion.usage.inputTokens;
    if (completion.usage.outputTokens !== undefined) this.outputTokens = (this.outputTokens ?? 0) + completion.usage.outputTokens;
    if (completion.costUsd !== undefined) this.costUsd = (this.costUsd ?? 0) + completion.costUsd;
  }

  recordFailedModelCall(): void {
    this.modelCalls += 1;
  }

  beforeRetry(): void {
    this.checkRuntime();
    if (this.retries >= this.limits.maxRetries) this.exhaust(`max retries ${this.limits.maxRetries}`);
    this.retries += 1;
  }

  snapshot(): BudgetSnapshot {
    return {
      modelCalls: this.modelCalls,
      ...(this.inputTokens !== undefined ? { inputTokens: this.inputTokens } : {}),
      ...(this.outputTokens !== undefined ? { outputTokens: this.outputTokens } : {}),
      ...(this.costUsd !== undefined ? { costUsd: Number(this.costUsd.toFixed(6)) } : {}),
      elapsedMs: this.now() - this.startedAt,
      retries: this.retries,
      limits: this.limits,
      ...(this.exhausted ? { exhausted: this.exhausted } : {}),
    };
  }

  private exhaust(limit: string): never {
    this.exhausted = limit;
    throw new BudgetExhaustedError(limit);
  }
}

function positiveInt(value: string | undefined, fallback: number, allowZero = false): number {
  if (value === undefined) return fallback;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < (allowZero ? 0 : 1)) return fallback;
  return parsed;
}
