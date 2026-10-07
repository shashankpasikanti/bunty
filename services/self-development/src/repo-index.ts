import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { isSecretPath, runGit } from "../../engineering-executor/src/index.js";
import { isFrozenPath, protectedMatch } from "./protected-boundary.js";

export type RepoFileKind = "SOURCE" | "TEST" | "FIXTURE" | "DOC" | "CONFIG" | "SCRIPT" | "OTHER";

export interface RepoFileEntry {
  readonly path: string;
  readonly module: string;
  readonly kind: RepoFileKind;
  readonly bytes: number;
  /** Workspace-relative paths of local files this file imports. */
  readonly imports: readonly string[];
  readonly exports: readonly string[];
  readonly frozen: boolean;
  readonly protectedReason?: string;
  readonly securitySensitive: boolean;
}

export type RepositoryIndexSource = "GIT" | "WORKING_TREE";

export interface RepositoryIndex {
  readonly revision: string;
  /** GIT: a committed revision. WORKING_TREE: files on disk, only when Git metadata is unreachable and the caller allowed it. */
  readonly source: RepositoryIndexSource;
  readonly indexHash: string;
  readonly files: readonly RepoFileEntry[];
  readonly modules: readonly { readonly name: string; readonly files: number; readonly sources: number; readonly tests: number }[];
  /** Source path -> test files that import it. */
  readonly testsBySource: Readonly<Record<string, readonly string[]>>;
  readonly docs: readonly { readonly path: string; readonly title: string; readonly keywords: readonly string[] }[];
}

const codeExtension = /\.(ts|tsx|mts|js|mjs|cjs|jsx)$/i;
const excludedPrefixes = ["artifacts/", "dist/", "node_modules/", ".next/"];
const maxIndexedBytes = 400_000;

function moduleOf(path: string): string {
  const parts = path.split("/");
  if (parts.length > 2 && ["packages", "services", "apps", "intelligence"].includes(parts[0] ?? "")) return `${parts[0]}/${parts[1]}`;
  return parts.length > 1 ? (parts[0] ?? path) : "(root)";
}

