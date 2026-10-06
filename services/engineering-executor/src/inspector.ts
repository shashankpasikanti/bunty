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
    try {
      content = toolbox.readFile(file, 12_000);
    } catch {
      continue;
    }
    if (bytes + content.length > limits.maxBytes) continue;
    bytes += content.length;
    selected.push({ path: file, content, reason, editable: toolbox.writeViolation(file) === undefined });
  }
  return selected;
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
