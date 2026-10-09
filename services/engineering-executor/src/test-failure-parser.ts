import { createHash } from "node:crypto";
import type { TestFailureDetail } from "./types.js";

/** Characters kept per stream for a focused acceptance-test run; regression runs keep only their excerpt. */
export const FOCUSED_OUTPUT_LIMIT = 1_000_000;

const ERROR_LINE = /^((?:[A-Z][A-Za-z]*)?Error|AssertionError(?: \[[A-Z_]+\])?)(?::\s?(.*))?$/;

/** Reads a YAML scalar or block value from a node:test TAP diagnostic block. */
function yamlValue(block: readonly string[], key: string): string | undefined {
  const index = block.findIndex((line) => new RegExp(`^\\s*${key}:`).test(line));
  if (index < 0) return undefined;
  const line = block[index] ?? "";
  const indent = line.length - line.trimStart().length;
  const inline = line.slice(line.indexOf(":") + 1).trim();
  if (inline === "|-" || inline === "|" || inline === ">-" || inline === ">") {
    const body: string[] = [];
    for (const next of block.slice(index + 1)) {
      if (next.trim() !== "" && next.length - next.trimStart().length <= indent) break;
      body.push(next.trim());
    }
    return body.join("\n").trim();
  }
  if (inline === "") {
    const body: string[] = [];
    for (const next of block.slice(index + 1)) {
      if (next.trim() !== "" && next.length - next.trimStart().length <= indent) break;
      body.push(next.trim());
    }
    return body.join("\n").trim() || undefined;
  }
  if (inline === "~") return undefined;
  return inline.replace(/^'(.*)'$/s, "$1").replace(/''/g, "'").replace(/^"(.*)"$/s, "$1").replace(/\\n/g, "\n");
}

/** A load-time error printed by a test file before node:test reports it, as "# " comment lines in TAP or plain stderr. */
function loadErrorFrom(lines: readonly string[]): TestFailureDetail | undefined {
  const plain = lines.map((line) => line.replace(/^\s*#\s?/, ""));
  const at = plain.findIndex((line) => ERROR_LINE.test(line.trim()));
  if (at < 0) return undefined;
  const header = ERROR_LINE.exec(plain[at]?.trim() ?? "");
  const before = plain.slice(Math.max(0, at - 4), at).filter((line) => line.trim() !== "");
  const location = before.find((line) => /^(file:\/\/)?\S+:\d+(:\d+)?$/.test(line.trim()))?.trim();
  const stack = plain.slice(at + 1).filter((line) => /^\s+at /.test(line)).slice(0, 12).map((line) => line.trim());
  return {
    title: "module load",
    kind: "LOAD_ERROR",
    errorName: header?.[1] ?? "Error",
    error: (header?.[2] ?? "").trim() || (plain[at] ?? "").trim(),
    ...(location ? { location } : stack[0] ? { location: stack[0].replace(/^at\s+/, "") } : {}),
    ...(stack.length ? { stack: stack.join("\n") } : {}),
  };
}

/**
 * Extracts every failing test with its assertion details from node:test output (TAP or spec), plus a module-load error
 * when a file fails before any test runs. Unparseable output yields one UNKNOWN failure carrying the exit code.
 */
export function parseTestFailures(stdout: string, stderr: string, exitCode: number | null): TestFailureDetail[] {
  const lines = `${stdout}\n${stderr}`.split(/\r?\n/);
  const failures: TestFailureDetail[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const match = /^\s*not ok \d+ - (.*)$/.exec(lines[index] ?? "");
    if (!match) continue;
    const block: string[] = [];
    let cursor = index + 1;
    while (cursor < lines.length && !/^\s*\.\.\.\s*$/.test(lines[cursor] ?? "") && !/^\s*(not )?ok \d+ - /.test(lines[cursor] ?? "")) {
      block.push(lines[cursor] ?? "");
      cursor += 1;
    }
    if (block.some((line) => /failureType: 'subtestsFailed'/.test(line))) continue;
    const name = yamlValue(block, "name");
    const code = yamlValue(block, "code");
    const assertion = name === "AssertionError" || code === "ERR_ASSERTION";
    const expected = yamlValue(block, "expected");
    const actual = yamlValue(block, "actual");
    const operator = yamlValue(block, "operator");
    const location = yamlValue(block, "location");
    const stack = yamlValue(block, "stack");
    const error = yamlValue(block, "error");
    const fileLevel = yamlValue(block, "failureType") === "testCodeFailure" && error === "test failed" && /:1:1$/.test(location ?? "");
    failures.push({
      title: (match[1] ?? "").trim(),
      kind: assertion ? "ASSERTION" : fileLevel ? "LOAD_ERROR" : "TEST_ERROR",
      ...(error ? { error } : {}),
      ...(name ? { errorName: name } : {}),
      ...(code ? { code } : {}),
      ...(expected !== undefined ? { expected } : {}),
      ...(actual !== undefined ? { actual } : {}),
      ...(operator ? { operator } : {}),
      ...(location ? { location } : {}),
      ...(stack ? { stack: stack.split("\n").slice(0, 12).join("\n") } : {}),
    });
  }
  const loadError = loadErrorFrom(lines);
  if (loadError) {
    const fileLevel = failures.findIndex((item) => item.kind === "LOAD_ERROR");
    if (fileLevel >= 0) failures[fileLevel] = { ...loadError, title: failures[fileLevel]?.title ?? loadError.title };
    else if (failures.length === 0) failures.push(loadError);
  }
  if (failures.length === 0 && exitCode !== 0) failures.push({ title: "test run", kind: "UNKNOWN", error: `exit ${exitCode ?? "none"} with no parseable failure` });
  return failures;
}

/** Identity of a failure for repeat detection: test, error kind and expected/actual, without volatile durations or paths. */
export function testFailureSignature(failures: readonly TestFailureDetail[]): string {
  if (failures.length === 0) return "";
  const normalise = (value: string | undefined) => (value ?? "").replace(/\d+(\.\d+)?ms/g, "").replace(/\s+/g, " ").trim().slice(0, 300);
  const parts = failures.map((item) => [item.title, item.kind, item.errorName, item.code, normalise(item.error), normalise(item.expected), normalise(item.actual)].join("|")).sort();
  return createHash("sha256").update(parts.join("\n")).digest("hex").slice(0, 24);
}
