import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { writeFileAtomicSync } from "../../atomic-file.js";
import { basename, dirname, join, relative, resolve } from "node:path";
import { listFiles, runGit } from "../../../../engineering-executor/src/workspace.js";
import { isProjectId } from "../error-intelligence.js";
import { docsDecision } from "../human-actions.js";
import { assertPortable } from "./checkpoint.js";
import { PROJECT_STATE_FILES, ProjectStateError, ProjectStateStore, UNKNOWN, type BuntyProjectRecord } from "./project-state.js";
import { PortfolioStore } from "./portfolio.js";

/**
 * Project import (CAP-MP-007). Inspection is strictly read-only: it reads the repository and writes a proposal into
 * BUNTY's own artifacts. Nothing is written into the external project until a human confirms, and even then only the
 * missing `.bunty/` files are created. Completion is never estimated: it stays UNKNOWN until evidence exists.
 */
export interface ImportProposal {
  readonly SCHEMA: 1;
  readonly PROJECT_ID: string;
  readonly NAME: string;
  readonly MODE: "READ_ONLY_INSPECTION";
  readonly REQUIRES_HUMAN_CONFIRMATION: true;
  readonly SOURCE: { readonly IS_GIT: boolean; readonly HEAD: string; readonly BRANCH: string; readonly UNCOMMITTED_CHANGES: number | typeof UNKNOWN };
  readonly FINDINGS: {
    readonly README: boolean;
    readonly PACKAGE_MANIFESTS: readonly string[];
    readonly SCRIPTS: readonly string[];
    readonly DOCS: readonly string[];
    readonly ARCHITECTURE_DOCS: readonly string[];
    readonly ROADMAP_CANDIDATES: readonly string[];
    readonly BACKLOG_CANDIDATES: readonly string[];
    readonly TEST_FILES: number;
    readonly DEPLOYMENT_HINTS: readonly string[];
    readonly EXISTING_BUNTY_STATE: string | null;
    readonly FILES_SCANNED: number;
  };
  readonly COMPLETION: typeof UNKNOWN;
  readonly CURRENT_PHASE: typeof UNKNOWN;
  readonly PROPOSED_FILES: readonly string[];
  readonly WARNINGS: readonly string[];
  readonly INSPECTED_AT: string;
}

export function importProposalPath(buntyRoot: string, projectId: string): string {
  return join(buntyRoot, "artifacts", "portfolio", "imports", `${projectId}.proposal.json`);
}

export function deriveProjectId(projectPath: string): string {
  const slug = basename(resolve(projectPath)).toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return `PRJ-${slug || "UNNAMED"}`;
}

const DEPLOYMENT_FILES = /^(vercel\.json|netlify\.toml|Dockerfile|docker-compose[^/]*\.ya?ml|fly\.toml|render\.yaml|Procfile|app\.yaml|serverless\.ya?ml)$/i;
const TEST_FILE = /(^|\/)(tests?|__tests__|spec)\/|\.(test|spec)\.[cm]?[jt]sx?$|_test\.(go|py)$|^test_.*\.py$/i;

async function gitFacts(path: string): Promise<ImportProposal["SOURCE"]> {
  if (!existsSync(join(path, ".git"))) return { IS_GIT: false, HEAD: UNKNOWN, BRANCH: UNKNOWN, UNCOMMITTED_CHANGES: UNKNOWN };
  const head = await runGit(["rev-parse", "HEAD"], path);
  const branch = await runGit(["rev-parse", "--abbrev-ref", "HEAD"], path);
  const status = await runGit(["status", "--porcelain"], path);
  return {
    IS_GIT: true,
    HEAD: head.exitCode === 0 ? head.stdout.trim() : UNKNOWN,
    BRANCH: branch.exitCode === 0 ? branch.stdout.trim() : UNKNOWN,
    UNCOMMITTED_CHANGES: status.exitCode === 0 ? status.stdout.split(/\r?\n/).filter(Boolean).length : UNKNOWN,
  };
}

