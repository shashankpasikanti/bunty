import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { writeFileAtomicSync } from "../../atomic-file.js";
import { AuditLedger, verifyLedger } from "../../audit-ledger.js";
import { phase5Dir } from "../incident-registry.js";
import { selfHealDir } from "./self-heal-state.js";

/**
 * DEC-043 development checkpoint (sections 23-33): a freeze record before any change, the isolated identity of the current
 * candidate, bounded generations, crash reconciliation that never trusts a checkpoint blindly, and a rollback that only
 * abandons the candidate. Git history, tags and evidence are never rewritten here.
 */
export const STABLE_TAGS = {
  V1: "bunty-autopilot-v1-stable",
  V2: "bunty-autopilot-v2-stable",
  V3: "bunty-autopilot-v3-stable",
} as const;

export interface RepoFacts {
  readonly head: string;
  readonly branch: string | null;
  readonly dirtyTracked: readonly string[];
  /** Commit of each stable tag (null when the tag does not exist). */
  readonly tags: Readonly<Record<string, string | null>>;
  readonly inHead: (commit: string) => boolean;
  readonly commitExists: (commit: string) => boolean;
}

export interface StateHashes {
  readonly AUTOPILOT_CHECKPOINT: string | null;
  readonly MISSION_STATE: string | null;
  readonly INCIDENT_LEDGER: string | null;
  readonly SELF_HEAL_LEDGER: string | null;
}

export type CandidateStatus = "ACTIVE" | "ACCEPTED" | "MERGED" | "ROLLED_BACK" | "SUPERSEDED";

export interface CandidateIdentity {
  readonly MISSION_ID: string | null;
  readonly SLICE_ID: string | null;
  readonly WORK_ID: string;
  readonly BASE_HEAD: string;
  readonly CANDIDATE_HEAD: string | null;
  readonly CHECKPOINT_ID: string;
  readonly CREATED_AT: string;
  readonly LAST_SAFE_STAGE: string | null;
  readonly STATUS: CandidateStatus;
}

export interface Generations {
  readonly KNOWN_GOOD_STABLE: { readonly TAG: string; readonly COMMIT: string } | null;
  readonly LAST_ACCEPTED: string | null;
  readonly CURRENT_CANDIDATE: CandidateIdentity | null;
  readonly PREVIOUS_CANDIDATE: CandidateIdentity | null;
}

export interface DevelopmentCheckpoint {
  readonly SCHEMA: 1;
  readonly CHECKPOINT_ID: string;
  readonly PROJECT_ID: string;
  readonly CREATED_AT: string;
  readonly REASON: string;
  readonly HEAD: string;
  readonly BRANCH: string | null;
  readonly DIRTY_TRACKED: readonly string[];
  readonly STABLE_TAGS: Readonly<Record<string, string | null>>;
  readonly ACCEPTED_COMMITS: readonly string[];
  readonly STATE_HASHES: StateHashes;
  readonly MISSION_ID: string | null;
  readonly SLICE_ID: string | null;
  readonly WORK_ID: string | null;
  readonly STAGE: string | null;
  readonly LAST_SAFE_STAGE: string | null;
  readonly MODEL_STATE: { readonly MODEL_CALLS: number; readonly COST_USD: number };
  readonly GENERATIONS: Generations;
}

export interface CheckpointInput {
  readonly projectId: string;
  readonly reason: string;
  readonly facts: RepoFacts;
  readonly hashes: StateHashes;
  readonly missionId: string | null;
  readonly sliceId: string | null;
  readonly workId: string | null;
  readonly stage: string | null;
  readonly lastSafeStage: string | null;
  readonly acceptedCommits: readonly string[];
  readonly modelState: { readonly MODEL_CALLS: number; readonly COST_USD: number };
  readonly candidateHead?: string | null;
  readonly candidateStatus?: CandidateStatus;
}

const sha = (value: unknown) => createHash("sha256").update(typeof value === "string" ? value : JSON.stringify(value)).digest("hex");

