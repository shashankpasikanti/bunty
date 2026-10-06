export function statusText(status: string): string {
  return status.replaceAll("_", " ");
}

export function toneForStatus(status: string): string {
  if (/PASS|PASSED|HEALTHY|VERIFIED|ADMITTED|GRANTED|RECORDED|WRITTEN|ACTIVE|ALLOWED|AUTHORIZED/i.test(status)) return "green";
  if (/FAIL|FAILED|CORRUPT|DENIED|ERROR|CRITICAL|REVOKED|CANCELLED/i.test(status)) return "red";
  if (/DEGRADED|SHADOW|PENDING|REQUESTED|CREATED|WAITING|NOT_STARTED/i.test(status)) return "orange";
  if (/DISABLED|NONE|EMPTY|NOT_CONFIGURED|NOT_AVAILABLE|UNAVAILABLE/i.test(status)) return "neutral";
  return "blue";
}
