import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BuntyId } from "../packages/contracts/src/ids.js";
import {
  PerformanceRecorder,
  STABLE_TAGS,
  type ActionOutcome,
  type AutopilotCheckpoint,
  type AutopilotResult,
  type GatheredEvidence,
  type ProposalCheck,
  type RepoFacts,
  type ResourceSample,
  type SelfHealEnvironment,
  type WorkFacts,
} from "../services/self-development/src/phase5/index.js";

/** Scripted self-heal environment for DEC-043 tests: real stores and ledgers in a temp root, scripted autopilot results. No Git, no model, no Docker. */
export const PRJ = "PRJ-BUNTY" as BuntyId<"PRJ">;
export const MSN = "MSN-BB45E23FF307AD665F";
export const SLC1 = "SLC-AAAAAAAAAAAAAAAAAA";
export const V1 = "3a35ded96c0a5041c8308e8431b8b9057a51d6ff";
export const V2 = "b661fd2f3e896b5080be6a076cf583fda7ea00e7";
export const HEAD = "c".repeat(40);

export function tempRoot(label: string): string {
  return mkdtempSync(join(tmpdir(), `bunty-${label}-`));
}

export interface ResultSpec {
  readonly outcome: AutopilotResult["outcome"];
  readonly gate?: AutopilotResult["gate"];
  readonly workId?: string | null;
  readonly sliceId?: string | null;
  readonly pending?: string | null;
  readonly incident?: { readonly INCIDENT_ID: string; readonly ERROR_ID: string; readonly CLASS: string } | null;
  readonly modelCalls?: number;
  readonly actions?: readonly string[];
  readonly stage?: string;
  readonly accepted?: string | null;
}

export function autopilotResult(spec: ResultSpec): AutopilotResult {
  const checkpoint = {
    SCHEMA: 1,
    CURRENT_PROJECT: PRJ,
    ENVIRONMENT_ID: "ENV-LOCAL",
    RUN_ID: null,
    CURRENT_MISSION: MSN,
    CURRENT_CAPABILITY: "CAP-MSN-002",
    CURRENT_SLICE: spec.sliceId ?? SLC1,
    CURRENT_WORK_ID: spec.workId ?? null,
    CURRENT_STAGE: spec.stage ?? "STOPPED",
    LAST_SUCCESSFUL_STAGE: "SYNC",
    PENDING_APPROVAL: spec.pending ? { GATE: spec.gate ?? "WORK_ORDER_DECISION", REF: spec.pending, ACTION: "..." } : null,
    BLOCKERS: [],
    INCIDENTS: [],
    RETRY_STATE: { ATTEMPTS: [], RUN_RECOVERIES: 0 },
    LAST_ACCEPTED_COMMIT: spec.accepted ?? null,
    NEXT_ACTION: "next",
    UPDATED_AT: "2026-10-09T00:00:00.000Z",
  } as unknown as AutopilotCheckpoint;
  return {
    outcome: spec.outcome,
    gate: spec.gate ?? null,
    messages: [`${spec.outcome}${spec.gate ? ` ${spec.gate}` : ""}`],
    evidence: [],
    actions: [...(spec.actions ?? [])],
    checkpoint,
    incident: spec.incident
      ? { ...spec.incident, SIGNATURE: "s", MISSION_ID: MSN, SLICE_ID: spec.sliceId ?? SLC1, WORK_ID: spec.workId ?? null, RUN_ID: null, RETRY_COUNT: 0, HUMAN_REQUIRED: true, NEXT_ACTION: "human", AT: "2026-10-09T00:00:00.000Z" }
      : null,
    nextAction: `NEXT after ${spec.outcome}`,
    modelCalls: spec.modelCalls ?? 0,
    exitCode: spec.outcome === "BLOCKED" ? 2 : spec.outcome === "ENVIRONMENT_BLOCKED" ? 3 : 0,
  };
}

export function stoppedWork(workId: string, overrides: Partial<WorkFacts> = {}): WorkFacts {
  return { workId, sliceId: SLC1, status: "HUMAN_REVIEW_REQUIRED", haltCode: "TEST_FAILED", disposition: "IMPLEMENTATION_REPAIR_REQUIRED", haltReason: "focused tests failed", focusedFailures: [], scope: ["services/self-development/src/phase5/capabilities/mission-lifecycle.ts", "tests/p5-mission-lifecycle.test.ts"], pendingModelCalls: 0, ...overrides };
}

export interface Script {
  /** Results returned by successive autopilot runs; the last one repeats. */
  results: AutopilotResult[];
  evidence?: (result: AutopilotResult, call: number) => Partial<GatheredEvidence>;
  proposals?: Record<string, ProposalCheck>;
  approve?: (workId: string) => ActionOutcome;
  merge?: (workId: string) => ActionOutcome;
  replan?: (missionId: string, reason: string) => ActionOutcome;
  complete?: (missionId: string) => ActionOutcome;
  /** Successive resource probes; the last one repeats. */
  resources?: { ok: boolean; issues: string[]; freeMb: number }[];
  facts?: Partial<Omit<RepoFacts, "inHead" | "commitExists">> & { readonly ancestors?: readonly string[]; readonly missing?: readonly string[] };
  protectedPaths?: string[];
  /** Throws inside the named action on its first call (crash simulation). */
  crashOn?: "approve" | "merge" | "replan" | "complete";
}

