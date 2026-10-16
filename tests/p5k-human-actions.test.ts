import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { protectedMatch } from "../services/self-development/src/protected-boundary.js";
import { authorizeVerificationExtension } from "../services/self-development/src/engine-ops.js";
import {
  HUMAN_ACTIONS,
  HUMAN_DOCS_DECISIONS,
  HUMAN_PLACEHOLDER,
  blockedDecision,
  buildFailureRecord,
  catalogueHas,
  docsDecision,
  humanCommand,
  isSupportedHumanAction,
  operatorMessages,
  referencedCommands,
  type HumanAction,
} from "../services/self-development/src/phase5/index.js";

const repoRoot = process.cwd();
const read = (path: string) => readFileSync(join(repoRoot, path), "utf8");
const BUNTY = read("scripts/bunty.mjs");
const SELF_DEV = read("scripts/self-dev.mjs");

const commandKeys = (source: string): readonly string[] => {
  const block = source.match(/const commands = \{([\s\S]*?)\};/)?.[1] ?? "";
  return block
    .split(/\r?\n/)
    .flatMap((line) => (/^[\sa-z,-]+$/.test(line) ? line.split(",") : [line]))
    .flatMap((part) => part.trim().match(/^(?:"([a-z][a-z-]*)"|([a-z][a-z-]*))\s*(?::|,|$)/)?.slice(1, 3).filter(Boolean) ?? []);
};

/** Every source file whose strings can reach a human: the phase-5 controller, the autopilot and both CLIs. */
const humanSources = (): readonly (readonly [string, string])[] => {
  const dir = "services/self-development/src/phase5";
  const files = readdirSync(join(repoRoot, dir), { recursive: true }).map(String).filter((name) => name.endsWith(".ts")).map((name) => `${dir}/${name.replaceAll("\\", "/")}`);
  return [...files, "services/self-development/src/engine-ops.ts", "scripts/bunty.mjs", "scripts/self-dev.mjs"].map((file) => [file, read(file)] as const);
};

