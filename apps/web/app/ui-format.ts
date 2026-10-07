export function statusText(status: string): string {
  return status.replaceAll("_", " ");
}

const terminalStatuses = new Set(["VERIFIED", "FAILED", "PARTIAL", "NO_DEFECT_FOUND", "EXECUTION_NOT_IMPLEMENTED", "BUDGET_EXHAUSTED", "REQUIRES_REVIEW", "NEEDS_CLARIFICATION", "DUPLICATE", "INTERRUPTED", "CANCELLED"]);

export function isTerminalStatus(status: string): boolean {
  return terminalStatuses.has(status);
}

export function toneForStatus(status: string): string {
  if (/^SKIPPED$/i.test(status)) return "neutral";
  if (/NO_DEFECT_FOUND/i.test(status)) return "green";
  if (/^DUPLICATE$/i.test(status)) return "blue";
  if (/PARTIAL|BUDGET_EXHAUSTED|REQUIRES_REVIEW|NEEDS_CLARIFICATION|INTERRUPTED|NOT_IMPLEMENTED|INCONCLUSIVE|HYPOTHESIS/i.test(status)) return "orange";
  if (/PASS|PASSED|HEALTHY|VERIFIED|ADMITTED|GRANTED|RECORDED|WRITTEN|ACTIVE|ALLOWED|AUTHORIZED|SUPPORTED_BY_EVIDENCE/i.test(status)) return "green";
  if (/FAIL|FAILED|CORRUPT|DENIED|ERROR|CRITICAL|REVOKED|CANCELLED|REJECTED/i.test(status)) return "red";
  if (/DEGRADED|SHADOW|PENDING|REQUESTED|CREATED|WAITING|NOT_STARTED/i.test(status)) return "orange";
  if (/DISABLED|NONE|EMPTY|NOT_CONFIGURED|NOT_AVAILABLE|UNAVAILABLE/i.test(status)) return "neutral";
  return "blue";
}
