import { existsSync, readFileSync } from "node:fs";

export type EnvMap = Readonly<Record<string, string | undefined>>;

const ALIASES: Readonly<Record<string, string>> = {
  JEV_TYPESAFEAI: "TYPESAFE_API_KEY",
  JEV_TYPESAFE_AI: "TYPESAFE_API_KEY",
  TYPESAFEAI: "TYPESAFE_API_KEY",
  TYPESAFE_API_KEY: "TYPESAFE_API_KEY",
  OPENROUTER_API_KEY: "OPENROUTER_API_KEY",
  OPENROUTERKEY: "OPENROUTER_API_KEY",
  OPENROUTER: "OPENROUTER_API_KEY",
  JEV_ENABLED: "JEV_ENABLED",
  JEV_MODE: "JEV_MODE",
  JEV_TIMEOUT_MS: "JEV_TIMEOUT_MS",
};

export function loadDotEnvFile(path = ".env"): EnvMap {
  if (!existsSync(path)) return {};

  const values: Record<string, string> = {};
  const lines = readFileSync(path, "utf8").split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    const match = /^(?:export\s+)?([^=:]+?)\s*(?:=|:)\s*(.*)$/.exec(line);
    if (!match) continue;

    const rawKey = match[1]?.trim();
    const rawValue = match[2]?.trim();
    if (!rawKey || rawValue === undefined) continue;

    const canonicalKey = ALIASES[normalizeEnvKey(rawKey)] ?? normalizeEnvKey(rawKey);
    values[canonicalKey] = unquote(rawValue);
  }
  return values;
}

export function mergeEnv(...sources: readonly EnvMap[]): EnvMap {
  const merged: Record<string, string> = {};
  for (const source of sources) {
    for (const [key, value] of Object.entries(source)) {
      if (value !== undefined && value.length > 0) merged[key] = value;
    }
  }
  return merged;
}

export function summarizeEnvPresence(env: EnvMap): Readonly<Record<string, "SET" | "MISSING">> {
  return {
    TYPESAFE_API_KEY: env.TYPESAFE_API_KEY ? "SET" : "MISSING",
    OPENROUTER_API_KEY: env.OPENROUTER_API_KEY ? "SET" : "MISSING",
    JEV_ENABLED: env.JEV_ENABLED ? "SET" : "MISSING",
    JEV_MODE: env.JEV_MODE ? "SET" : "MISSING",
  };
}

function normalizeEnvKey(key: string): string {
  return key.replace(/^\uFEFF/, "").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "").toUpperCase();
}

function unquote(value: string): string {
  if (
    (value.startsWith("\"") && value.endsWith("\"")) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1);
  }
  return value;
}