function kindOf(path: string): RepoFileKind {
  if (/^tests?\/fixtures\//i.test(path) || path.startsWith("test-fixtures/")) return "FIXTURE";
  if (/(^|\/)tests?\/.+\.test\.[cm]?[jt]sx?$/i.test(path) || /\.test\.[cm]?[jt]sx?$/i.test(path)) return "TEST";
  if (path.startsWith("scripts/")) return "SCRIPT";
  if (/\.md$/i.test(path)) return "DOC";
  if (/\.(json|ya?ml|toml)$|(^|\/)\.[a-z]+rc$|(^|\/)(dockerfile|docker-compose[^/]*)$/i.test(path)) return "CONFIG";
  if (codeExtension.test(path)) return "SOURCE";
  return "OTHER";
}

const securityPattern = /(auth|security|secret|credential|permission|rbac|approval|gateway|sandbox|injection|policy|audit)/i;

function resolveImport(from: string, specifier: string, known: ReadonlySet<string>): string | undefined {
  if (!specifier.startsWith(".")) return undefined;
  const base = posix.normalize(posix.join(posix.dirname(from), specifier));
  const candidates = [base, base.replace(/\.js$/, ".ts"), base.replace(/\.js$/, ".tsx"), base.replace(/\.mjs$/, ".mts"), `${base}.ts`, `${base}.tsx`, `${base}.js`, `${base}/index.ts`, `${base}/index.js`];
  return candidates.find((candidate) => known.has(candidate));
}

const importPattern = /(?:import|export)\s[^'"`;]*?from\s*["']([^"']+)["']|import\s*\(\s*["']([^"']+)["']\s*\)|import\s+["']([^"']+)["']/g;
const exportPattern = /export\s+(?:declare\s+)?(?:default\s+)?(?:async\s+)?(?:function\*?|class|const|let|var|interface|type|enum)\s+([A-Za-z0-9_$]+)/g;

export function parseImportsExports(path: string, content: string, known: ReadonlySet<string>): { imports: string[]; exports: string[] } {
  const imports = new Set<string>();
  for (const match of content.matchAll(importPattern)) {
    const resolved = resolveImport(path, match[1] ?? match[2] ?? match[3] ?? "", known);
    if (resolved) imports.add(resolved);
  }
  const exports = new Set<string>();
  for (const match of content.matchAll(exportPattern)) if (match[1]) exports.add(match[1]);
  return { imports: [...imports].sort(), exports: [...exports].sort() };
}

const stopWords = new Set(["the", "and", "for", "with", "this", "that", "from", "are", "not", "but", "into", "only", "when", "each", "must", "will", "have", "has", "its", "all", "any", "can", "use", "uses", "used", "was", "were", "been", "also", "than", "then", "they", "their", "which", "what", "does", "should"]);

export function keywordsOf(text: string, limit = 12): string[] {
  const counts = new Map<string, number>();
  for (const word of text.toLowerCase().match(/[a-z][a-z0-9-]{2,}/g) ?? []) {
    if (stopWords.has(word)) continue;
    counts.set(word, (counts.get(word) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit).map(([word]) => word);
}

/** Reads many blobs at one revision through a single `git cat-file --batch` process. */
export function readRevisionFiles(root: string, revision: string, paths: readonly string[]): Promise<Map<string, string>> {
  return new Promise((resolveBlobs, reject) => {
    const child = spawn("git", ["cat-file", "--batch"], { cwd: root, windowsHide: true, env: { PATH: process.env.PATH ?? "", SystemRoot: process.env.SystemRoot ?? "", GIT_TERMINAL_PROMPT: "0", NODE_ENV: "production" } as NodeJS.ProcessEnv });
    const chunks: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.on("error", reject);
    child.on("close", () => {
      const buffer = Buffer.concat(chunks);
      const blobs = new Map<string, string>();
      let offset = 0;
      for (const path of paths) {
        const newline = buffer.indexOf(0x0a, offset);
        if (newline < 0) break;
        const header = buffer.subarray(offset, newline).toString("utf8");
        offset = newline + 1;
        const size = /^\S+ blob (\d+)$/.exec(header)?.[1];
        if (size === undefined) continue;
        const length = Number(size);
        blobs.set(path, buffer.subarray(offset, offset + length).toString("utf8"));
        offset += length + 1;
      }
      resolveBlobs(blobs);
    });
    child.stdin.end(paths.map((path) => `${revision}:${path}`).join("\n") + "\n");
  });
}

export async function resolveRevision(root: string, revision = "HEAD"): Promise<string> {
  const result = await runGit(["rev-parse", "--verify", `${revision}^{commit}`], root);
  if (result.exitCode !== 0) throw new Error(`Revision ${revision} cannot be resolved.`);
  return result.stdout.trim();
}

export interface RepositoryIndexOptions {
  /**
   * Only for environments where Git metadata is unreachable, such as an executor worktree mounted into a container whose
   * `.git` file points at a host path. Governance (orchestrator, CLI) never sets it, so it always indexes a committed revision.
   */
  readonly allowWorkingTreeFallback?: boolean;
}

const isReadable = (item: { readonly path: string; readonly bytes: number }): boolean => item.bytes <= maxIndexedBytes && (codeExtension.test(item.path) || /\.md$/i.test(item.path));

/** Deterministic index of a committed revision; the working tree is never read unless the fallback is explicitly allowed. */
export async function buildRepositoryIndex(root: string, revision = "HEAD", options: RepositoryIndexOptions = {}): Promise<RepositoryIndex> {
  let commit: string;
  try {
    commit = await resolveRevision(root, revision);
  } catch (error) {
    if (options.allowWorkingTreeFallback && revision === "HEAD") return buildWorkingTreeIndex(root);
    throw error;
  }
  const tree = await runGit(["ls-tree", "-r", "-l", "--full-tree", commit], root);
  if (tree.exitCode !== 0) throw new Error(`git ls-tree failed for ${commit}.`);
  const listed = tree.stdout
    .split(/\r?\n/)
    .map((line) => /^\d+ blob \S+\s+(\d+|-)\t(.+)$/.exec(line))
    .filter((match): match is RegExpExecArray => match !== null)
    .map((match) => ({ path: match[2] ?? "", bytes: Number(match[1]) || 0 }))
    .filter((item) => !excludedPrefixes.some((prefix) => item.path.startsWith(prefix)))
    .sort((a, b) => a.path.localeCompare(b.path));
  const blobs = await readRevisionFiles(root, commit, listed.filter(isReadable).map((item) => item.path));
  return indexFromListing(commit, "GIT", listed, blobs);
}

const workingTreeSkippedSegments = new Set([".git", "node_modules", ".next"]);

/**
 * Indexes the files on disk with the same exclusions as the Git source. Secret paths are listed and classified but their
 * content is never read. The revision is reported as WORKING_TREE because no commit can be proven.
 */
export function buildWorkingTreeIndex(root: string): RepositoryIndex {
  const listed: { path: string; bytes: number }[] = [];
  const walk = (relative: string): void => {
    for (const entry of readdirSync(join(root, relative), { withFileTypes: true })) {
      if (workingTreeSkippedSegments.has(entry.name)) continue;
      const path = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (!excludedPrefixes.some((prefix) => `${path}/`.startsWith(prefix))) walk(path);
      } else if (entry.isFile() && !excludedPrefixes.some((prefix) => path.startsWith(prefix))) {
        listed.push({ path, bytes: statSync(join(root, path)).size });
      }
    }
  };
  walk("");
  listed.sort((a, b) => a.path.localeCompare(b.path));
  const contents = new Map<string, string>();
  for (const item of listed) if (isReadable(item) && !isSecretPath(item.path)) contents.set(item.path, readFileSync(join(root, item.path), "utf8"));
  return indexFromListing("WORKING_TREE", "WORKING_TREE", listed, contents);
}

function indexFromListing(revision: string, source: RepositoryIndexSource, listed: readonly { readonly path: string; readonly bytes: number }[], blobs: ReadonlyMap<string, string>): RepositoryIndex {
  const commit = revision;
  const known = new Set(listed.map((item) => item.path));
  const files: RepoFileEntry[] = [];
  const docs: { path: string; title: string; keywords: string[] }[] = [];
  for (const item of listed) {
    const content = blobs.get(item.path);
    const kind = kindOf(item.path);
    const parsed = content !== undefined && codeExtension.test(item.path) ? parseImportsExports(item.path, content, known) : { imports: [], exports: [] };
    const match = protectedMatch(item.path);
    files.push({
      path: item.path,
      module: moduleOf(item.path),
      kind,
      bytes: item.bytes,
      imports: parsed.imports,
      exports: parsed.exports,
      frozen: isFrozenPath(item.path),
      ...(match ? { protectedReason: `${match.category}: ${match.reason}` } : {}),
      securitySensitive: match !== undefined || securityPattern.test(item.path),
    });
    if (kind === "DOC" && content !== undefined) {
      const title = /^#\s+(.+)$/m.exec(content)?.[1]?.trim() ?? item.path;
      docs.push({ path: item.path, title, keywords: keywordsOf(`${title} ${title} ${content.slice(0, 4000)}`) });
    }
  }
  const byPath = new Map(files.map((file) => [file.path, file]));
  const testsBySource: Record<string, string[]> = {};
  for (const file of files.filter((entry) => entry.kind === "TEST")) {
    const targets = new Set<string>();
    for (const target of file.imports) {
      targets.add(target);
      if (/\/index\.[cm]?[jt]s$/.test(target)) for (const reexported of byPath.get(target)?.imports ?? []) targets.add(reexported);
    }
    for (const target of [...targets].sort()) (testsBySource[target] ??= []).push(file.path);
  }
  const moduleMap = new Map<string, { files: number; sources: number; tests: number }>();
  for (const file of files) {
    const current = moduleMap.get(file.module) ?? { files: 0, sources: 0, tests: 0 };
    current.files += 1;
    if (file.kind === "SOURCE") current.sources += 1;
    if (file.kind === "TEST") current.tests += 1;
    moduleMap.set(file.module, current);
  }
  const modules = [...moduleMap.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([name, counts]) => ({ name, ...counts }));
  const body = { revision: commit, source, files, modules, testsBySource, docs };
  const indexHash = createHash("sha256").update(JSON.stringify(body)).digest("hex");
  return { revision: commit, source, indexHash, files, modules, testsBySource, docs };
}

export function indexPath(root: string, revision: string): string {
  return join(root, "artifacts", "self-dev", "index", `${revision}.json`);
}

export function writeRepositoryIndex(root: string, index: RepositoryIndex): string {
  const path = indexPath(root, index.revision);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(index, null, 2)}\n`, "utf8");
  return path;
}
