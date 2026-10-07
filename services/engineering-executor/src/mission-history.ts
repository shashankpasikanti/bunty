import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { executorRoot } from "./project-registry.js";
import type { EngineeringErrorRecord, EngineeringMissionType, MissionHistoryMatch } from "./types.js";

export interface PriorMission {
  readonly runId: string;
  readonly projectId: string;
  readonly goal: string;
  readonly intent: string;
  readonly type?: EngineeringMissionType;
  readonly outcome: string;
  readonly verified: boolean;
  readonly sourceCommit?: string;
  readonly completedAt?: string;
  readonly errors: readonly EngineeringErrorRecord[];
}

const stopwords = new Set("a an the and or but to of in on for with by from into it its this that these those is are be as at so we our you your please one only all any each make sure then also do not no should must can will".split(" "));
const continuationWords = /\b(continue|continuing|follow[- ]?up|next step|remaining|finish|complete the rest|part 2|phase 2 of|also add|building on|on top of)\b/i;
const correctionWords = /\b(correct|correction|wrong|instead|revert|undo|was incorrect|fix the previous|fix your previous|adjust the previous)\b/i;
const reopenWords = /\b(again|still|reopen|re-open|regressed|came back|is back|returned)\b/i;
const failedOutcomes = new Set(["FAILED", "BUDGET_EXHAUSTED", "INTERRUPTED", "REQUIRES_REVIEW", "INCONCLUSIVE", "PARTIAL"]);

export function loadMissionHistory(root: string, projectId: string, excludeRunId?: string): PriorMission[] {
  const dir = join(executorRoot(root), "evidence");
  if (!existsSync(dir)) return [];
  const out: PriorMission[] = [];
  for (const name of readdirSync(dir)) {
    if (!name.endsWith(".json")) continue;
    try {
      const parsed = JSON.parse(readFileSync(join(dir, name), "utf8")) as {
        runId?: string;
        projectId?: string;
        goal?: string;
        result?: { outcome?: string; missionOutcomeVerified?: boolean; completedAt?: string; classification?: { type?: EngineeringMissionType; intent?: string }; workspace?: { sourceCommit?: string; projectId?: string }; errors?: EngineeringErrorRecord[] };
      };
      const result = parsed.result;
      const project = parsed.projectId ?? result?.workspace?.projectId;
      if (!parsed.runId || !parsed.goal || !result?.outcome || project !== projectId || parsed.runId === excludeRunId) continue;
      out.push({
        runId: parsed.runId,
        projectId: project,
        goal: parsed.goal,
        intent: result.classification?.intent ?? parsed.goal,
        ...(result.classification?.type ? { type: result.classification.type } : {}),
        outcome: result.outcome,
        verified: result.missionOutcomeVerified === true,
        ...(result.workspace?.sourceCommit ? { sourceCommit: result.workspace.sourceCommit } : {}),
        ...(result.completedAt ? { completedAt: result.completedAt } : {}),
        errors: Array.isArray(result.errors) ? result.errors : [],
      });
    } catch {
      continue;
    }
  }
  return out.sort((a, b) => (b.completedAt ?? "").localeCompare(a.completedAt ?? ""));
}

export function contentTokens(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, " ")
      .split(/\s+/)
      .map((token) => token.replace(/(ing|ed|es|s)$/, ""))
      .filter((token) => token.length > 2 && !stopwords.has(token)),
  );
}

export function similarity(a: string, b: string): number {
  const left = contentTokens(a);
  const right = contentTokens(b);
  if (left.size === 0 || right.size === 0) return 0;
  let shared = 0;
  for (const token of left) if (right.has(token)) shared += 1;
  return shared / (left.size + right.size - shared);
}

export function classifyMissionRelation(intent: string, goal: string, type: EngineeringMissionType, sourceCommit: string | undefined, priors: readonly PriorMission[]): MissionHistoryMatch {
  const referenced = /\bRUN-[A-Z0-9]{10,}\b/.exec(goal)?.[0];
  const scored = priors
    .map((prior) => ({ prior, score: Math.max(similarity(intent, prior.intent), similarity(goal, prior.goal)) }))
    .sort((a, b) => b.score - a.score);
  const explicit = referenced ? scored.find((item) => item.prior.runId === referenced) : undefined;
  const best = explicit ?? scored[0];
  if (!best) return { relation: "NEW", similarity: 0, explanation: "No prior missions for this project were found in mission history." };
  const { prior, score } = best;
  const base = { priorRunId: prior.runId, priorOutcome: prior.outcome, similarity: Number(score.toFixed(2)) };
  const sameType = !prior.type || prior.type === type;
  if (correctionWords.test(goal) && (explicit || score >= 0.35)) {
    return { ...base, relation: "CORRECTION", explanation: `This request corrects the earlier mission ${prior.runId} (${prior.outcome}); BUNTY treats it as new work linked to that run.` };
  }
  if (reopenWords.test(goal) && prior.verified && (explicit || score >= 0.45)) {
    return { ...base, relation: "REOPEN", explanation: `${prior.runId} was VERIFIED, but this request says the problem is back; BUNTY reopens it as new linked work.` };
  }
  if (continuationWords.test(goal) && (explicit || score >= 0.3)) {
    return { ...base, relation: "CONTINUATION", explanation: `This request continues ${prior.runId} (${prior.outcome}); only the remaining work should be done.` };
  }
  const twin = explicit && explicit.score < 0.8 ? undefined : scored.find((item) => item.score >= 0.8 && (!item.prior.type || item.prior.type === type) && item.prior.verified && Boolean(sourceCommit && item.prior.sourceCommit === sourceCommit));
  if (twin) {
    return { priorRunId: twin.prior.runId, priorOutcome: twin.prior.outcome, similarity: Number(twin.score.toFixed(2)), relation: "DUPLICATE", explanation: `${twin.prior.runId} already VERIFIED substantially the same request (similarity ${twin.score.toFixed(2)}) on the same source commit ${sourceCommit?.slice(0, 10)}. Review that run instead of redoing the work.` };
  }
  if (score >= 0.8 && sameType && failedOutcomes.has(prior.outcome)) {
    return { ...base, relation: "RETRY", explanation: `This repeats ${prior.runId}, which ended ${prior.outcome}; BUNTY retries with fresh evidence.` };
  }
  if (score >= 0.8 && sameType && prior.verified) {
    return { ...base, relation: "NEW", explanation: `${prior.runId} VERIFIED a similar request on a different source commit; the repository changed, so this runs as new work.` };
  }
  return { ...base, relation: "NEW", explanation: score >= 0.3 ? `Closest prior mission ${prior.runId} overlaps only partially (similarity ${score.toFixed(2)}).` : "No substantially similar prior mission was found." };
}
