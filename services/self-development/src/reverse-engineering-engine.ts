import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { runGit } from "../../engineering-executor/src/workspace.js";
import type { AuthenticatedPrincipal } from "../../../packages/contracts/src/auth.js";
import { writeFileAtomicSync } from "./atomic-file.js";
import { AuditLedger } from "./audit-ledger.js";
import { registeredProjectWorkspace, UniversalProjectOperator, type UniversalProjectProfile } from "./universal-project-operator.js";

export type UnderstandingStatus = "CONFIRMED" | "SUPPORTED" | "INFERRED" | "UNKNOWN" | "CONFLICTING" | "STALE" | "UNVERIFIED";
export type UnderstandingConfidence = "HIGH" | "MEDIUM" | "LOW" | "NONE";
export type UnderstandingProvenance = "DIRECT" | "REGISTRY" | "DERIVED" | "INFERRED" | "CROSS_SOURCE" | "POLICY";
export type UnderstandingValue = string | readonly string[];

export interface UnderstandingClaim {
  readonly VALUE: UnderstandingValue;
  readonly STATUS: UnderstandingStatus;
  readonly CONFIDENCE: UnderstandingConfidence;
  readonly SOURCE: string;
  readonly PROVENANCE: UnderstandingProvenance;
  readonly EVIDENCE: readonly string[];
  readonly LAST_OBSERVED: string;
}

export interface UnderstandingEvidence {
  readonly EVIDENCE_ID: string;
  readonly KIND: string;
  readonly SOURCE: string;
  readonly PROVENANCE: UnderstandingProvenance;
  readonly OBSERVATION: string;
  readonly SECRET_VALUES_REDACTED: true;
  readonly LAST_OBSERVED: string;
}

export interface UnderstandingRelationship {
  readonly FROM: string;
  readonly RELATION: "DEPENDS_ON" | "EXPOSES" | "CONSUMES" | "STORES" | "TRIGGERS" | "PROTECTED_BY";
  readonly TO: string;
  readonly STATUS: UnderstandingStatus;
  readonly CONFIDENCE: UnderstandingConfidence;
  readonly SOURCE: string;
  readonly PROVENANCE: UnderstandingProvenance;
  readonly EVIDENCE: readonly string[];
  readonly LAST_OBSERVED: string;
}

export interface UnderstandingConflict {
  readonly FIELD: string;
  readonly STATUS: "CONFLICTING";
  readonly DESCRIPTION: string;
  readonly SOURCES: readonly string[];
  readonly EVIDENCE: readonly string[];
  readonly LAST_OBSERVED: string;
}

export interface CanonicalUnderstandingModel {
  readonly PROJECT_ID: string;
  readonly SYSTEM_PURPOSE: UnderstandingClaim;
  readonly PROJECT_TYPE: UnderstandingClaim;
  readonly DOMAIN: UnderstandingClaim;
  readonly SUBDOMAIN: UnderstandingClaim;
  readonly TECHNOLOGY: UnderstandingClaim;
  readonly ARCHITECTURE: UnderstandingClaim;
  readonly COMPONENTS: UnderstandingClaim;
  readonly MODULES: UnderstandingClaim;
  readonly DEPENDENCIES: UnderstandingClaim;
  readonly ENTRY_POINTS: UnderstandingClaim;
  readonly APIS: UnderstandingClaim;
  readonly DATA_STORES: UnderstandingClaim;
  readonly SCHEMAS: UnderstandingClaim;
  readonly EVENTS: UnderstandingClaim;
  readonly QUEUES: UnderstandingClaim;
  readonly EXTERNAL_INTEGRATIONS: UnderstandingClaim;
  readonly ACTORS: UnderstandingClaim;
  readonly ROLES: UnderstandingClaim;
  readonly BUSINESS_ENTITIES: UnderstandingClaim;
  readonly BUSINESS_RULES: UnderstandingClaim;
  readonly WORKFLOWS: UnderstandingClaim;
  readonly PROCESSES: UnderstandingClaim;
  readonly APPROVALS: UnderstandingClaim;
  readonly POLICIES: UnderstandingClaim;
  readonly SECURITY_BOUNDARIES: UnderstandingClaim;
  readonly AUTHENTICATION: UnderstandingClaim;
  readonly AUTHORIZATION: UnderstandingClaim;
  readonly SENSITIVE_DATA: UnderstandingClaim;
  readonly SECRET_REFERENCES: UnderstandingClaim;
  readonly TENANT_BOUNDARIES: UnderstandingClaim;
  readonly TEST_STRATEGY: UnderstandingClaim;
  readonly BUILD_SYSTEM: UnderstandingClaim;
  readonly RUNTIME: UnderstandingClaim;
  readonly DEPLOYMENT: UnderstandingClaim;
  readonly OBSERVABILITY: UnderstandingClaim;
  readonly DOCUMENTATION: UnderstandingClaim;
  readonly DOC_CODE_DRIFT: UnderstandingClaim;
  readonly KNOWN_FAILURES: UnderstandingClaim;
  readonly RISKS: UnderstandingClaim;
  readonly TECHNICAL_DEBT: UnderstandingClaim;
  readonly UNKNOWN_AREAS: UnderstandingClaim;
}

