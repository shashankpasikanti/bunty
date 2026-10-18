import { existsSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { loadDotEnvFile, mergeEnv, type EnvMap } from "./env-loader.js";

export interface ModelMessage {
  readonly role: "user" | "assistant";
  readonly content: string;
}

export interface ModelCompletionRequest {
  readonly system: string;
  readonly messages: readonly ModelMessage[];
  readonly maxTokens: number;
  readonly responseFormat: "json" | "text";
}

export interface ModelUsage {
  readonly inputTokens?: number;
  readonly outputTokens?: number;
}

export interface ModelCompletion {
  readonly text: string;
  readonly usage: ModelUsage;
  readonly costUsd?: number;
  readonly latencyMs: number;
  readonly provider: string;
  readonly model: string;
  /** Provider finish reason when reported; "length" means the reply was cut off at maxTokens. */
  readonly finishReason?: string;
}

export interface ModelAdapter {
  readonly provider: string;
  readonly model: string;
  complete(request: ModelCompletionRequest): Promise<ModelCompletion>;
}

export type ModelFetch = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
  text(): Promise<string>;
}>;

export interface OpenRouterAdapterConfig {
  readonly apiKey: string;
  readonly model: string;
  readonly baseUrl?: string;
  readonly timeoutMs?: number;
  readonly fetchImpl?: ModelFetch;
}

export const allowedCodingModels = ["openai/gpt-4.1", "openai/gpt-5.1"] as const;
export const defaultCodingModel = "openai/gpt-4.1";

function resolveCodingModel(env: EnvMap): string {
  const configured = env.BUNTY_CODING_MODEL?.trim();
  const model = configured || defaultCodingModel;
  if (!(allowedCodingModels as readonly string[]).includes(model)) {
    throw new Error(`Unsupported BUNTY_CODING_MODEL: ${model}. Use openai/gpt-4.1 or openai/gpt-5.1.`);
  }
  return model;
}

export class OpenRouterAdapter implements ModelAdapter {
  readonly provider = "openrouter";
  readonly model: string;
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: ModelFetch;

  constructor(config: OpenRouterAdapterConfig) {
    if (!config.apiKey) throw new Error("OpenRouter API key is not configured.");
    this.apiKey = config.apiKey;
    this.model = config.model;
    this.baseUrl = config.baseUrl ?? "https://openrouter.ai/api/v1";
    this.timeoutMs = config.timeoutMs ?? 120_000;
    this.fetchImpl = config.fetchImpl ?? (globalThis.fetch as unknown as ModelFetch);
  }

  async complete(request: ModelCompletionRequest): Promise<ModelCompletion> {
    const started = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
          "X-Title": "BUNTY Engineering Executor",
        },
        body: JSON.stringify({
          model: this.model,
          max_tokens: request.maxTokens,
          temperature: 0,
          usage: { include: true },
          ...(request.responseFormat === "json" ? { response_format: { type: "json_object" } } : {}),
          messages: [{ role: "system", content: request.system }, ...request.messages],
        }),
        signal: controller.signal,
      });
      if (!response.ok) {
        const body = (await response.text()).slice(0, 300);
        throw new Error(`Model provider returned HTTP ${response.status}: ${redactProviderText(body)}`);
      }
      const payload = (await response.json()) as {
        choices?: { message?: { content?: string }; finish_reason?: string }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
        model?: string;
      };
      const text = payload.choices?.[0]?.message?.content;
      if (typeof text !== "string") throw new Error("Model provider returned no completion text.");
      const finishReason = payload.choices?.[0]?.finish_reason;
      return {
        text,
        ...(typeof finishReason === "string" ? { finishReason } : {}),
        usage: {
          ...(typeof payload.usage?.prompt_tokens === "number" ? { inputTokens: payload.usage.prompt_tokens } : {}),
          ...(typeof payload.usage?.completion_tokens === "number" ? { outputTokens: payload.usage.completion_tokens } : {}),
        },
        ...(typeof payload.usage?.cost === "number" ? { costUsd: payload.usage.cost } : {}),
        latencyMs: Date.now() - started,
        provider: this.provider,
        model: payload.model ?? this.model,
      };
    } finally {
      clearTimeout(timer);
    }
  }
}

export interface ScriptedReply {
  readonly text: string;
  readonly finishReason?: string;
  readonly outputTokens?: number;
}

export type ScriptedResponse = string | ScriptedReply | ((request: ModelCompletionRequest, call: number) => string | ScriptedReply);

export class ScriptedModelAdapter implements ModelAdapter {
  readonly provider = "scripted";
  readonly model = "scripted-test-model";
  readonly requests: ModelCompletionRequest[] = [];
  private calls = 0;

  constructor(private readonly responses: readonly ScriptedResponse[]) {}

  async complete(request: ModelCompletionRequest): Promise<ModelCompletion> {
    this.requests.push(request);
    const response = this.responses[Math.min(this.calls, this.responses.length - 1)];
    const call = this.calls;
    this.calls += 1;
    if (response === undefined) throw new Error("Scripted model has no responses.");
    const produced = typeof response === "function" ? response(request, call) : response;
    const reply: ScriptedReply = typeof produced === "string" ? { text: produced } : produced;
    return { text: reply.text, usage: { inputTokens: 100, outputTokens: reply.outputTokens ?? 50 }, costUsd: 0, latencyMs: 1, provider: this.provider, model: this.model, ...(reply.finishReason ? { finishReason: reply.finishReason } : {}) };
  }
}

export function loadModelEnv(root = process.cwd(), base: EnvMap = process.env): EnvMap {
  const rootEnv = loadDotEnvFile(resolve(root, ".env"));
  const extraFiles = (base.BUNTY_ENV_FILES ?? rootEnv.BUNTY_ENV_FILES ?? "")
    .split(/[;\n]/)
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => (isAbsolute(item) ? item : resolve(root, item)))
    .filter((item) => existsSync(item));
  return mergeEnv(...extraFiles.map((file) => loadDotEnvFile(file)), rootEnv, base);
}

export function createCodingModelAdapter(env: EnvMap): ModelAdapter {
  const apiKey = env.OPENROUTER_API_KEY;
  if (!apiKey) throw new Error("No approved coding model provider is configured (OPENROUTER_API_KEY missing).");
  return new OpenRouterAdapter({ apiKey, model: resolveCodingModel(env) });
}

function redactProviderText(text: string): string {
  return text.replace(/sk-[A-Za-z0-9_-]{10,}/g, "[REDACTED]").replace(/Bearer\s+\S+/gi, "Bearer [REDACTED]");
}