export interface ScriptedEnv extends SelfHealEnvironment {
  readonly calls: string[];
  readonly slept: number[];
  script: Script;
}

export function scriptedEnv(root: string, script: Script, startMs = Date.parse("2026-10-09T00:00:00.000Z")): ScriptedEnv {
  let clock = startMs;
  const tick = () => (clock += 1000);
  const now = () => new Date(tick()).toISOString();
  const calls: string[] = [];
  const slept: number[] = [];
  let runs = 0;
  let probes = 0;
  const crashed = new Set<string>();
  const crash = (name: NonNullable<Script["crashOn"]>) => {
    if (env.script.crashOn === name && !crashed.has(name)) {
      crashed.add(name);
      throw new Error(`simulated crash during ${name}`);
    }
  };
  const ok = (code: string, extra: Partial<ActionOutcome> = {}): ActionOutcome => ({ ok: true, code, detail: code, ...extra });
  const env: ScriptedEnv = {
    root,
    projectId: PRJ,
    owner: "USR-SHASHANK001",
    now,
    environment: "DOCKER_SANDBOX",
    protectedPaths: script.protectedPaths ?? ["services/self-development/src/orchestrator.ts", "tests/p5l-dependency-context.test.ts"],
    recorder: new PerformanceRecorder(() => clock, () => new Date(clock).toISOString()),
    calls,
    slept,
    script,
    async runAutopilot() {
      const list = env.script.results;
      const result = list[Math.min(runs, list.length - 1)]!;
      runs += 1;
      calls.push(`autopilot:${result.outcome}${result.gate ? `:${result.gate}` : ""}`);
      clock += 5000;
      return result;
    },
    async gather(result) {
      const extra = env.script.evidence?.(result, runs) ?? {};
      return { head: HEAD, parentVerificationPassed: false, acceptedCommits: [], ...extra };
    },
    async repoFacts() {
      const facts = env.script.facts ?? {};
      const ancestors = new Set([V1, V2, HEAD, "11164502110deeead9df90668124da9ab5f290fb", "677cba9cb22fdd2133760eaff9d8b99b0caf8002", "175244876f45a6257373dda6b673419908f6cf83", ...(facts.ancestors ?? [])]);
      const missing = new Set(facts.missing ?? []);
      return {
        head: facts.head ?? HEAD,
        branch: facts.branch === undefined ? "candidate/dec-043" : facts.branch,
        dirtyTracked: facts.dirtyTracked ?? [],
        tags: facts.tags ?? { [STABLE_TAGS.V1]: V1, [STABLE_TAGS.V2]: V2, [STABLE_TAGS.V3]: null },
        inHead: (commit: string) => ancestors.has(commit),
        commitExists: (commit: string) => !missing.has(commit),
      };
    },
    async validateProposal(workId) {
      calls.push(`validate:${workId}`);
      return env.script.proposals?.[workId] ?? { valid: true, kind: "VALID", issues: [] };
    },
    async approveWork(workId) {
      calls.push(`approve:${workId}`);
      crash("approve");
      return env.script.approve?.(workId) ?? ok("ACCEPTED", { commit: "d".repeat(40) });
    },
    async merge(workId) {
      calls.push(`merge:${workId}`);
      crash("merge");
      return env.script.merge?.(workId) ?? ok("MERGED", { commit: "e".repeat(40) });
    },
    async replan(missionId, reason) {
      calls.push(`replan:${missionId}`);
      crash("replan");
      return env.script.replan?.(missionId, reason) ?? ok("RESUMED");
    },
    async complete(missionId) {
      calls.push(`complete:${missionId}`);
      crash("complete");
      return env.script.complete?.(missionId) ?? ok("COMPLETE");
    },
    async resources() {
      const list = env.script.resources ?? [{ ok: true, issues: [], freeMb: 4096 }];
      const probe = list[Math.min(probes, list.length - 1)]!;
      probes += 1;
      calls.push(`resources:${probe.ok ? "OK" : "LOW"}`);
      const sample: ResourceSample = { AT: new Date(clock).toISOString(), FREE_RAM_MB: probe.freeMb, COMMIT_AVAILABLE_MB: 8000, DISK_FREE_MB: 20000, DOCKER_MEMORY_MB: 3800, OK: probe.ok };
      return { ok: probe.ok, issues: probe.issues, sample };
    },
    async sleep(ms) {
      slept.push(ms);
      clock += ms;
    },
  };
  return env;
}
