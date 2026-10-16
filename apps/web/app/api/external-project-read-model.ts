import { existsSync, readdirSync, readFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import type { CommandCenterProject } from "./command-center-read-model.js";

const PROJECT_REGISTRY = join("docs", "roadmap", "BUNTY_PROJECT_REGISTRY.json");
const PROJECT_CONNECT_ID = "PRJ-CONNECT";

export interface ExternalProjectRegistration {
  readonly PROJECT_ID?: unknown;
  readonly NAME?: unknown;
  readonly REPOSITORY?: unknown;
  readonly STATUS?: unknown;
  readonly TECH_STACK?: unknown;
  readonly DESIGN_SYSTEM?: unknown;
  readonly CURRENT_MISSION?: unknown;
  readonly NEXT_RECOMMENDED_ACTION?: unknown;
}

interface ExternalProjectReadDetails {
  readonly stack: string;
  readonly gitState: string;
  readonly documentation: string;
  readonly evidence: string;
  readonly integrationReadiness: string;
  readonly writeCapability: "DISABLED";
  readonly nextAction: string;
  readonly declaredCommands: readonly string[];
}

function text(value: unknown, fallback = "UNKNOWN"): string {
  return typeof value === "string" && value.length > 0 ? value : fallback;
}

function readJson(path: string): Record<string, unknown> | null {
  try {
    if (!existsSync(path)) return null;
    const value = JSON.parse(readFileSync(path, "utf8")) as unknown;
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

function unavailable(registration: ExternalProjectRegistration, reason: string): CommandCenterProject {
  const id = text(registration.PROJECT_ID, PROJECT_CONNECT_ID);
  return {
    id,
    name: text(registration.NAME, "Project Connect"),
    description: "Registered external project; read-only metadata only.",
    repository: "registered external repository",
    status: "REGISTERED_READ_ONLY",
    currentMissionId: null,
    lastActivity: null,
    health: "UNKNOWN",
    readiness: "UNAVAILABLE",
    availability: "UNAVAILABLE",
    details: {
      stack: "UNKNOWN",
      gitState: "UNKNOWN",
      documentation: "UNKNOWN",
      evidence: reason,
      integrationReadiness: "UNKNOWN",
      writeCapability: "DISABLED",
      nextAction: "Verify the registered repository path through a human-controlled read-only audit.",
      declaredCommands: [],
    },
  };
}

function registeredRepository(registration: ExternalProjectRegistration): string | null {
  if (registration.PROJECT_ID !== PROJECT_CONNECT_ID || typeof registration.REPOSITORY !== "string") return null;
  const repository = registration.REPOSITORY;
  if (!isAbsolute(repository) || repository.split(/[\\/]/).includes("..") || resolve(repository) !== repository || repository.includes("\0")) return null;
  return repository;
}

function declaredCommands(packageJson: Record<string, unknown> | null): readonly string[] {
  const scripts = packageJson?.scripts;
  if (!scripts || typeof scripts !== "object" || Array.isArray(scripts)) return [];
  const names = Object.keys(scripts).filter((name) => /^[a-z0-9:_-]+$/i.test(name));
  return names.filter((name) => ["build", "typecheck", "test"].includes(name)).map((name) => `npm run ${name}`);
}

export function readExternalProject(registration: ExternalProjectRegistration): CommandCenterProject {
  const repository = registeredRepository(registration);
  if (!repository) return unavailable(registration, "INVALID_REGISTERED_PATH");
  if (!existsSync(repository)) return unavailable(registration, "REPOSITORY_UNAVAILABLE");

  const packageJson = readJson(join(repository, "package.json"));
  const names = (() => {
    try { return new Set(readdirSync(repository, { withFileTypes: true }).map((entry) => entry.name)); } catch { return new Set<string>(); }
  })();
  const documentation = ["README.md", "docs", "AGENTS.md"].filter((name) => names.has(name));
  const hasGit = names.has(".git");
  const stack = text(registration.TECH_STACK, packageJson ? "TypeScript / npm workspace (detected from package manifest)" : "UNKNOWN");
  const status = text(registration.STATUS, "REGISTERED_READ_ONLY");
  const nextAction = text(registration.NEXT_RECOMMENDED_ACTION, "Human review of the read-only audit; no write workflow is enabled.");
  const details: ExternalProjectReadDetails = {
    stack,
    gitState: hasGit ? "GIT_METADATA_PRESENT; branch/HEAD not exposed by this non-executing adapter" : "NOT_A_GIT_REPOSITORY",
    documentation: documentation.length > 0 ? `AVAILABLE: ${documentation.join(", ")}` : "UNKNOWN",
    evidence: "UNKNOWN / no canonical BUNTY test or attestation evidence",
    integrationReadiness: "NOT_CONFIGURED",
    writeCapability: "DISABLED",
    nextAction,
    declaredCommands: declaredCommands(packageJson),
  };
  return {
    id: PROJECT_CONNECT_ID,
    name: text(registration.NAME, "Project Connect"),
    description: "External Project Connect repository; BUNTY read-only onboarding.",
    repository: "registered external repository",
    status,
    currentMissionId: null,
    lastActivity: null,
    health: "READ_ONLY_DISCOVERED",
    readiness: "READ_ONLY_AUDITED",
    availability: "AVAILABLE",
    details,
  };
}

export function loadRegisteredProjectConnect(root = process.cwd()): CommandCenterProject | null {
  const registry = readJson(join(root, PROJECT_REGISTRY));
  const projects = registry?.projects;
  if (!Array.isArray(projects)) return null;
  const registration = projects.find((item): item is ExternalProjectRegistration => Boolean(item && typeof item === "object" && (item as ExternalProjectRegistration).PROJECT_ID === PROJECT_CONNECT_ID));
  return registration ? readExternalProject(registration) : null;
}
