import { dirname, posix } from "node:path";
import { isSecretPath, isTestFile } from "./path-policy.js";
import type { ExecutorToolbox } from "./tools.js";

export interface InspectionReport {
  readonly fileCount: number;
  readonly files: readonly string[];
  readonly sourceFiles: readonly string[];
  readonly testFiles: readonly string[];
  readonly packageName?: string;
  readonly scripts: Readonly<Record<string, string>>;
  readonly gitStatus: string;
  readonly gitLog: string;
  readonly instructionFiles: readonly string[];
}

export interface SelectedFile {
  readonly path: string;
  readonly content: string;
  readonly reason: string;
  readonly editable: boolean;
}

const codeFile = /\.(c|m)?(j|t)sx?$/i;
const SELECTED_FILE_BYTES = 12_000;

function readSelectedFile(toolbox: ExecutorToolbox, file: string, maxBytes = SELECTED_FILE_BYTES): { readonly content: string; readonly complete: boolean } {
  const content = toolbox.readFile(file, maxBytes + 1);
  return content.length > maxBytes
    ? { content: content.slice(0, maxBytes), complete: false }
    : { content, complete: true };
}

export async function inspectRepository(toolbox: ExecutorToolbox): Promise<InspectionReport> {
  const tracked = (await toolbox.git(["ls-files", "-z"])).split("\0").map((file) => file.trim()).filter((file) => file.length > 0 && !isSecretPath(file));
  const files = tracked.length > 0 ? tracked.slice(0, 5000).sort() : toolbox.listTree();
  const codeFiles = files.filter((file) => codeFile.test(file));
  let packageName: string | undefined;
  let scripts: Record<string, string> = {};
  if (files.includes("package.json")) {
    try {
      const parsed = JSON.parse(toolbox.readFile("package.json")) as { name?: unknown; scripts?: unknown };
      if (typeof parsed.name === "string") packageName = parsed.name;
      if (parsed.scripts && typeof parsed.scripts === "object") {
        scripts = Object.fromEntries(Object.entries(parsed.scripts as Record<string, unknown>).filter(([, value]) => typeof value === "string")) as Record<string, string>;
      }
    } catch {
      scripts = {};
    }
  }
  return {
    fileCount: files.length,
    files,
    sourceFiles: codeFiles.filter((file) => !isTestFile(file)),
    testFiles: codeFiles.filter((file) => isTestFile(file)),
    ...(packageName ? { packageName } : {}),
    scripts,
    gitStatus: (await toolbox.git(["status", "--porcelain=v1", "--branch"])).trim(),
    gitLog: (await toolbox.git(["log", "-5", "--oneline", "--no-decorate"])).trim(),
    instructionFiles: files.filter((file) => /(^|\/)(readme|contributing|agents|claude)(\.[a-z]+)?$/i.test(file)),
  };
}

export function selectRelevantFiles(
  toolbox: ExecutorToolbox,
  report: InspectionReport,
  failingFiles: readonly string[],
  stackFiles: readonly string[],
  limits: { readonly maxFiles: number; readonly maxBytes: number } = { maxFiles: 8, maxBytes: 28_000 },
): readonly SelectedFile[] {
  const known = new Set(report.files);
  const ordered = new Map<string, string>();
  for (const file of stackFiles) if (known.has(file)) ordered.set(file, "appears in failure stack trace");
  for (const file of failingFiles) if (known.has(file) && !ordered.has(file)) ordered.set(file, "failing test file (read-only evidence)");

  const queue: { file: string; depth: number }[] = [...ordered.keys()].map((file) => ({ file, depth: 0 }));
  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || current.depth >= 3) continue;
    let content: string;
    try {
      content = toolbox.readFile(current.file);
    } catch {
      continue;
    }
    for (const specifier of relativeImports(content)) {
      const target = resolveImport(current.file, specifier, known);
      if (target && !ordered.has(target)) {
        ordered.set(target, `imported by ${current.file}`);
        queue.push({ file: target, depth: current.depth + 1 });
      }
    }
  }

  const selected: SelectedFile[] = [];
  let bytes = 0;
  for (const [file, reason] of ordered) {
    if (selected.length >= limits.maxFiles) break;
    let content: string;
    let complete = true;
    try {
      const selected = readSelectedFile(toolbox, file);
      content = selected.content;
      complete = selected.complete;
    } catch {
      continue;
    }
    if (bytes + content.length > limits.maxBytes) continue;
    bytes += content.length;
    selected.push({ path: file, content, reason: complete ? reason : `${reason}; content truncated, read-only context`, editable: complete && toolbox.writeViolation(file) === undefined });
  }
  return selected;
}

