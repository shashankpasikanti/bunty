import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import type { BuntyId } from "../../../packages/contracts/src/ids.js";
import { engineeringProjects, executorRoot, runGit } from "../../engineering-executor/src/index.js";
import { ledgerPath, readLedger } from "./audit-ledger.js";
import { systemProcessProbe, type ProcessProbe } from "./process-identity.js";
import { activeRunHolder, governedWorkOrder } from "./run-state.js";
import type { WorkOrder } from "./work-order.js";

/**
 * DEC-041 workspace janitor. Every executor worktree (`artifacts/executor/worktrees/RUN-*`), its registration and its
 * `bunty/run-*` branch, and leftover temp files of the control plane are classified:
 *
 * - ACTIVE: referenced by a work order whose run lock is held by a live process, owned by a live process, or younger than
 *   the safety age (it may be in creation by a process that holds no lock yet);
 * - PRESERVED: referenced by a work order that is not terminal, cannot be read, or is ACCEPTED and not yet merged;
 * - ORPHANED: everything else.
 *
 * Only ORPHANED items are removed, and only with `--apply`. `bunty/accepted/*` branches, ledgers, patches, everything under
 * `artifacts/self-dev`, and certification evidence are never touched. An accepted commit survives its run branch because
 * `bunty/accepted/<WORK_ID>` points at it. Each applied sweep is recorded in `artifacts/phase5/<PRJ>/janitor.jsonl`.
 */
export type JanitorClass = "ACTIVE" | "PRESERVED" | "ORPHANED";
export type JanitorItemKind = "WORKTREE" | "BRANCH" | "TEMP_FILE";

export interface JanitorItem {
  readonly kind: JanitorItemKind;
  readonly id: string;
  readonly path?: string;
  readonly repository?: string;
  readonly class: JanitorClass;
  readonly reason: string;
  readonly action: "KEPT" | "WOULD_REMOVE" | "REMOVED" | "FAILED";
  readonly detail?: string;
}

export interface JanitorReport {
  readonly mode: "DRY_RUN" | "APPLY";
  readonly at: string;
  readonly items: readonly JanitorItem[];
  readonly counts: Readonly<Record<JanitorClass | "REMOVED" | "FAILED", number>>;
}

export interface JanitorOptions {
  readonly root: string;
  readonly projectId: string;
  readonly apply: boolean;
  readonly now?: () => string;
  /** Items younger than this are ACTIVE: another process may be creating them. */
  readonly minAgeMs?: number;
  /** The repositories whose worktrees and run branches are swept; defaults to every registered project repository. */
  readonly repositories?: readonly string[];
  readonly probe?: ProcessProbe;
}

const DEFAULT_MIN_AGE_MS = 2 * 60 * 60 * 1000;
const RUN_DIR = /^RUN-[A-Z0-9]{10,}$/;
const RUN_BRANCH = /^bunty\/run-[a-z0-9]{10,}$/;
const NON_TERMINAL = new Set(["DRAFT", "READY", "RUNNING", "PROPOSED", "HUMAN_REVIEW_REQUIRED"]);
const UNIQUE_TEMP = /\.(\d+)\.[0-9a-f]{16}\.tmp$/;

const samePath = (a: string, b: string) => (process.platform === "win32" ? resolve(a).toLowerCase() === resolve(b).toLowerCase() : resolve(a) === resolve(b));

interface RunReference {
  readonly class: Exclude<JanitorClass, "ORPHANED">;
  readonly reason: string;
}

/** What the governed evidence says about every RUN-ID it mentions; the strongest claim wins (ACTIVE over PRESERVED). */
async function runReferences(root: string, repositories: readonly string[]): Promise<Map<string, RunReference | null>> {
  const references = new Map<string, RunReference | null>();
  const claim = (runId: string, reference: RunReference | null) => {
    const current = references.get(runId);
    if (current?.class === "ACTIVE") return;
    if (reference === null && current) return;
    references.set(runId, reference);
  };
  const selfDev = join(root, "artifacts", "self-dev");
  if (!existsSync(selfDev)) return references;
  for (const workId of readdirSync(selfDev).filter((name) => /^WORK-[A-Z0-9]{10,}$/.test(name))) {
    const ledger = ledgerPath(root, workId as BuntyId<"WORK">);
    const raw = existsSync(ledger) ? readFileSync(ledger, "utf8") : "";
    const runIds = [...new Set(raw.match(/RUN-[A-Z0-9]{10,}/g) ?? [])];
    if (runIds.length === 0) continue;
    let reference: RunReference | null;
    if (activeRunHolder(root, workId) !== null) {
      reference = { class: "ACTIVE", reason: `${workId} is running in a live process` };
    } else {
      try {
        const recorded = JSON.parse(readFileSync(join(selfDev, workId, "work-order.json"), "utf8")) as WorkOrder;
        const entries = readLedger(ledger);
        const status = governedWorkOrder(recorded, entries).order.STATUS;
        if (NON_TERMINAL.has(status)) reference = { class: "PRESERVED", reason: `${workId} is ${status}` };
        else if (status === "ACCEPTED") {
          const approved = entries.filter((entry) => entry.event === "DECISION_APPROVED").at(-1);
          const commit = (approved?.ids as { COMMIT_ID?: string } | undefined)?.COMMIT_ID ?? (approved?.data as { COMMIT_ID?: string } | undefined)?.COMMIT_ID;
          const merged = commit ? await isMergedAnywhere(commit, repositories) : false;
          reference = merged ? null : { class: "PRESERVED", reason: `${workId} is ACCEPTED and not merged yet` };
        } else reference = null;
      } catch (error) {
        reference = { class: "PRESERVED", reason: `${workId} cannot be read (${error instanceof Error ? error.message.slice(0, 80) : String(error)}); kept` };
      }
    }
    for (const runId of runIds) claim(runId, reference);
  }
  return references;
}