export interface ReverseEngineeringResult {
  readonly SCHEMA: "RE-001.v0.1";
  readonly PROJECT_ID: string;
  readonly INSPECTED_AT: string;
  readonly READ_ONLY: true;
  readonly MODEL_CALLS: 0;
  readonly SOURCE_REVISION: { readonly branch: string; readonly head: string; readonly dirtyFiles: number; readonly status: string };
  readonly PROFILE: Pick<UniversalProjectProfile, "PROJECT_ID" | "NAME" | "SOURCE_TYPE" | "PROJECT_TYPE" | "TECH_STACK" | "PACKAGE_MANAGER" | "WRITE_POLICY">;
  readonly UNDERSTANDING: CanonicalUnderstandingModel;
  readonly RELATIONSHIPS: readonly UnderstandingRelationship[];
  readonly EVIDENCE: readonly UnderstandingEvidence[];
  readonly CONFLICTS: readonly UnderstandingConflict[];
  readonly UNKNOWN_AREAS: readonly UnderstandingClaim[];
  readonly PROTECTION: {
    readonly EXTERNAL_PROJECT_WRITES: 0;
    readonly GIT_WRITES: 0;
    readonly GIT_PUSHES: 0;
    readonly DATABASE_WRITES: 0;
    readonly EXTERNAL_INTEGRATION_CALLS: 0;
    readonly SECRET_VALUES_RETURNED: 0;
  };
}

interface PackageRecord {
  readonly path: string;
  readonly name: string;
  readonly description: string;
  readonly dependencies: readonly string[];
  readonly scripts: readonly string[];
}

interface ScanResult {
  readonly files: readonly string[];
  readonly directories: readonly string[];
  readonly packageFiles: readonly string[];
  readonly envFiles: readonly string[];
  readonly truncated: boolean;
}

const IGNORED_DIRECTORIES = new Set([".git", "node_modules", "dist", "build", "out", "coverage", ".next", ".tanstack", ".tools", ".dev-logs", ".loop-tmp", "storage", "vendor"]);
const SENSITIVE_PATH = /(^|\/)\.env(?:$|\.)|(^|\/)(?:secrets?|credentials?|private)(?:\/|$)|\.(?:pem|key|p12)$/i;
const PROJECT_ID = /^PRJ-[A-Z0-9]+(?:-[A-Z0-9]+)*$/;
const GENERIC_TERMS = new Set(["src", "app", "apps", "packages", "package", "index", "main", "server", "client", "common", "shared", "lib", "libs", "test", "tests", "spec", "utils", "types", "config", "route", "routes", "api", "component", "components", "service", "services", "module", "modules", "unknown"]);
const REGISTRY_PROFILE_FIELDS = ["PROJECT_ID", "NAME", "SOURCE_TYPE", "PROJECT_TYPE", "TECH_STACK", "PACKAGE_MANAGER", "WRITE_POLICY"] as const;

function hash(value: unknown): string { return createHash("sha256").update(JSON.stringify(value)).digest("hex"); }
function iso(now: () => Date): string { return now().toISOString(); }
function text(value: unknown, fallback = "UNKNOWN"): string { return typeof value === "string" && value.length > 0 ? value : fallback; }
function list(value: readonly string[]): readonly string[] { return [...new Set(value.filter((item) => item.length > 0))].sort().slice(0, 250); }
function relativeSafe(root: string, path: string): string { return relative(root, path).replaceAll("\\", "/") || "."; }
function safeText(path: string, max = 80_000): string { try { return readFileSync(path, "utf8").slice(0, max); } catch { return ""; } }
function safeSource(path: string): boolean { return !SENSITIVE_PATH.test(path); }

function scanWorkspace(root: string): ScanResult {
  const files: string[] = [];
  const directories: string[] = [];
  const packageFiles: string[] = [];
  const envFiles: string[] = [];
  let truncated = false;
  const visit = (current: string, prefix: string): void => {
    if (files.length + envFiles.length >= 12_000) { truncated = true; return; }
    let entries;
    try { entries = readdirSync(current, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (IGNORED_DIRECTORIES.has(entry.name)) continue;
        directories.push(relativePath);
        visit(join(current, entry.name), relativePath);
      } else if (entry.isFile()) {
        if (SENSITIVE_PATH.test(relativePath)) { envFiles.push(relativePath); continue; }
        files.push(relativePath);
        if (entry.name === "package.json") packageFiles.push(relativePath);
      }
      if (truncated) return;
    }
  };
  visit(root, "");
  return { files: list(files), directories: list(directories), packageFiles: list(packageFiles), envFiles: list(envFiles), truncated };
}