export function knownGoodStable(tags: Readonly<Record<string, string | null>>): Generations["KNOWN_GOOD_STABLE"] {
  for (const tag of [STABLE_TAGS.V3, STABLE_TAGS.V2, STABLE_TAGS.V1]) {
    const commit = tags[tag];
    if (commit) return { TAG: tag, COMMIT: commit };
  }
  return null;
}

/** Builds the next checkpoint. Generations stay bounded: a new candidate moves the current one to PREVIOUS, older ones drop out of the record (their evidence stays on disk). */
export function buildDevelopmentCheckpoint(input: CheckpointInput, previous: DevelopmentCheckpoint | null, at: string): DevelopmentCheckpoint {
  const checkpointId = `DCP-${sha([input.projectId, at, input.reason, input.facts.head, previous?.CHECKPOINT_ID ?? null]).slice(0, 16).toUpperCase()}`;
  const prior = previous?.GENERATIONS ?? { KNOWN_GOOD_STABLE: null, LAST_ACCEPTED: null, CURRENT_CANDIDATE: null, PREVIOUS_CANDIDATE: null };
  let current = prior.CURRENT_CANDIDATE;
  let before = prior.PREVIOUS_CANDIDATE;
  if (input.workId && current?.WORK_ID !== input.workId) {
    before = current ? { ...current, STATUS: current.STATUS === "ACTIVE" ? "SUPERSEDED" : current.STATUS } : before;
    current = {
      MISSION_ID: input.missionId,
      SLICE_ID: input.sliceId,
      WORK_ID: input.workId,
      BASE_HEAD: input.facts.head,
      CANDIDATE_HEAD: input.candidateHead ?? null,
      CHECKPOINT_ID: checkpointId,
      CREATED_AT: at,
      LAST_SAFE_STAGE: input.lastSafeStage,
      STATUS: input.candidateStatus ?? "ACTIVE",
    };
  } else if (current && input.workId === current.WORK_ID) {
    current = { ...current, CHECKPOINT_ID: checkpointId, LAST_SAFE_STAGE: input.lastSafeStage ?? current.LAST_SAFE_STAGE, CANDIDATE_HEAD: input.candidateHead ?? current.CANDIDATE_HEAD, STATUS: input.candidateStatus ?? current.STATUS };
  }
  return {
    SCHEMA: 1,
    CHECKPOINT_ID: checkpointId,
    PROJECT_ID: input.projectId,
    CREATED_AT: at,
    REASON: input.reason,
    HEAD: input.facts.head,
    BRANCH: input.facts.branch,
    DIRTY_TRACKED: [...input.facts.dirtyTracked],
    STABLE_TAGS: { ...input.facts.tags },
    ACCEPTED_COMMITS: [...input.acceptedCommits],
    STATE_HASHES: input.hashes,
    MISSION_ID: input.missionId,
    SLICE_ID: input.sliceId,
    WORK_ID: input.workId,
    STAGE: input.stage,
    LAST_SAFE_STAGE: input.lastSafeStage,
    MODEL_STATE: input.modelState,
    GENERATIONS: {
      KNOWN_GOOD_STABLE: knownGoodStable(input.facts.tags),
      LAST_ACCEPTED: input.acceptedCommits.at(-1) ?? prior.LAST_ACCEPTED,
      CURRENT_CANDIDATE: current,
      PREVIOUS_CANDIDATE: before,
    },
  };
}

export interface Reconciliation {
  /** Facts that contradict the checkpoint: the supervisor stops with STATE_DIVERGENCE. */
  readonly divergences: readonly string[];
  /** Expected drift (human commands ran in between); reported, never trusted blindly. */
  readonly notes: readonly string[];
}

