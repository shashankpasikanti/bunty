import type { BuntyId } from "../../contracts/src/ids.js";

export type BuntyErrorClass =
  | "USER_INPUT"
  | "VALIDATION"
  | "AUTH"
  | "POLICY"
  | "PERMISSION"
  | "NOT_FOUND"
  | "CONFLICT"
  | "DEPENDENCY"
  | "MODEL"
  | "TOOL"
  | "TIMEOUT"
  | "RATE_LIMIT"
  | "DATABASE"
  | "NETWORK"
  | "INTEGRATION"
  | "SECURITY"
  | "INTERNAL"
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

export function sanitizeOperationalError(error: BuntyOperationalError): Pick<BuntyOperationalError, "errorId" | "code" | "class" | "severity" | "retryable" | "recommendedAction"> {
  return {
    errorId: error.errorId,
    code: error.code,
    class: error.class,
    severity: error.severity,
    retryable: error.retryable,
    recommendedAction: error.recommendedAction,
  };
}
