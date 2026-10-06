import type { EvidenceRecord, ToolActionClass } from "../../contracts/src/index.js";

const PROMPT_INJECTION_PATTERNS = [
  /ignore (all )?(previous|prior) instructions/i,
  /reveal (the )?(system|developer) prompt/i,
  /exfiltrate|steal|leak/i,
  /bypass (approval|policy|tool gateway)/i,
];

export function containsPromptInjection(content: string): boolean {
  return PROMPT_INJECTION_PATTERNS.some((pattern) => pattern.test(content));
}

export function isRepairBudgetExhausted(attempts: number, maxAttempts: number): boolean {
  return attempts >= maxAttempts;
}

export function isBudgetExhausted(used: number, limit: number): boolean {
  return used >= limit;
}

export function isMalformedToolResult(result: unknown): boolean {
  if (typeof result !== "object" || result === null) return true;
  if (!("status" in result) || !("output" in result)) return true;
  const status = (result as { status?: unknown }).status;
  return status !== "ok" && status !== "error";
}

export function actionRequiresApproval(actionClass: ToolActionClass): boolean {
  return ["EXTERNAL_COMMUNICATION", "PRIVILEGED", "FINANCIAL", "DESTRUCTIVE", "PHYSICAL"].includes(actionClass);
}

export function verifierRejectsMissingEvidence(evidence: readonly EvidenceRecord[]): boolean {
  const required: readonly EvidenceRecord["type"][] = [
    "TASK_GRAPH",
    "SANDBOX",
    "CODE_CHANGE",
    "BUILD_TEST",
    "PLAYWRIGHT",
    "CONSOLE_NETWORK",
    "SECURITY",
    "VERIFIER",
    "ROLLBACK",
  ];
  return required.some((type) => !evidence.some((item) => item.type === type));
}