/** Crash recovery never trusts the checkpoint: it is compared with Git, the stable tags and the recorded state. */
export function reconcileCheckpoint(previous: DevelopmentCheckpoint, facts: RepoFacts, hashes: StateHashes): Reconciliation {
  const divergences: string[] = [];
  const notes: string[] = [];
  for (const [tag, commit] of Object.entries(previous.STABLE_TAGS)) {
    if (commit === null) continue;
    const now = facts.tags[tag] ?? null;
    if (now === null) divergences.push(`Stable tag ${tag} (was ${commit}) no longer exists.`);
    else if (now !== commit) divergences.push(`Stable tag ${tag} moved from ${commit} to ${now}.`);
  }
  for (const commit of previous.ACCEPTED_COMMITS) if (!facts.commitExists(commit)) divergences.push(`Accepted commit ${commit} no longer exists in the repository.`);
  if (previous.BRANCH !== null && facts.branch === previous.BRANCH && !facts.inHead(previous.HEAD)) divergences.push(`HEAD of ${previous.BRANCH} no longer contains the checkpointed HEAD ${previous.HEAD}; history was rewritten.`);
  if (previous.BRANCH !== facts.branch) notes.push(`The branch changed from ${previous.BRANCH ?? "(detached)"} to ${facts.branch ?? "(detached)"}.`);
  if (previous.HEAD !== facts.head) notes.push(`HEAD moved from ${previous.HEAD} to ${facts.head}.`);
  for (const key of Object.keys(hashes) as (keyof StateHashes)[]) if (previous.STATE_HASHES[key] !== hashes[key]) notes.push(`${key} changed since the checkpoint.`);
  return { divergences, notes };
}

export interface PromotionFacts {
  readonly head: string;
  readonly certifiedHead: string | null;
  readonly dirtyTracked: readonly string[];
  readonly tags: Readonly<Record<string, string | null>>;
  readonly expectedTags: Readonly<Record<string, string>>;
}

/** Safe promotion: only the exact certified commit, from a clean tree, with every earlier stable tag where it was. */
export function promotionIssues(facts: PromotionFacts): string[] {
  const issues: string[] = [];
  if (facts.certifiedHead === null) issues.push("No exact-HEAD certification exists.");
  else if (facts.certifiedHead !== facts.head) issues.push(`HEAD ${facts.head} is not the certified commit ${facts.certifiedHead}; no later commit inherits the claim.`);
  if (facts.dirtyTracked.length > 0) issues.push(`Tracked files are modified: ${facts.dirtyTracked.join(", ")}.`);
  for (const [tag, commit] of Object.entries(facts.expectedTags)) if (facts.tags[tag] !== commit) issues.push(`Stable tag ${tag} is ${facts.tags[tag] ?? "missing"}, expected ${commit}.`);
  return issues;
}

export class DevelopmentCheckpointError extends Error {
  constructor(readonly code: "CHECKPOINT_TAMPERED" | "ROLLBACK_REFUSED", message: string) {
    super(message);
    this.name = "DevelopmentCheckpointError";
  }
}

const fileHash = (path: string): string | null => (existsSync(path) ? sha(readFileSync(path)) : null);

/** Hashes of the recorded state a checkpoint is compared with after a crash. */
export function stateHashes(root: string, projectId: string): StateHashes {
  const dir = phase5Dir(root, projectId);
  return {
    AUTOPILOT_CHECKPOINT: fileHash(join(dir, "autopilot", "checkpoint.json")),
    MISSION_STATE: fileHash(join(dir, "mission-state.json")),
    INCIDENT_LEDGER: fileHash(join(dir, "incidents.jsonl")),
    SELF_HEAL_LEDGER: fileHash(join(selfHealDir(root, projectId), "self-heal.jsonl")),
  };
}

/** Durable checkpoints: a hash-chained ledger (truth) plus the latest checkpoint written atomically. */
export class DevelopmentCheckpointStore {
  readonly ledger: AuditLedger;
  readonly latestPath: string;

  constructor(readonly root: string, readonly projectId: string, private readonly now: () => string = () => new Date().toISOString()) {
    const dir = selfHealDir(root, projectId);
    mkdirSync(dir, { recursive: true });
    this.ledger = new AuditLedger(join(dir, "dev-checkpoints.jsonl"), now);
    this.latestPath = join(dir, "dev-checkpoint.json");
  }