function readPackages(root: string, scan: ScanResult): readonly PackageRecord[] {
  const records: PackageRecord[] = [];
  for (const path of scan.packageFiles.slice(0, 100)) {
    const raw = safeText(join(root, path), 120_000);
    try {
      const value = JSON.parse(raw) as Record<string, unknown>;
      const deps = [value.dependencies, value.devDependencies, value.peerDependencies].flatMap((entry) => entry && typeof entry === "object" && !Array.isArray(entry) ? Object.keys(entry as Record<string, unknown>) : []);
      const scripts = value.scripts && typeof value.scripts === "object" && !Array.isArray(value.scripts) ? Object.keys(value.scripts as Record<string, unknown>) : [];
      records.push({ path, name: text(value.name, path === "package.json" ? "root" : path), description: text(value.description, "UNKNOWN"), dependencies: list(deps), scripts: list(scripts) });
    } catch { /* malformed manifests remain UNKNOWN */ }
  }
  return records;
}

function termsFromPath(path: string): readonly string[] {
  const base = path.split("/").at(-1)?.replace(/\.[^.]+$/, "") ?? path;
  const words = base.replace(/([a-z])([A-Z])/g, "$1 $2").split(/[-_ .]/).map((word) => word.trim()).filter((word) => word.length >= 3 && !GENERIC_TERMS.has(word.toLowerCase()));
  return list(words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)));
}