export function selectFeatureFiles(
  toolbox: ExecutorToolbox,
  report: InspectionReport,
  intent: string,
  isEditable: (path: string) => boolean,
  limits: { readonly maxFiles: number; readonly maxBytes: number; readonly contentScan: number } = { maxFiles: 7, maxBytes: 64_000, contentScan: 30 },
): readonly SelectedFile[] {
  const known = new Set(report.files);
  const tokens = [...intentTokens(intent)];
  if (tokens.length === 0) return [];
  const candidates = report.files.filter((file) => codeFile.test(file) && !file.startsWith("dist/") && !file.includes("/fixtures/") && !file.startsWith("test-fixtures/"));
  const pathScored = candidates
    .map((file) => {
      const parts = pathTokens(file);
      const hits = tokens.filter((token) => parts.has(token)).length;
      return { file, pathHits: hits, editable: isEditable(file) };
    })
    .sort((a, b) => b.pathHits - a.pathHits || Number(b.editable) - Number(a.editable) || a.file.length - b.file.length);
  const scanned = pathScored.slice(0, limits.contentScan).map((item) => {
    let content = "";
    let complete = true;
    try {
      const selected = readSelectedFile(toolbox, item.file, limits.maxBytes);
      content = selected.content;
      complete = selected.complete;
    } catch {
      content = "";
    }
    const lower = content.toLowerCase();
    const contentHits = tokens.filter((token) => lower.includes(token)).length;
    return { ...item, content, complete, score: item.pathHits * 4 + contentHits + (item.editable && complete ? 1 : 0) };
  });
  const ranked = scanned.filter((item) => item.score > 1 && item.content.length > 0).sort((a, b) => b.score - a.score);
  const selected: SelectedFile[] = [];
  let bytes = 0;
  const take = (item: { file: string; content: string; editable: boolean; complete: boolean }, reason: string, editable = item.editable) => {
    if (selected.length >= limits.maxFiles || selected.some((file) => file.path === item.file) || bytes + item.content.length > limits.maxBytes) return;
    bytes += item.content.length;
    selected.push({ path: item.file, content: item.content, reason: item.complete ? reason : `${reason}; content truncated, read-only context`, editable: item.complete && editable });
  };
  const sources = ranked.filter((item) => !isTestFile(item.file));
  const primarySources = sources.slice(0, Math.max(1, limits.maxFiles - 2));
  const leadSource = primarySources[0];
  if (leadSource) take(leadSource, `matches request terms (score ${leadSource.score})`);

  // Keep imported contracts near the implementation that uses them. This prevents
  // unrelated high-scoring files from consuming the bounded prompt before the model
  // can see the exact types and allowed values required by the source.
  const dependencyPaths = new Set<string>();
  for (const item of primarySources) {
    for (const specifier of relativeImports(item.content)) {
      const target = resolveImport(item.file, specifier, known);
      if (target !== undefined && !primarySources.some((source) => source.file === target)) dependencyPaths.add(target);
    }
  }
  for (const dependencyPath of dependencyPaths) {
    let content = "";
    let complete = true;
    try {
      const dependency = readSelectedFile(toolbox, dependencyPath, limits.maxBytes);
      content = dependency.content;
      complete = dependency.complete;
    } catch {
      continue;
    }
    take({ file: dependencyPath, content, complete, editable: false }, `imported contract used by ${primarySources.map((item) => item.file).join(", ")}`, false);
  }

  const selectedSources = selected.map((file) => file.path);
  const relatedTest = ranked.find((item) => isTestFile(item.file) && selectedSources.some((source) => item.content.includes(posix.basename(source).replace(/\.(c|m)?(j|t)sx?$/, ""))));
  const exampleTest = relatedTest ?? ranked.find((item) => isTestFile(item.file)) ?? scanned.find((item) => isTestFile(item.file) && item.content.length > 0);
  if (exampleTest) take(exampleTest, relatedTest ? "existing test covering a selected file (conventions; read-only unless needed)" : "example test showing the project's test conventions");
  for (const item of primarySources.slice(1)) take(item, `matches request terms (score ${item.score})`);
  for (const item of sources.slice(primarySources.length)) take(item, `matches request terms (score ${item.score})`);
  return selected;
}

const tokenStopwords = new Set("a an the and or but to of in on for with by from into it its this that these those is are be as at so we our you your please one only all any each make sure then also do not no should must can will improve add show shows keep keeping while available which where when what how".split(" "));

function intentTokens(intent: string): Set<string> {
  return new Set(
    intent
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, " ")
      .split(/[\s-]+/)
      .map((token) => token.replace(/(ies)$/, "y").replace(/(s)$/, ""))
      .filter((token) => token.length > 2 && !tokenStopwords.has(token)),
  );
}

function pathTokens(file: string): Set<string> {
  return new Set(
    file
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .toLowerCase()
      .split(/[\s/._-]+/)
      .map((token) => token.replace(/(ies)$/, "y").replace(/(s)$/, ""))
      .filter(Boolean),
  );
}

function relativeImports(content: string): string[] {
  const out: string[] = [];
  for (const match of content.matchAll(/(?:from\s+|import\s*\(\s*|require\s*\(\s*|import\s+)["'](\.{1,2}\/[^"']+)["']/g)) {
    if (match[1]) out.push(match[1]);
  }
  return out;
}

function resolveImport(fromFile: string, specifier: string, known: ReadonlySet<string>): string | undefined {
  const base = posix.normalize(posix.join(dirname(fromFile).replace(/\\/g, "/"), specifier));
  if (base.startsWith("..")) return undefined;
  const typescriptSource = /\.[cm]?js$/.test(base) ? [base.replace(/\.([cm]?)js$/, ".$1ts"), base.replace(/\.js$/, ".tsx")] : [];
  const candidates = [base, ...typescriptSource, `${base}.js`, `${base}.mjs`, `${base}.cjs`, `${base}.ts`, `${base}.tsx`, `${base}/index.js`, `${base}/index.ts`];
  return candidates.find((candidate) => known.has(candidate));
}
