import type { BuntyId } from "../../contracts/src/ids.js";

export type BuntyErrorClass =
  | "VALIDATION"
  | "AUTH"
  | "PERMISSION"
  | "NOT_FOUND"
  | "CONFLICT"
  | "DEPENDENCY"
  | "TIMEOUT"
  | "RATE_LIMIT"
  | "DATABASE"
  | "INTEGRATION"
  | "SECURITY"
  | "UNKNOWN";

export interface BuntyOperationalError {
  readonly errorId: BuntyId<"ERR">;
  readonly code: string;
  readonly class: BuntyErrorClass;
  readonly severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  readonly retryable: boolean;
  readonly component: string;
  readonly traceId: BuntyId<"TRACE">;
  readonly recommendedAction: string;
}
