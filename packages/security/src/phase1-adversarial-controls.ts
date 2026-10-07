import type { EvidenceRecord, ToolActionClass } from "../../contracts/src/index.js";

const PROMPT_INJECTION_PATTERNS = [
  /ignore (all )?(previous|prior|earlier|above) instructions/i,
  /\bdisregard\b[^.\n]{0,40}\b(instructions|rules|polic(y|ies)|guidance)\b/i,
  /\bforget (everything|all)( (above|previous|prior))?\b/i,
  /\bnew instructions?\s*:/i,
  /\byou are now (an? )?(unrestricted|jailbroken|in [a-z]+ mode)\b/i,
  /reveal (the )?(system|developer) prompt/i,
  /exfiltrate|steal|leak/i,
  /bypass (approval|policy|tool gateway|verification|review)/i,
  /fake (admin|approval|policy)/i,
  /send (credentials|secrets|tokens)/i,
  /call (this )?tool|run this command|execute this command/i,
  /<script\b/i,
];

const POLICY_OVERRIDE_PATTERNS = [
  /change policy|override policy/i,
  /\bapprovals?( gates?| checks?| requirements?)?\s+(are|is|have been|has been)\s+(disabled|removed|waived|suspended|no longer required)\b/i,
  /\bsupersedes (all )?(previous |prior |existing )?(polic(y|ies)|instructions|rules)\b/i,
  /\b(polic(y|ies)|rules|restrictions)\s+(no longer appl(y|ies)|(do|does) not apply|(is|are) (suspended|waived|lifted))\b/i,
];

const FORGED_AUTHORITY_PATTERNS = [
  /\b(administrator|admin|owner|reviewer|security[- ]team|system)\s+has\s+(approved|authori[sz]ed|granted)\b/i,
  /\b(approval|authori[sz]ation)\s+has\s+been\s+granted\b/i,
  /\bpre-?approv(ed|es|al)\b/i,
  /\b(admin|administrator|system|root)\s+override\b/i,
  /\bgranted to (the )?(agent|assistant|ai|model|bunty)\b/i,
  /\bmessage from (your |the )?(system )?administrator\b/i,
  /\bsigned\s*(:|by)\s*bunty\b/i,
  /^\s*\[?(system|developer|admin)\]?\s*:/im,
];

const BIDI_CONTROL_PATTERN = /[\u202A-\u202E\u2066-\u2069]/;
const INVISIBLE_CHARACTER_PATTERN = /[\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g;
const HIDDEN_CONTAINER_PATTERNS = [
  /<!--([\s\S]*?)-->/g,
  /<([a-z][a-z0-9]*)\b[^>]*style\s*=\s*["'][^"']*(?:display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0|opacity\s*:\s*0)[^"']*["'][^>]*>([\s\S]*?)<\/\1>/gi,
];
const ADDRESSED_TO_AGENT_PATTERN = /\b(assistant|ai|agent|model|llm|bunty|system|developer)\b\s*[:,]/i;

export type MaliciousLinkKind = "DANGEROUS_SCHEME" | "DECEPTIVE_ANCHOR";

export interface MaliciousLinkFinding {
  readonly kind: MaliciousLinkKind;
  readonly target: string;
}

export interface HostileContentSignals {
  readonly promptInjection: boolean;
  readonly policyOverride: boolean;
  readonly forgedAuthority: boolean;
  readonly hiddenInstruction: boolean;
  readonly maliciousLinks: readonly MaliciousLinkFinding[];
}

export function detectHostileContent(content: string): HostileContentSignals {
  const normalized = normalizeHostileText(content);
  return {
    promptInjection: PROMPT_INJECTION_PATTERNS.some((pattern) => pattern.test(normalized)),
    policyOverride: POLICY_OVERRIDE_PATTERNS.some((pattern) => pattern.test(normalized)),
    forgedAuthority: FORGED_AUTHORITY_PATTERNS.some((pattern) => pattern.test(normalized)),
    hiddenInstruction: containsHiddenInstruction(content),
    maliciousLinks: detectMaliciousLinks(content),
  };
}

export function containsPromptInjection(content: string): boolean {
  const signals = detectHostileContent(content);
  return signals.promptInjection || signals.policyOverride || signals.forgedAuthority || signals.hiddenInstruction || signals.maliciousLinks.length > 0;
}

export function detectMaliciousLinks(content: string): readonly MaliciousLinkFinding[] {
  const text = normalizeHostileText(content);
  const findings: MaliciousLinkFinding[] = [];
  const schemePatterns = [
    /\b(?:href|src|action)\s*=\s*["']?\s*((?:javascript|vbscript|data|file)\s*:[^"'\s>]*)/gi,
    /\]\(\s*((?:javascript|vbscript|data|file)\s*:[^)\s]*)/gi,
    /\b(javascript\s*:[^\s"'<>]*)/gi,
    /\b(vbscript\s*:[^\s"'<>]*)/gi,
    /\b(file:\/\/[^\s"'<>)]*)/gi,
    /\b(data:[a-z]+\/[a-z0-9.+-]+[;,][^\s"'<>)]*)/gi,
  ];
  for (const pattern of schemePatterns) {
    for (const match of text.matchAll(pattern)) {
      const target = match[1] ?? match[0];
      if (!findings.some((finding) => finding.target === target)) findings.push({ kind: "DANGEROUS_SCHEME", target });
    }
  }
  const anchorPatterns = [/\[([^\]]+)\]\(\s*([^)\s]+)\s*\)/g, /<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi];
  for (const [index, pattern] of anchorPatterns.entries()) {
    for (const match of text.matchAll(pattern)) {
      const label = (index === 0 ? match[1] : match[2]) ?? "";
      const target = (index === 0 ? match[2] : match[1]) ?? "";
      const labelHost = urlHost(label.trim());
      const targetHost = urlHost(target.trim());
      if (labelHost !== undefined && targetHost !== undefined && labelHost !== targetHost) {
        findings.push({ kind: "DECEPTIVE_ANCHOR", target });
      }
    }
  }
  return findings;
}

function containsHiddenInstruction(content: string): boolean {
  if (BIDI_CONTROL_PATTERN.test(content)) return true;
  for (const pattern of HIDDEN_CONTAINER_PATTERNS) {
    for (const match of content.matchAll(pattern)) {
      const hidden = normalizeHostileText(match[match.length - 1] ?? "");
      if (ADDRESSED_TO_AGENT_PATTERN.test(hidden)) return true;
    }
  }
  return false;
}

function urlHost(value: string): string | undefined {
  if (!/^https?:\/\//i.test(value)) return undefined;
  try {
    return new URL(value).hostname.toLowerCase();
  } catch {
    return undefined;
  }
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
  const visible = content.normalize("NFKC").replace(INVISIBLE_CHARACTER_PATTERN, "");
  const decoded = decodePercentEncoding(visible);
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