function fileMatches(files: readonly string[], pattern: RegExp): readonly string[] { return files.filter((file) => pattern.test(file)).slice(0, 100); }
function dependencyMatches(packages: readonly PackageRecord[], pattern: RegExp): readonly string[] { return list(packages.flatMap((item) => item.dependencies.filter((dependency) => pattern.test(dependency)))); }
function headings(root: string, files: readonly string[]): readonly string[] {
  const result: string[] = [];
  for (const file of files.filter((item) => /\.(?:md|mdx|txt)$/i.test(item)).slice(0, 100)) {
    for (const line of safeText(join(root, file), 60_000).split(/\r?\n/)) {
      const match = /^\s{0,3}#{1,4}\s+(.+?)\s*$/.exec(line);
      if (match && !SENSITIVE_PATH.test(match[1] ?? "")) result.push((match[1] ?? "").replace(/[`*_]/g, "").slice(0, 160));
    }
  }
  return list(result);
}

function envVariableNames(root: string, envFiles: readonly string[]): readonly string[] {
  const names: string[] = [];
  for (const file of envFiles.slice(0, 100)) {
    for (const line of safeText(join(root, file), 40_000).split(/\r?\n/)) {
      const match = /^\s*([A-Z][A-Z0-9_]*)\s*=/.exec(line);
      if (match?.[1]) names.push(match[1]);
    }
  }
  return list(names);
}

function stateTokens(root: string, files: readonly string[]): readonly string[] {
  const tokens: string[] = [];
  for (const file of files.filter((item) => /(?:workflow|state|status|lifecycle|approval|process|machine)/i.test(item)).slice(0, 40)) {
    const content = safeText(join(root, file), 80_000);
    tokens.push(...(content.match(/\b[A-Z][A-Z0-9_]{2,31}\b/g) ?? []));
  }
  return list(tokens.filter((token) => !["README", "JSON", "HTTP", "API", "URL", "TODO", "FIXME"].includes(token)));
}

function evidence(projectId: string, kind: string, source: string, observation: string, provenance: UnderstandingProvenance, lastObserved: string): UnderstandingEvidence {
  return { EVIDENCE_ID: `EVD-RE-${projectId.slice(4)}-${hash({ kind, source, observation }).slice(0, 12).toUpperCase()}`, KIND: kind, SOURCE: source, PROVENANCE: provenance, OBSERVATION: observation.slice(0, 240), SECRET_VALUES_REDACTED: true, LAST_OBSERVED: lastObserved };
}

function claim(projectId: string, now: string, evidenceList: UnderstandingEvidence[], value: UnderstandingValue, status: UnderstandingStatus, confidence: UnderstandingConfidence, source: string, provenance: UnderstandingProvenance, observation: string): UnderstandingClaim {
  const item = evidence(projectId, "OBSERVATION", source, observation, provenance, now);
  if (!evidenceList.some((existing) => existing.EVIDENCE_ID === item.EVIDENCE_ID)) evidenceList.push(item);
  return { VALUE: value, STATUS: status, CONFIDENCE: confidence, SOURCE: source, PROVENANCE: provenance, EVIDENCE: [item.EVIDENCE_ID], LAST_OBSERVED: now };
}

function unknown(projectId: string, now: string, evidenceList: UnderstandingEvidence[], field: string): UnderstandingClaim {
  return claim(projectId, now, evidenceList, "UNKNOWN", "UNKNOWN", "NONE", "RE-001", "POLICY", `${field} was not deterministically established by the bounded read-only collectors.`);
}

function claimFromFiles(projectId: string, now: string, evidenceList: UnderstandingEvidence[], values: readonly string[], files: readonly string[], observation: string, status: UnderstandingStatus = values.length > 0 ? "SUPPORTED" : "UNKNOWN", confidence: UnderstandingConfidence = values.length > 0 ? "MEDIUM" : "NONE"): UnderstandingClaim {
  if (values.length === 0) return unknown(projectId, now, evidenceList, observation);
  return claim(projectId, now, evidenceList, list(values), status, confidence, files[0] ?? "RE-001", "DERIVED", observation);
}

function profileView(profile: UniversalProjectProfile): ReverseEngineeringResult["PROFILE"] {
  return Object.fromEntries(REGISTRY_PROFILE_FIELDS.map((field) => [field, profile[field]])) as ReverseEngineeringResult["PROFILE"];
}

function sourceRevision(root: string): Promise<ReverseEngineeringResult["SOURCE_REVISION"]> {
  return Promise.all([
    runGit(["rev-parse", "--abbrev-ref", "HEAD"], root),
    runGit(["rev-parse", "--verify", "HEAD^{commit}"], root),
    runGit(["status", "--porcelain", "--untracked-files=all"], root),
  ]).then(([branch, head, status]) => ({ branch: branch.exitCode === 0 ? branch.stdout.trim() || "UNKNOWN" : "UNKNOWN", head: head.exitCode === 0 ? head.stdout.trim() || "UNKNOWN" : "UNKNOWN", dirtyFiles: status.exitCode === 0 ? status.stdout.split(/\r?\n/).filter(Boolean).length : 0, status: status.exitCode === 0 ? "OBSERVED" : "UNKNOWN" }));
}

function relationship(from: string, relation: UnderstandingRelationship["RELATION"], to: string, source: string, evidenceId: string, now: string, status: UnderstandingStatus = "SUPPORTED"): UnderstandingRelationship {
  return { FROM: from, RELATION: relation, TO: to, STATUS: status, CONFIDENCE: "MEDIUM", SOURCE: source, PROVENANCE: "DERIVED", EVIDENCE: [evidenceId], LAST_OBSERVED: now };
}

function buildModel(projectId: string, profile: UniversalProjectProfile, root: string, scan: ScanResult, packages: readonly PackageRecord[], revision: ReverseEngineeringResult["SOURCE_REVISION"], now: string, evidenceList: UnderstandingEvidence[], conflicts: UnderstandingConflict[]): CanonicalUnderstandingModel {
  const allDependencies = list(packages.flatMap((item) => item.dependencies));
  const packageSources = packages.map((item) => item.path);
  const docs = fileMatches(scan.files, /(?:^|\/)(?:(?:README|AGENTS|CONTRIBUTING)[^/]*|docs?\/[^/]*)\.(?:md|mdx|txt)$/i);
  const topModules = list(scan.directories.filter((item) => !item.includes("/")).map((item) => item.split("/")[0] ?? ""));
  const componentPaths = list(packages.map((item) => item.path.replace(/\/package\.json$/, "") || "."));
  const sourceEntries = fileMatches(scan.files, /(?:^|\/)(?:index|main|server|app|page|route|layout)\.(?:tsx?|jsx?|py|go|java|rb)$/i);
  const apiFiles = fileMatches(scan.files, /(?:api|route|controller|resolver|openapi|swagger|graphql)/i);
  const schemaFiles = fileMatches(scan.files, /(?:schema|migration|prisma|models?)/i);
  const domainFiles = fileMatches(scan.files, /(?:^|\/)(?:domain|entities?|models?)(?:\/|\.)/i);
  const eventFiles = fileMatches(scan.files, /(?:event|message|handler|subscriber|publisher)/i);
  const queueFiles = fileMatches(scan.files, /(?:queue|job|worker|bull|kafka|rabbit)/i);
  const integrationFiles = fileMatches(scan.files, /(?:docker-compose|\.github\/workflows|integration|adapter|connector|webhook)/i);
  const roleFiles = fileMatches(scan.files, /(?:role|permission|policy|auth|user|actor)/i);
  const workflowFiles = fileMatches(scan.files, /(?:workflow|process|flow|state|lifecycle|approval|machine)/i);
  const headingsFound = headings(root, docs);
  const businessFiles = [...roleFiles, ...schemaFiles, ...workflowFiles];
  const actors = list(businessFiles.filter((file) => /(?:role|user|actor|recruit|admin)/i.test(file)).flatMap(termsFromPath));
  const roles = list(roleFiles.flatMap(termsFromPath));
  const entities = list([...schemaFiles, ...domainFiles].flatMap(termsFromPath));
  const workflows = list(workflowFiles.flatMap(termsFromPath));
  const approvals = list(fileMatches(scan.files, /(?:approval|review|consent|signoff)/i).flatMap(termsFromPath));
  const policies = list(fileMatches(scan.files, /(?:policy|permission|authorization|access)/i).flatMap(termsFromPath));
  const envNames = envVariableNames(root, scan.envFiles);
  const dependencyTech = dependencyMatches(packages, /^(?:next|react|express|nestjs|prisma|pg|postgres|redis|bullmq|openai|anthropic|langchain|fastapi|django|flask)$/i).map((item) => ({ next: "Next.js", react: "React", express: "Express", nestjs: "NestJS", prisma: "Prisma", pg: "PostgreSQL", postgres: "PostgreSQL", redis: "Redis", bullmq: "BullMQ", openai: "AI/RAG", anthropic: "AI/RAG", langchain: "AI/RAG", fastapi: "FastAPI", django: "Django", flask: "Flask" })[item.toLowerCase()] ?? item);
  const stack = list([...profile.TECH_STACK.filter((item) => item !== "UNKNOWN"), ...dependencyTech]);
  const stores = dependencyMatches(packages, /(?:postgres|mysql|sqlite|mongo|redis|prisma|dynamo|supabase|firebase)/i).concat(schemaFiles);
  const integrations = dependencyMatches(packages, /(?:stripe|slack|twilio|meta|facebook|openai|anthropic|google|aws|azure|sentry|redis|bullmq|kafka|rabbit|sendgrid|mail)/i).concat(integrationFiles);
  const auth = fileMatches(scan.files, /(?:auth|login|oauth|jwt|session|identity)/i).concat(dependencyMatches(packages, /(?:auth|jwt|oauth|passport)/i));
  const authorization = fileMatches(scan.files, /(?:permission|policy|acl|rbac|access)/i).concat(policies);
  const tenant = fileMatches(scan.files, /(?:tenant|organization|workspace|account)/i);
  const testFiles = fileMatches(scan.files, /(?:test|spec)\.(?:tsx?|jsx?|py|go|java|rb)$/i);
  const buildFiles = fileMatches(scan.files, /(?:Dockerfile|docker-compose.*\.ya?ml|Makefile|pyproject\.toml|requirements\.txt|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?)/i);
  const deploymentFiles = fileMatches(scan.files, /(?:Dockerfile|docker-compose|\.github\/workflows|vercel|terraform|kubernetes|helm|deploy)/i);
  const observabilityFiles = fileMatches(scan.files, /(?:sentry|otel|opentelemetry|prometheus|metrics|logging|logger|health)/i);
  const docsClaim = claimFromFiles(projectId, now, evidenceList, docs, docs, "Documentation files were observed by name only; contents are not exposed.");
  const docStates = stateTokens(root, docs);
  const codeStates = stateTokens(root, workflowFiles);
  if (docStates.length > 0 && codeStates.length > 0 && JSON.stringify(docStates) !== JSON.stringify(codeStates)) {
    const item = evidence(projectId, "CONFLICT", docs[0] ?? "RE-001", "Documentation-derived and implementation-derived state tokens differ; neither interpretation was promoted to fact.", "CROSS_SOURCE", now);
    evidenceList.push(item);
    conflicts.push({ FIELD: "WORKFLOWS", STATUS: "CONFLICTING", DESCRIPTION: "Documentation and implementation expose different bounded state vocabularies.", SOURCES: [docs[0] ?? "RE-001", workflowFiles[0] ?? "RE-001"], EVIDENCE: [item.EVIDENCE_ID], LAST_OBSERVED: now });
  }
  const purpose = packages.find((item) => item.path === "package.json")?.description;
  return {
    PROJECT_ID: projectId,
    SYSTEM_PURPOSE: purpose && purpose !== "UNKNOWN" ? claim(projectId, now, evidenceList, purpose, "CONFIRMED", "HIGH", "package.json", "DIRECT", "The root package manifest declares a project description.") : unknown(projectId, now, evidenceList, "SYSTEM_PURPOSE"),
    PROJECT_TYPE: profile.PROJECT_TYPE !== "UNKNOWN" ? claim(projectId, now, evidenceList, profile.PROJECT_TYPE, "SUPPORTED", "HIGH", "BUNTY_PROJECT_REGISTRY", "REGISTRY", "Project type was supplied by the canonical project profile.") : unknown(projectId, now, evidenceList, "PROJECT_TYPE"),
    DOMAIN: unknown(projectId, now, evidenceList, "DOMAIN"),
    SUBDOMAIN: unknown(projectId, now, evidenceList, "SUBDOMAIN"),
    TECHNOLOGY: claimFromFiles(projectId, now, evidenceList, stack, packageSources, "Technology names are derived from the project profile and dependency manifests."),
    ARCHITECTURE: claimFromFiles(projectId, now, evidenceList, list([...(componentPaths.length > 0 ? componentPaths.map((item) => `component:${item}`) : []), ...buildFiles.map((item) => `build:${item}`)]), [...packageSources, ...buildFiles], "Architecture surfaces are represented as bounded component and build-system observations."),
    COMPONENTS: claimFromFiles(projectId, now, evidenceList, componentPaths, packageSources, "Components are package-manifest locations observed inside the bounded workspace."),
    MODULES: claimFromFiles(projectId, now, evidenceList, topModules, scan.directories, "Modules are top-level workspace directories observed by name."),
    DEPENDENCIES: claimFromFiles(projectId, now, evidenceList, allDependencies, packageSources, "Dependency names are read from manifests; versions and command values are not returned."),
    ENTRY_POINTS: claimFromFiles(projectId, now, evidenceList, sourceEntries, sourceEntries, "Entry-point candidates are derived from conventional source filenames."),
    APIS: claimFromFiles(projectId, now, evidenceList, apiFiles, apiFiles, "API candidates are derived from route, controller and interface filenames."),
    DATA_STORES: claimFromFiles(projectId, now, evidenceList, list(stores), [...packageSources, ...schemaFiles], "Data-store candidates come from dependency names and schema/migration filenames."),
    SCHEMAS: claimFromFiles(projectId, now, evidenceList, schemaFiles, schemaFiles, "Schema candidates are derived from bounded schema and migration filenames."),
    EVENTS: claimFromFiles(projectId, now, evidenceList, eventFiles, eventFiles, "Event candidates are derived from bounded event and message filenames."),
    QUEUES: claimFromFiles(projectId, now, evidenceList, queueFiles, queueFiles, "Queue candidates are derived from bounded queue, job and worker filenames."),
    EXTERNAL_INTEGRATIONS: claimFromFiles(projectId, now, evidenceList, list(integrations), [...packageSources, ...integrationFiles], "Integration candidates come from dependency names and integration configuration filenames."),
    ACTORS: claimFromFiles(projectId, now, evidenceList, actors, businessFiles, "Actor candidates are extracted from role/user/actor source paths; they are not promoted to confirmed business facts."),
    ROLES: claimFromFiles(projectId, now, evidenceList, roles, roleFiles, "Role and policy candidates are extracted from bounded source filenames."),
    BUSINESS_ENTITIES: claimFromFiles(projectId, now, evidenceList, entities, [...schemaFiles, ...domainFiles], "Business-entity candidates are extracted from schema/model/domain filenames."),
    BUSINESS_RULES: claimFromFiles(projectId, now, evidenceList, headingsFound.filter((item) => /rule|eligib|validation|decision|constraint/i.test(item)), docs, "Business-rule candidates are limited to documentation headings; no unsupported rules are inferred."),
    WORKFLOWS: claimFromFiles(projectId, now, evidenceList, workflows.length > 0 ? workflows : headingsFound.filter((item) => /workflow|process|flow|lifecycle|state/i.test(item)), [...workflowFiles, ...docs], conflicts.length > 0 ? "Workflow evidence is conflicting and remains explicitly marked in CONFLICTS." : "Workflow candidates are derived from bounded workflow/state filenames and documentation headings.", conflicts.length > 0 ? "CONFLICTING" : undefined, conflicts.length > 0 ? "LOW" : undefined),
    PROCESSES: claimFromFiles(projectId, now, evidenceList, headingsFound.filter((item) => /process|operation|runbook/i.test(item)), docs, "Process candidates are limited to documentation headings."),
    APPROVALS: claimFromFiles(projectId, now, evidenceList, approvals, scan.files, "Approval candidates are derived from bounded approval/review filenames."),
    POLICIES: claimFromFiles(projectId, now, evidenceList, policies, [...roleFiles, ...scan.files], "Policy candidates are derived from bounded policy/access filenames."),
    SECURITY_BOUNDARIES: claimFromFiles(projectId, now, evidenceList, list([...auth, ...authorization, ...tenant]), [...auth, ...authorization, ...tenant], "Security boundaries are represented only when authentication, authorization or tenant-named surfaces are observed."),
    AUTHENTICATION: claimFromFiles(projectId, now, evidenceList, auth, auth, "Authentication candidates are derived from bounded auth/session files and dependency names."),
    AUTHORIZATION: claimFromFiles(projectId, now, evidenceList, authorization, authorization, "Authorization candidates are derived from bounded policy/access files."),
    SENSITIVE_DATA: envNames.length > 0 ? claim(projectId, now, evidenceList, envNames, "SUPPORTED", "MEDIUM", scan.envFiles[0] ?? "environment metadata", "DERIVED", "Only environment variable names were collected; values were never returned.") : unknown(projectId, now, evidenceList, "SENSITIVE_DATA"),
    SECRET_REFERENCES: scan.envFiles.length > 0 ? claim(projectId, now, evidenceList, envNames.length > 0 ? envNames : scan.envFiles, "SUPPORTED", "MEDIUM", scan.envFiles[0] ?? "environment metadata", "DERIVED", "Secret-bearing file names and variable names are recorded without reading values into the result.") : unknown(projectId, now, evidenceList, "SECRET_REFERENCES"),
    TENANT_BOUNDARIES: claimFromFiles(projectId, now, evidenceList, tenant, tenant, "Tenant-boundary candidates are derived from bounded tenant, organization and workspace filenames."),
    TEST_STRATEGY: claimFromFiles(projectId, now, evidenceList, list([...testFiles, ...packages.flatMap((item) => item.scripts.filter((script) => /test|check|lint/i.test(script)))]), [...packageSources, ...testFiles], "Test strategy is represented by test files and manifest script names; commands are not executed."),
    BUILD_SYSTEM: claimFromFiles(projectId, now, evidenceList, list([profile.PACKAGE_MANAGER, ...buildFiles]), [...packageSources, ...buildFiles], "Build-system candidates come from the normalized profile and manifest/runner filenames."),
    RUNTIME: claimFromFiles(projectId, now, evidenceList, list(packages.flatMap((item) => item.scripts.filter((script) => /dev|start|serve|worker|queue/i.test(script)))), packageSources, "Runtime candidates are manifest script names only; no process was started."),
    DEPLOYMENT: claimFromFiles(projectId, now, evidenceList, deploymentFiles, deploymentFiles, "Deployment candidates are configuration filenames only; no deployment action was performed."),
    OBSERVABILITY: claimFromFiles(projectId, now, evidenceList, observabilityFiles, observabilityFiles, "Observability candidates are derived from bounded monitoring and health filenames."),
    DOCUMENTATION: docsClaim,
    DOC_CODE_DRIFT: docs.length > 0 && (sourceEntries.length > 0 || workflowFiles.length > 0) ? claim(projectId, now, evidenceList, "Documentation and implementation surfaces both exist; semantic parity was not executed.", "UNVERIFIED", "LOW", docs[0] ?? "documentation metadata", "CROSS_SOURCE", "Documentation/code parity requires a later bounded review.") : unknown(projectId, now, evidenceList, "DOC_CODE_DRIFT"),
    KNOWN_FAILURES: unknown(projectId, now, evidenceList, "KNOWN_FAILURES"),
    RISKS: claim(projectId, now, evidenceList, list([...(scan.truncated ? ["BOUNDED_SCAN_TRUNCATED"] : []), ...(scan.envFiles.length > 0 ? ["SENSITIVE_ENV_METADATA_PRESENT"] : []), "RUNTIME_BEHAVIOR_NOT_EXECUTED"]), "UNVERIFIED", "LOW", "RE-001", "POLICY", "Risks describe bounded inspection limits, not defects in the target project."),
    TECHNICAL_DEBT: unknown(projectId, now, evidenceList, "TECHNICAL_DEBT"),
    UNKNOWN_AREAS: claim(projectId, now, evidenceList, list(["DOMAIN", "SUBDOMAIN", "KNOWN_FAILURES", "TECHNICAL_DEBT", "DEPLOYMENT_RUNTIME_BEHAVIOR"]), "UNKNOWN", "NONE", "RE-001", "POLICY", "These areas require evidence not available from deterministic read-only discovery."),
  };
}

function understandingDirectory(root: string, projectId: string): string { return join(root, "artifacts", "portfolio", "understanding", projectId); }
export function reverseEngineeringResultPath(root: string, projectId: string): string { if (!PROJECT_ID.test(projectId)) throw new Error("Invalid project ID."); return join(understandingDirectory(root, projectId), "understanding.json"); }
export function reverseEngineeringLedgerPath(root: string, projectId: string): string { if (!PROJECT_ID.test(projectId)) throw new Error("Invalid project ID."); return join(understandingDirectory(root, projectId), "understanding-ledger.jsonl"); }

export async function reverseEngineerProject(root: string, projectId: string, now: () => Date = () => new Date()): Promise<ReverseEngineeringResult> {
  if (!PROJECT_ID.test(projectId)) throw new Error("Invalid project ID.");
  const workspace = registeredProjectWorkspace(root, projectId);
  if (!workspace) throw new Error(`Project ${projectId} is not registered with a readable allowlisted workspace.`);
  const inspectedAt = iso(now);
  const profile = new UniversalProjectOperator(root).profile(projectId);
  if (!profile) throw new Error(`Project ${projectId} has no canonical profile.`);
  const scan = scanWorkspace(workspace);
  const packages = readPackages(workspace, scan);
  const revision = await sourceRevision(workspace);
  const evidenceList: UnderstandingEvidence[] = [];
  const conflicts: UnderstandingConflict[] = [];
  const understanding = buildModel(projectId, profile, workspace, scan, packages, revision, inspectedAt, evidenceList, conflicts);
  const relationships: UnderstandingRelationship[] = [];
  const componentEvidence = evidence(projectId, "RELATIONSHIP", "package.json", "Package manifests define component boundaries for the normalized map.", "DERIVED", inspectedAt);
  evidenceList.push(componentEvidence);
  for (const component of Array.isArray(understanding.COMPONENTS.VALUE) ? understanding.COMPONENTS.VALUE : []) relationships.push(relationship(component, "DEPENDS_ON", "declared dependencies", "package.json", componentEvidence.EVIDENCE_ID, inspectedAt));
  if (understanding.APIS.STATUS !== "UNKNOWN") relationships.push(relationship("components", "EXPOSES", "API candidates", "route/controller filenames", understanding.APIS.EVIDENCE[0] ?? "RE-001", inspectedAt));
  if (understanding.DATA_STORES.STATUS !== "UNKNOWN") relationships.push(relationship("components", "STORES", "data-store candidates", "manifest/schema filenames", understanding.DATA_STORES.EVIDENCE[0] ?? "RE-001", inspectedAt));
  const unknownAreas = [understanding.DOMAIN, understanding.SUBDOMAIN, understanding.KNOWN_FAILURES, understanding.TECHNICAL_DEBT, understanding.DEPLOYMENT].filter((item) => item.STATUS === "UNKNOWN" || item.STATUS === "UNVERIFIED");
  const result: ReverseEngineeringResult = {
    SCHEMA: "RE-001.v0.1",
    PROJECT_ID: projectId,
    INSPECTED_AT: inspectedAt,
    READ_ONLY: true,
    MODEL_CALLS: 0,
    SOURCE_REVISION: revision,
    PROFILE: profileView(profile),
    UNDERSTANDING: understanding,
    RELATIONSHIPS: relationships,
    EVIDENCE: evidenceList,
    CONFLICTS: conflicts,
    UNKNOWN_AREAS: unknownAreas,
    PROTECTION: { EXTERNAL_PROJECT_WRITES: 0, GIT_WRITES: 0, GIT_PUSHES: 0, DATABASE_WRITES: 0, EXTERNAL_INTEGRATION_CALLS: 0, SECRET_VALUES_RETURNED: 0 },
  };
  const directory = understandingDirectory(root, projectId);
  mkdirSync(directory, { recursive: true });
  writeFileAtomicSync(reverseEngineeringResultPath(root, projectId), `${JSON.stringify(result, null, 2)}\n`);
  const ledger = new AuditLedger(reverseEngineeringLedgerPath(root, projectId), () => inspectedAt);
  ledger.append("REVERSE_ENGINEERING_COMPLETED", {}, { PROJECT_ID: projectId, SOURCE_HEAD: revision.head, EVIDENCE_COUNT: evidenceList.length, CONFLICT_COUNT: conflicts.length, MODEL_CALLS: 0, EXTERNAL_PROJECT_WRITES: 0 });
  return result;
}

export function readReverseEngineeringResult(root: string, projectId: string): ReverseEngineeringResult | null {
  try { return existsSync(reverseEngineeringResultPath(root, projectId)) ? JSON.parse(readFileSync(reverseEngineeringResultPath(root, projectId), "utf8")) as ReverseEngineeringResult : null; } catch { return null; }
}

export function reverseEngineeringProjectScopeAllowed(principal: AuthenticatedPrincipal, root: string, projectId: string): boolean {
  if (!registeredProjectWorkspace(root, projectId)) return false;
  return principal.scope.projectIds.includes("PRJ-PHASE1000" as AuthenticatedPrincipal["scope"]["projectIds"][number]) || principal.scope.projectIds.includes(projectId as AuthenticatedPrincipal["scope"]["projectIds"][number]);
}
