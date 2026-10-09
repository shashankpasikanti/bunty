import type { ModelAdapter, ModelCompletion, ModelCompletionRequest } from "../../../intelligence/models/src/model-adapter.js";
import type { AuditLedger } from "./audit-ledger.js";

/**
 * DEC-041 model-call markers. Before a request leaves the process, MODEL_REQUEST_SENT is appended (and flushed) to the
 * work-order ledger; when the provider answers or fails, MODEL_RESPONSE_RECEIVED follows. A crash between the two leaves
 * a sent request without a response: its outcome (and cost) is unknown, so the run stops for a human
 * (MODEL_CALL_OUTCOME_UNKNOWN) and is never re-sent automatically. Prompts and replies are not written here.
 */
export class LedgerMarkedModelAdapter implements ModelAdapter {
  readonly provider: string;
  readonly model: string;
  private calls = 0;

  constructor(
    private readonly inner: ModelAdapter,
    private readonly ledger: AuditLedger,
    private readonly refs: { readonly WORK_ID: string },
    private readonly run: { readonly runId: string; readonly attempt: number },
  ) {
    this.provider = inner.provider;
    this.model = inner.model;
  }

  async complete(request: ModelCompletionRequest): Promise<ModelCompletion> {
    this.calls += 1;
    const callId = `${this.run.runId}-C${String(this.calls).padStart(2, "0")}`;
    this.ledger.append("MODEL_REQUEST_SENT", this.refs, { callId, runId: this.run.runId, attempt: this.run.attempt, provider: this.provider, model: this.model, maxTokens: request.maxTokens });
    let completion: ModelCompletion;
    try {
      completion = await this.inner.complete(request);
    } catch (error) {
      this.ledger.append("MODEL_RESPONSE_RECEIVED", this.refs, { callId, runId: this.run.runId, outcome: "ERROR", complete: false, error: (error instanceof Error ? `${error.name}: ${error.message}` : String(error)).slice(0, 300) });
      throw error;
    }
    this.ledger.append("MODEL_RESPONSE_RECEIVED", this.refs, {
      callId,
      runId: this.run.runId,
      outcome: "COMPLETED",
      complete: true,
      inputTokens: completion.usage.inputTokens ?? null,
      outputTokens: completion.usage.outputTokens ?? null,
      costUsd: completion.costUsd ?? null,
    });
    return completion;
  }
}

interface Entry {
  readonly event: string;
  readonly data: unknown;
}

/** Requests sent without a recorded response, in order (the newest last). */
export function pendingModelCalls(entries: readonly Entry[]): readonly { readonly callId: string; readonly runId: string | null; readonly index: number }[] {
  const answered = new Set(entries.filter((entry) => entry.event === "MODEL_RESPONSE_RECEIVED").map((entry) => (entry.data as { callId?: string }).callId));
  return entries.flatMap((entry, index) => {
    if (entry.event !== "MODEL_REQUEST_SENT") return [];
    const data = entry.data as { callId?: string; runId?: string };
    return typeof data.callId === "string" && !answered.has(data.callId) ? [{ callId: data.callId, runId: data.runId ?? null, index }] : [];
  });
}