describe("P5K human actions (DEC-041): every action BUNTY names exists", () => {
  it("1. every catalogue command is dispatched by its CLI and documented in bunty --help", () => {
    const bunty = new Set(commandKeys(BUNTY));
    const selfDev = new Set(commandKeys(SELF_DEV));
    assert.deepEqual([...selfDev].sort(), ["attest", "decide", "plan", "preflight", "run"]);
    for (const action of Object.values(HUMAN_ACTIONS) as HumanAction[]) {
      const [command, sub] = action.COMMAND.split(" ");
      if (action.CLI === "self-dev") {
        assert.ok(selfDev.has(command!), `${action.ID}: self-dev ${command} is not dispatched`);
        continue;
      }
      assert.ok(bunty.has(command!), `${action.ID}: bunty ${command} is not dispatched`);
      if (sub) assert.match(BUNTY, new RegExp(`sub === "${sub}"`), `${action.ID}: bunty ${action.COMMAND} has no handler`);
      assert.match(BUNTY, new RegExp(`node scripts/bunty\\.mjs ${action.COMMAND}\\b`), `${action.ID}: bunty ${action.COMMAND} is missing from --help`);
      for (const flag of action.FLAGS) assert.ok(BUNTY.includes(flag), `${action.ID}: ${flag} is never read by bunty.mjs`);
    }
  });

  it("2. every `node scripts/<cli>.mjs <command>` named in human-facing source is in the catalogue", () => {
    const unknown: string[] = [];
    for (const [file, source] of humanSources()) {
      for (const ref of referencedCommands(source)) if (!catalogueHas(ref.cli, ref.command)) unknown.push(`${file}: ${ref.cli} ${ref.command}`);
    }
    assert.deepEqual(unknown, []);
  });

  it("3. no unsupported instruction survives: BLOCKED -> PLANNED, merge bunty/accepted, Retry within, raw git", () => {
    for (const [file, source] of humanSources()) {
      for (const forbidden of [/BLOCKED -> PLANNED/, /[Mm]erge bunty\/accepted/, /Retry within/, /\bgit (merge|reset|push|rebase|stash|cherry-pick|checkout|branch -D)\b/]) {
        assert.doesNotMatch(source, forbidden, `${file} ${forbidden}`);
      }
    }
  });

  it("4. rendered commands and docs decisions are supported and name files that exist", () => {
    assert.equal(humanCommand("MERGE", { as: HUMAN_PLACEHOLDER, work: "WORK-0000000000AA" }), "node scripts/bunty.mjs merge --as USR-<YOU> --work WORK-0000000000AA");
    assert.equal(humanCommand("CANCEL", { as: "USR-AAAAAAAAAA", mission: "MSN-1", reason: "two words" }), "node scripts/bunty.mjs cancel --as USR-AAAAAAAAAA --mission MSN-1 --reason \"two words\"");
    assert.equal(humanCommand("PROJECT_IMPORT", { project: "PRJ-X", confirm: "", as: "USR-A" }), "node scripts/bunty.mjs project import --project PRJ-X --confirm --as USR-A");
    for (const id of Object.keys(HUMAN_ACTIONS) as (keyof typeof HUMAN_ACTIONS)[]) assert.ok(isSupportedHumanAction(humanCommand(id)), id);
    for (const [id, target] of Object.entries(HUMAN_DOCS_DECISIONS)) {
      assert.ok(isSupportedHumanAction(docsDecision(id as keyof typeof HUMAN_DOCS_DECISIONS, "do it")), id);
      for (const path of target.match(/docs\/[A-Za-z0-9_./-]+\.(json|md)/g) ?? []) assert.ok(existsSync(join(repoRoot, path)), `${id}: ${path} does not exist`);
    }
    assert.equal(isSupportedHumanAction("Human review required."), false, "a vague instruction is not a supported action");
    assert.equal(isSupportedHumanAction("node scripts/bunty.mjs frobnicate"), false);
  });

  it("5. the generated next actions of blocked missions, merges, stale bases and failures are supported", () => {
    assert.ok(isSupportedHumanAction(blockedDecision("MSN-0000000000AA")));
    assert.ok(isSupportedHumanAction(operatorMessages.mergeGate("SLICE-01", "bunty/accepted/WORK-0000000000AA", "WORK-0000000000AA")));
    assert.ok(isSupportedHumanAction(operatorMessages.staleBaseConflict("a candidate file changed at HEAD.")));
    assert.match(operatorMessages.mergeGate("SLICE-01", "b", "WORK-0000000000AA"), /BUNTY never merges on its own/);
    for (const code of ["TEST_FAILED", "AUTH_FAILURE", "PROVIDER_TIMEOUT", "SECURITY_CHECK_FAILED", "UNKNOWN_CODE"]) {
      const record = buildFailureRecord({ projectId: "PRJ-BUNTY", sourceKey: `P5K:${code}`, code, summary: `fixture ${code}`, evidence: ["fixture"] });
      assert.ok(isSupportedHumanAction(record.NEXT_ACTION), `${code}: ${record.NEXT_ACTION}`);
    }
  });

  it("6. the test file is protected under GATE-SECURITY-TESTS-P5K", () => {
    assert.equal(protectedMatch("tests/p5k-human-actions.test.ts")?.ruleId, "GATE-SECURITY-TESTS-P5K");
  });

  it("7. verification extension uses the governed engine API and CLI dispatch", () => {
    assert.equal(typeof authorizeVerificationExtension, "function");
    assert.match(BUNTY, /import \{ authorizeVerificationExtension, createEngineOps, decidePendingWorkOrder, humanPrincipalFor \} from "\.\.\/dist\/services\/self-development\/src\/engine-ops\.js"/);
    assert.match(BUNTY, /verification: withLease\(verification\)/);
    assert.match(BUNTY, /sub === "authorize"/);
  });
});