/** Read-only inspection of a repository. Returns the proposal; writes it (and the machine-local location) only into BUNTY's artifacts. */
export async function inspectProject(input: { buntyRoot: string; projectPath: string; projectId?: string; now?: () => Date }): Promise<ImportProposal> {
  const path = resolve(input.projectPath);
  if (!existsSync(path) || !statSync(path).isDirectory()) throw new ProjectStateError("PROJECT_STATE_MISSING", "The project path does not exist or is not a directory.");
  if (resolve(input.buntyRoot) === path) throw new ProjectStateError("PROJECT_NOT_ALLOWED", "BUNTY itself is PRJ-BUNTY and is not imported; its state lives in docs/ and .bunty/ already.");
  const projectId = input.projectId ?? deriveProjectId(path);
  if (!isProjectId(projectId) || projectId === "PRJ-BUNTY") throw new ProjectStateError("PROJECT_NOT_ALLOWED", `${projectId} is not an importable project ID.`);
  const warnings: string[] = [];

  const files = listFiles(path, 5000)
    .map((file) => relative(path, file).replaceAll("\\", "/"))
    .filter((file) => !/^(dist|build|out|coverage|\.next|vendor)\//.test(file));
  if (files.length >= 5000) warnings.push("Large repository: only the first 5000 files were scanned.");
  const topLevel = (pattern: RegExp) => files.filter((file) => !file.includes("/") && pattern.test(file));
  const docs = files.filter((file) => /^docs\/[^/]+\.(md|mdx|txt)$/i.test(file)).slice(0, 50);
  const anywhere = (pattern: RegExp) => files.filter((file) => /\.(md|mdx|json|ya?ml|txt)$/i.test(file) && pattern.test(basename(file))).slice(0, 20);
  const manifests = files.filter((file) => /(^|\/)(package\.json|pyproject\.toml|requirements\.txt|go\.mod|Cargo\.toml|pom\.xml|build\.gradle)$/.test(file) && file.split("/").length <= 2);

  let scripts: string[] = [];
  if (manifests.includes("package.json")) {
    try {
      scripts = Object.keys((JSON.parse(readFileSync(join(path, "package.json"), "utf8")) as { scripts?: Record<string, string> }).scripts ?? {});
    } catch {
      warnings.push("package.json could not be parsed.");
    }
  }

  let existing: string | null = null;
  if (existsSync(join(path, ".bunty", "PROJECT.json"))) {
    try {
      existing = String((JSON.parse(readFileSync(join(path, ".bunty", "PROJECT.json"), "utf8")) as { PROJECT_ID?: unknown }).PROJECT_ID ?? UNKNOWN);
    } catch {
      existing = UNKNOWN;
    }
    if (existing !== projectId) warnings.push(`The repository already declares ${existing}; import as ${projectId} is refused at confirmation.`);
  }

  const source = await gitFacts(path);
  if (!source.IS_GIT) warnings.push("Not a git repository: BUNTY cannot track commits here until it is.");
  if (typeof source.UNCOMMITTED_CHANGES === "number" && source.UNCOMMITTED_CHANGES > 0) warnings.push(`${source.UNCOMMITTED_CHANGES} uncommitted change(s) present; they belong to the owner and are not touched.`);

  const proposal: ImportProposal = {
    SCHEMA: 1,
    PROJECT_ID: projectId,
    NAME: basename(path),
    MODE: "READ_ONLY_INSPECTION",
    REQUIRES_HUMAN_CONFIRMATION: true,
    SOURCE: source,
    FINDINGS: {
      README: topLevel(/^readme(\.\w+)?$/i).length > 0,
      PACKAGE_MANIFESTS: manifests,
      SCRIPTS: scripts,
      DOCS: docs,
      ARCHITECTURE_DOCS: anywhere(/architecture|design/i),
      ROADMAP_CANDIDATES: anywhere(/roadmap/i),
      BACKLOG_CANDIDATES: anywhere(/backlog|todo/i),
      TEST_FILES: files.filter((file) => TEST_FILE.test(file)).length,
      DEPLOYMENT_HINTS: [...files.filter((file) => DEPLOYMENT_FILES.test(basename(file)) && file.split("/").length <= 2), ...files.filter((file) => /^\.github\/workflows\//.test(file))].slice(0, 20),
      EXISTING_BUNTY_STATE: existing,
      FILES_SCANNED: files.length,
    },
    COMPLETION: UNKNOWN,
    CURRENT_PHASE: UNKNOWN,
    PROPOSED_FILES: Object.values(PROJECT_STATE_FILES).map((file) => `.bunty/${file}`),
    WARNINGS: warnings,
    INSPECTED_AT: (input.now ?? (() => new Date()))().toISOString(),
  };
  assertPortable(proposal, "import proposal");
  new PortfolioStore(input.buntyRoot).setLocation(projectId, path);
  const target = importProposalPath(input.buntyRoot, projectId);
  mkdirSync(dirname(target), { recursive: true });
  writeFileAtomicSync(target, `${JSON.stringify(proposal, null, 2)}\n`);
  return proposal;
}

export interface ConfirmedImport {
  readonly projectId: string;
  readonly created: readonly string[];
  readonly kept: readonly string[];
}

/**
 * Human-confirmed import: creates only the missing `.bunty/` files in the inspected repository. Requires the
 * proposal from a prior inspection of the same path and refuses a repository that already belongs to another project.
 */
export function confirmImport(input: { buntyRoot: string; projectId: string; confirmedBy: string; now?: () => Date }): ConfirmedImport {
  if (!/^USR-[A-Z0-9]{10,}$/.test(input.confirmedBy)) throw new ProjectStateError("PROJECT_NOT_ALLOWED", "Import confirmation requires a human identity (--as USR-...).");
  const proposalFile = importProposalPath(input.buntyRoot, input.projectId);
  if (!existsSync(proposalFile)) throw new ProjectStateError("PROJECT_STATE_MISSING", `No inspection found for ${input.projectId}; run project import <repo-path> first.`);
  const proposal = JSON.parse(readFileSync(proposalFile, "utf8")) as ImportProposal;
  const portfolio = new PortfolioStore(input.buntyRoot);
  const location = portfolio.locationOf(input.projectId);
  if (proposal.PROJECT_ID !== input.projectId || !location) throw new ProjectStateError("PROJECT_NOT_ALLOWED", `The inspection on record does not match ${input.projectId}.`);
  if (proposal.FINDINGS.EXISTING_BUNTY_STATE && proposal.FINDINGS.EXISTING_BUNTY_STATE !== input.projectId) {
    throw new ProjectStateError("PROJECT_NOT_ALLOWED", `The repository already belongs to ${proposal.FINDINGS.EXISTING_BUNTY_STATE}; cross-project import is refused.`);
  }
  const at = (input.now ?? (() => new Date()))().toISOString();
  const store = new ProjectStateStore(location, input.projectId);
  const record: BuntyProjectRecord = { SCHEMA: 1, PROJECT_ID: input.projectId, NAME: proposal.NAME, TRUTH: "PROJECT_LOCAL", CANONICAL_SOURCES: {}, IMPORT_CONFIRMED_BY: input.confirmedBy, CREATED_AT: at };
  const created = store.initialize(record, at, {
    currentState: {
      ...(store.exists() ? store.currentState() : {
        SCHEMA: 1,
        PROJECT_ID: input.projectId,
        CURRENT_PHASE: UNKNOWN,
        CURRENT_MISSION: UNKNOWN,
        CURRENT_SLICE: UNKNOWN,
        LAST_COMPLETED_MISSION: UNKNOWN,
        COMPLETED_WORK: [],
        PENDING_WORK: [],
        BLOCKERS: [],
        KNOWN_ERRORS: [],
        KNOWN_BAD_APPROACHES: [],
        LAST_APPROVED_COMMIT: UNKNOWN,
        DEPLOYMENT_STATE: proposal.FINDINGS.DEPLOYMENT_HINTS.length > 0 ? `HINTS_FOUND (${proposal.FINDINGS.DEPLOYMENT_HINTS.length}); status ${UNKNOWN}` : UNKNOWN,
        VERIFICATION_LEVEL: UNKNOWN,
      }),
      NEXT_RECOMMENDED_ACTION: `${docsDecision("PROJECT_STATE_REVIEW", "review .bunty/ and record the roadmap and backlog")} Then ${docsDecision("PROJECT_ENABLEMENT", `enable governed execution for ${input.projectId}`)}`,
      UPDATED_AT: at,
    },
  });
  const all = Object.keys(PROJECT_STATE_FILES) as (keyof typeof PROJECT_STATE_FILES)[];
  portfolio.upsert({ PROJECT_ID: input.projectId, NAME: proposal.NAME, STATUS: "IMPORTED", CURRENT_MISSION: UNKNOWN, NEXT_ACTION: docsDecision("PROJECT_STATE_REVIEW", "review the new .bunty/ state"), LAST_APPROVED_COMMIT: UNKNOWN, LAST_RUN_AT: at, LAST_OUTCOME: "IMPORT_CONFIRMED" });
  return {
    projectId: input.projectId,
    created: created.map((file) => `.bunty/${PROJECT_STATE_FILES[file]}`),
    kept: all.filter((file) => !created.includes(file)).map((file) => `.bunty/${PROJECT_STATE_FILES[file]}`),
  };
}
