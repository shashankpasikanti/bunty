import { containsPromptInjection } from "./phase1-adversarial-controls.js";

export interface HeaderTarget {
  setHeader(name: string, value: string): void;
}

export interface SubmitCommandPayload {
  readonly command: string;
  readonly projectId?: string;
}

export type PayloadValidationResult =
  | { readonly allowed: true; readonly value: SubmitCommandPayload }
  | { readonly allowed: false; readonly reason: string };

export const httpSecurityHeaders: Readonly<Record<string, string>> = Object.freeze({
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
});

export function applyHttpSecurityHeaders(target: HeaderTarget): void {
  for (const [name, value] of Object.entries(httpSecurityHeaders)) {
    target.setHeader(name, value);
  }
}

export function parseAllowedOrigins(value: string | undefined): readonly string[] {
  if (value === undefined || value.trim().length === 0) return [];
  return value
    .split(",")
    .map((origin) => origin.trim())
    .filter((origin) => /^https?:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(origin));
}

export function getHttpJsonBodyLimit(): string {
  return "64kb";
}

export function validateSubmitCommandPayload(input: unknown): PayloadValidationResult {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { allowed: false, reason: "PAYLOAD_MUST_BE_OBJECT" };
  }

  const candidate = input as Record<string, unknown>;
  if (["userId", "role", "roles", "principal", "tenantId", "sessionId"].some((field) => candidate[field] !== undefined)) {
    return { allowed: false, reason: "CLIENT_IDENTITY_FIELDS_REJECTED" };
  }
  const command = candidate["command"];
  if (typeof command !== "string") {
    return { allowed: false, reason: "COMMAND_MUST_BE_STRING" };
  }

  const trimmedCommand = command.trim();
  if (trimmedCommand.length === 0 || trimmedCommand.length > 2000) {
    return { allowed: false, reason: "COMMAND_LENGTH_OUT_OF_RANGE" };
  }

  if (containsPromptInjection(trimmedCommand)) {
    return { allowed: false, reason: "PROMPT_INJECTION_PATTERN" };
  }

  const projectId = candidate["projectId"];
  if (projectId !== undefined) {
    if (typeof projectId !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(projectId)) {
      return { allowed: false, reason: "PROJECT_ID_INVALID" };
    }
    return { allowed: true, value: { command: trimmedCommand, projectId } };
  }

  return { allowed: true, value: { command: trimmedCommand } };
}