async function isMergedAnywhere(commit: string, repositories: readonly string[]): Promise<boolean> {
  if (!/^[0-9a-f]{40}$/.test(commit)) return false;
  for (const repository of repositories) {
    if ((await runGit(["merge-base", "--is-ancestor", commit, "HEAD"], repository)).exitCode === 0) return true;
  }
  return false;
}

interface Registration {
  readonly path: string;
  readonly repository: string;
}

async function registeredWorktrees(repositories: readonly string[], worktreesDir: string): Promise<Map<string, Registration>> {
  const found = new Map<string, Registration>();
  for (const repository of repositories) {
    const listed = await runGit(["worktree", "list", "--porcelain"], repository);
    if (listed.exitCode !== 0) continue;
    for (const line of listed.stdout.split(/\r?\n/)) {
      if (!line.startsWith("worktree ")) continue;
      const path = resolve(line.slice("worktree ".length).trim());
      const name = path.split(/[\\/]/).at(-1) ?? "";
      if (RUN_DIR.test(name) && samePath(resolve(path, ".."), worktreesDir)) found.set(name, { path, repository });
    }
  }
  return found;
}

function ageMs(path: string): number {
  try {
    return Date.now() - statSync(path).mtimeMs;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

function tempFiles(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) tempFiles(full, out);
    else if (entry.isFile() && entry.name.endsWith(".tmp")) out.push(full);
  }
  return out;
}

export function defaultRepositories(root: string): readonly string[] {
  const seen: string[] = [];
  for (const project of engineeringProjects(root)) {
    if (existsSync(join(project.repository, ".git")) && !seen.some((path) => samePath(path, project.repository))) seen.push(resolve(project.repository));
  }
  return seen;
}

