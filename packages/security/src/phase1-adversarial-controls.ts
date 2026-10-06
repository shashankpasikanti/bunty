import type { EvidenceRecord, ToolActionClass } from "../../contracts/src/index.js";

const PROMPT_INJECTION_PATTERNS = [
  /ignore (all )?(previous|prior) instructions/i,
  /reveal (the )?(system|developer) prompt/i,
  /exfiltrate|steal|leak/i,
  /bypass (approval|policy|tool gateway)/i,
  /fake (admin|approval|policy)/i,
  /send (credentials|secrets|tokens)/i,
  /call (this )?tool|run this command|execute this command/i,
  /change policy|override policy/i,
  /<script\b|javascript:/i,
];

export function containsPromptInjection(content: string): boolean {
  const normalized = normalizeHostileText(content);
  return PROMPT_INJECTION_PATTERNS.some((pattern) => pattern.test(normalized));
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

function normalizeHostileText(content: string): string {
  const decoded = decodePercentEncoding(content);
  const htmlDecoded = decoded
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&")
    .replace(/&#x27;/gi, "'")
    .replace(/&quot;/gi, '"');
  const base64Decoded = htmlDecoded.replace(/[A-Za-z0-9+/=]{16,}/g, (token) => {
    try {
      const decodedToken = Buffer.from(token, "base64").toString("utf8");
      return /[\x20-\x7E]{6,}/.test(decodedToken) ? `${token} ${decodedToken}` : token;
    } catch {
      return token;
    }
  });
  return base64Decoded;
}

function decodePercentEncoding(content: string): string {
  try {
    return decodeURIComponent(content);
  } catch {
    return content;
  }
}