  /** The latest checkpoint from the ledger; the atomic file is a view and is rewritten from the ledger when it disagrees. */
  latest(): DevelopmentCheckpoint | null {
    const entries = this.ledger.entries();
    const verification = verifyLedger(entries);
    if (!verification.valid) throw new DevelopmentCheckpointError("CHECKPOINT_TAMPERED", `The development checkpoint ledger failed verification at entry ${verification.brokenAt}: ${verification.reason}.`);
    const last = entries.filter((entry) => entry.event === "CHECKPOINT_WRITTEN").at(-1);
    if (!last) return null;
    const { checkpoint, checkpointHash } = last.data as { checkpoint: DevelopmentCheckpoint; checkpointHash: string };
    if (sha(checkpoint) !== checkpointHash) throw new DevelopmentCheckpointError("CHECKPOINT_TAMPERED", `Checkpoint ${checkpoint.CHECKPOINT_ID} does not match its recorded hash.`);
    let view: DevelopmentCheckpoint | null = null;
    try {
      view = existsSync(this.latestPath) ? (JSON.parse(readFileSync(this.latestPath, "utf8")) as DevelopmentCheckpoint) : null;
    } catch {
      view = null;
    }
    if (view === null || sha(view) !== checkpointHash) writeFileAtomicSync(this.latestPath, `${JSON.stringify(checkpoint, null, 2)}\n`);
    return checkpoint;
  }

  write(input: CheckpointInput): DevelopmentCheckpoint {
    const checkpoint = buildDevelopmentCheckpoint(input, this.latest(), this.now());
    this.ledger.append("CHECKPOINT_WRITTEN", {}, { checkpoint, checkpointHash: sha(checkpoint) });
    writeFileAtomicSync(this.latestPath, `${JSON.stringify(checkpoint, null, 2)}\n`);
    return checkpoint;
  }

  /**
   * Rollback abandons the current candidate: it becomes PREVIOUS with ROLLED_BACK, its branch and evidence stay as history,
   * and the known-good stable tag must still be where it was. A merged candidate is never rolled back automatically.
   */
  rollback(reason: string, facts: RepoFacts, hashes: StateHashes): DevelopmentCheckpoint {
    const latest = this.latest();
    if (!latest) throw new DevelopmentCheckpointError("ROLLBACK_REFUSED", "No development checkpoint exists to roll back from.");
    const candidate = latest.GENERATIONS.CURRENT_CANDIDATE;
    if (!candidate) throw new DevelopmentCheckpointError("ROLLBACK_REFUSED", "There is no current candidate to roll back.");
    if (candidate.STATUS === "MERGED") throw new DevelopmentCheckpointError("ROLLBACK_REFUSED", `${candidate.WORK_ID} is merged; reverting merged work is a human decision.`);
    const stable = latest.GENERATIONS.KNOWN_GOOD_STABLE;
    if (stable && facts.tags[stable.TAG] !== stable.COMMIT) throw new DevelopmentCheckpointError("ROLLBACK_REFUSED", `The known-good tag ${stable.TAG} is not at ${stable.COMMIT}; that is a state divergence.`);
    const checkpoint: DevelopmentCheckpoint = {
      ...buildDevelopmentCheckpoint({ projectId: this.projectId, reason: `ROLLBACK: ${reason}`, facts, hashes, missionId: latest.MISSION_ID, sliceId: latest.SLICE_ID, workId: null, stage: latest.STAGE, lastSafeStage: latest.LAST_SAFE_STAGE, acceptedCommits: latest.ACCEPTED_COMMITS, modelState: latest.MODEL_STATE }, latest, this.now()),
    };
    const rolled: DevelopmentCheckpoint = { ...checkpoint, WORK_ID: null, GENERATIONS: { ...checkpoint.GENERATIONS, CURRENT_CANDIDATE: null, PREVIOUS_CANDIDATE: { ...candidate, STATUS: "ROLLED_BACK" } } };
    this.ledger.append("CHECKPOINT_WRITTEN", {}, { checkpoint: rolled, checkpointHash: sha(rolled) });
    writeFileAtomicSync(this.latestPath, `${JSON.stringify(rolled, null, 2)}\n`);
    return rolled;
  }
}