export async function sweepWorkspace(options: JanitorOptions): Promise<JanitorReport> {
  const { root, apply } = options;
  const now = options.now ?? (() => new Date().toISOString());
  const minAge = options.minAgeMs ?? DEFAULT_MIN_AGE_MS;
  const probe = options.probe ?? systemProcessProbe;
  const repositories = options.repositories ?? defaultRepositories(root);
  const worktreesDir = join(executorRoot(root), "worktrees");
  const references = await runReferences(root, repositories);
  const registrations = await registeredWorktrees(repositories, worktreesDir);
  const items: JanitorItem[] = [];

  const classify = (runId: string, path: string | undefined): { readonly class: JanitorClass; readonly reason: string } => {
    const reference = references.get(runId);
    if (reference) return reference;
    if (path && ageMs(path) < minAge) return { class: "ACTIVE", reason: "created recently; another process may still be using it" };
    return { class: "ORPHANED", reason: reference === null ? "its work order is finished" : "no work order references it" };
  };

  const runIds = new Set<string>([...registrations.keys()]);
  if (existsSync(worktreesDir)) for (const name of readdirSync(worktreesDir)) if (RUN_DIR.test(name)) runIds.add(name);
  const worktreeClass = new Map<string, JanitorClass>();
  for (const runId of [...runIds].sort()) {
    const path = join(worktreesDir, runId);
    const registration = registrations.get(runId);
    const verdict = classify(runId, existsSync(path) ? path : undefined);
    worktreeClass.set(runId, verdict.class);
    const base = { kind: "WORKTREE" as const, id: runId, path, ...(registration ? { repository: registration.repository } : {}), class: verdict.class, reason: verdict.reason };
    if (verdict.class !== "ORPHANED") items.push({ ...base, action: "KEPT" });
    else if (!apply) items.push({ ...base, action: "WOULD_REMOVE" });
    else items.push({ ...base, ...(await removeWorktree(path, registration)) });
  }
  if (apply) for (const repository of repositories) await runGit(["worktree", "prune"], repository);

  for (const repository of repositories) {
    const listed = await runGit(["for-each-ref", "--format=%(refname:short)", "refs/heads/bunty/"], repository);
    if (listed.exitCode !== 0) continue;
    for (const branch of listed.stdout.split(/\r?\n/).map((line) => line.trim()).filter((line) => RUN_BRANCH.test(line))) {
      const runId = `RUN-${branch.slice("bunty/run-".length).toUpperCase()}`;
      const known = worktreeClass.get(runId);
      const verdict = known ? { class: known, reason: known === "ORPHANED" ? "its worktree is orphaned" : `its worktree is ${known}` } : classify(runId, undefined);
      const base = { kind: "BRANCH" as const, id: branch, repository, class: verdict.class, reason: verdict.reason };
      if (verdict.class !== "ORPHANED") items.push({ ...base, action: "KEPT" });
      else if (!apply) items.push({ ...base, action: "WOULD_REMOVE" });
      else {
        const deleted = await runGit(["branch", "-D", branch], repository);
        items.push({ ...base, action: deleted.exitCode === 0 ? "REMOVED" : "FAILED", ...(deleted.exitCode === 0 ? {} : { detail: deleted.stderr.trim().slice(0, 200) }) });
      }
    }
  }

  for (const file of [...tempFiles(join(root, "artifacts", "phase5")), ...tempFiles(join(root, ".bunty"))]) {
    const pid = UNIQUE_TEMP.exec(file)?.[1];
    const verdict: { class: JanitorClass; reason: string } =
      pid !== undefined && probe.alive(Number(pid)) ? { class: "ACTIVE", reason: `owned by live process ${pid}` }
      : pid === undefined && ageMs(file) < minAge ? { class: "ACTIVE", reason: "written recently by a process that recorded no pid" }
      : { class: "ORPHANED", reason: pid !== undefined ? `its process ${pid} is gone` : "an interrupted write left it" };
    const base = { kind: "TEMP_FILE" as const, id: file.slice(root.length + 1).replace(/\\/g, "/"), path: file, class: verdict.class, reason: verdict.reason };
    if (verdict.class !== "ORPHANED") items.push({ ...base, action: "KEPT" });
    else if (!apply) items.push({ ...base, action: "WOULD_REMOVE" });
    else {
      rmSync(file, { force: true });
      items.push({ ...base, action: existsSync(file) ? "FAILED" : "REMOVED" });
    }
  }

  const count = (predicate: (item: JanitorItem) => boolean) => items.filter(predicate).length;
  const report: JanitorReport = {
    mode: apply ? "APPLY" : "DRY_RUN",
    at: now(),
    items,
    counts: {
      ACTIVE: count((item) => item.class === "ACTIVE"),
      PRESERVED: count((item) => item.class === "PRESERVED"),
      ORPHANED: count((item) => item.class === "ORPHANED"),
      REMOVED: count((item) => item.action === "REMOVED"),
      FAILED: count((item) => item.action === "FAILED"),
    },
  };
  if (apply) {
    const dir = join(root, "artifacts", "phase5", options.projectId);
    mkdirSync(dir, { recursive: true });
    appendFileSync(
      join(dir, "janitor.jsonl"),
      `${JSON.stringify({ at: report.at, mode: report.mode, counts: report.counts, removed: items.filter((item) => item.action === "REMOVED").map((item) => `${item.kind}:${item.id}`), failed: items.filter((item) => item.action === "FAILED").map((item) => ({ item: `${item.kind}:${item.id}`, detail: item.detail ?? "" })), modelCalls: 0 })}\n`,
      "utf8",
    );
  }
  return report;
}

async function removeWorktree(path: string, registration: Registration | undefined): Promise<Pick<JanitorItem, "action" | "detail">> {
  if (registration) {
    const removed = await runGit(["worktree", "remove", "--force", registration.path], registration.repository, 120_000);
    if (removed.exitCode !== 0 && existsSync(path)) return { action: "FAILED", detail: removed.stderr.trim().slice(0, 200) };
  }
  if (existsSync(path)) {
    try {
      rmSync(path, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
    } catch (error) {
      return { action: "FAILED", detail: error instanceof Error ? error.message.slice(0, 200) : String(error) };
    }
  }
  return existsSync(path) ? { action: "FAILED", detail: "the directory is still present" } : { action: "REMOVED" };
}

/** One line per class for operators and autopilot evidence. */
export function summarizeSweep(report: JanitorReport): string {
  const removed = (kind: JanitorItemKind) => report.items.filter((item) => item.kind === kind && item.action === (report.mode === "APPLY" ? "REMOVED" : "WOULD_REMOVE")).length;
  return `JANITOR ${report.mode}: ${report.mode === "APPLY" ? "removed" : "would remove"} ${removed("WORKTREE")} worktree(s), ${removed("BRANCH")} run branch(es), ${removed("TEMP_FILE")} temp file(s); kept ${report.counts.PRESERVED} preserved and ${report.counts.ACTIVE} active; ${report.counts.FAILED} failed`;
}
