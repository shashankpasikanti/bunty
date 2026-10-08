import { createHash } from "node:crypto";
import { replaceFileSync } from "../atomic-file.js";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createBuntyId, isBuntyId, type BuntyId } from "../../../../packages/contracts/src/ids.js";
import type { FailureClass, FailureLayer } from "./error-intelligence.js";
import { isProjectId } from "./error-intelligence.js";
import { phase5Dir, type IncidentEntry } from "./incident-registry.js";

export type PatternStatus = "ACTIVE" | "SUPERSEDED" | "RETIRED";

export interface FailurePattern {
  readonly PATTERN_ID: BuntyId<"PAT">;
  readonly PROJECT_ID: BuntyId<"PRJ">;
  readonly LESSON_ID: string;
  readonly INCIDENT_IDS: readonly BuntyId<"INC">[];
  readonly CLASSES: readonly FailureClass[];
  readonly LAYERS: readonly FailureLayer[];
  readonly FAILURE_PATTERN: string;
  readonly REMEDIATION: string;
  readonly VERIFICATION: string;
  readonly EVIDENCE: readonly string[];
  readonly SCOPE: "PROJECT" | "PORTFOLIO";
  readonly STATUS: PatternStatus;
  readonly STATUS_REASON?: string;
}

export interface LessonRecord {
  readonly LESSON_ID: string;
  readonly REMEDIATION: string;
  readonly VERIFICATION: string;
  readonly FAILURE_PATTERN: string;
  readonly STATUS: string;
  readonly EVIDENCE: readonly string[];
}

export const LESSONS_PATH = "docs/roadmap/BUNTY_LESSONS_LEARNED.json";

export function loadLessons(root: string): LessonRecord[] {
  return (JSON.parse(readFileSync(join(root, LESSONS_PATH), "utf8")) as { lessons: LessonRecord[] }).lessons;
}

export function patternIdFor(projectId: string, lessonId: string): BuntyId<"PAT"> {
  return createBuntyId("PAT", createHash("sha256").update(JSON.stringify(["PAT", projectId, lessonId])).digest("hex"));
}

/** Only VERIFIED lessons become patterns; each is linked to the incidents that cite the same lesson. */
export function patternsFromLessons(projectId: BuntyId<"PRJ">, lessons: readonly LessonRecord[], incidents: readonly IncidentEntry[]): FailurePattern[] {
  return lessons
    .filter((lesson) => lesson.STATUS === "VERIFIED")
    .map((lesson) => {
      const linked = incidents.filter((entry) => entry.LESSON_ID === lesson.LESSON_ID && entry.PROJECT_ID === projectId);
      return {
        PATTERN_ID: patternIdFor(projectId, lesson.LESSON_ID),
        PROJECT_ID: projectId,
        LESSON_ID: lesson.LESSON_ID,
        INCIDENT_IDS: [...new Set(linked.map((entry) => entry.INCIDENT_ID))],
        CLASSES: [...new Set(linked.map((entry) => entry.CLASS))],
        LAYERS: [...new Set(linked.map((entry) => entry.LAYER))],
        FAILURE_PATTERN: lesson.FAILURE_PATTERN,
        REMEDIATION: lesson.REMEDIATION,
        VERIFICATION: lesson.VERIFICATION,
        EVIDENCE: [...lesson.EVIDENCE],
        SCOPE: "PROJECT" as const,
        STATUS: "ACTIVE" as const,
      };
    });
}

export function validatePattern(pattern: FailurePattern): readonly string[] {
  const issues: string[] = [];
  if (!isBuntyId(pattern.PATTERN_ID ?? "") || !pattern.PATTERN_ID.startsWith("PAT-")) issues.push("PATTERN_ID is malformed.");
  if (!isProjectId(pattern.PROJECT_ID)) issues.push("PROJECT_ID is malformed.");
  if (!/^LESSON-\d{3}$/.test(pattern.LESSON_ID ?? "")) issues.push("LESSON_ID is malformed.");
  if (pattern.INCIDENT_IDS.some((id) => !isBuntyId(id) || !id.startsWith("INC-"))) issues.push("INCIDENT_IDS contains a malformed ID.");
  if (typeof pattern.FAILURE_PATTERN !== "string" || pattern.FAILURE_PATTERN.trim() === "") issues.push("FAILURE_PATTERN is required.");
  if (!["PROJECT", "PORTFOLIO"].includes(pattern.SCOPE)) issues.push("SCOPE is invalid.");
  if (pattern.SCOPE === "PORTFOLIO") issues.push("PORTFOLIO scope needs the cross-project reuse checks (CAP-MEM-FAIL-003), which are not implemented.");
  if (!["ACTIVE", "SUPERSEDED", "RETIRED"].includes(pattern.STATUS)) issues.push("STATUS is invalid.");
  return issues;
}

export function failurePatternPath(root: string, projectId: string): string {
  return join(phase5Dir(root, projectId), "failure-patterns.json");
}

/** Per-project pattern store. Patterns are never deleted: a pattern that stops applying is SUPERSEDED or RETIRED with a reason. */
export class FailurePatternStore {
  constructor(readonly path: string, readonly projectId: BuntyId<"PRJ">) {}

  static forProject(root: string, projectId: BuntyId<"PRJ">): FailurePatternStore {
    return new FailurePatternStore(failurePatternPath(root, projectId), projectId);
  }

  list(): FailurePattern[] {
    if (!existsSync(this.path)) return [];
    return (JSON.parse(readFileSync(this.path, "utf8")) as { patterns: FailurePattern[] }).patterns;
  }

  private write(patterns: readonly FailurePattern[]): void {
    mkdirSync(dirname(this.path), { recursive: true });
    const temporary = `${this.path}.tmp`;
    writeFileSync(temporary, `${JSON.stringify({ projectId: this.projectId, patterns }, null, 2)}\n`);
    replaceFileSync(temporary, this.path);
  }

  add(pattern: FailurePattern): void {
    if (pattern.PROJECT_ID !== this.projectId) throw new Error(`Pattern for ${pattern.PROJECT_ID} refused by the ${this.projectId} store.`);
    const issues = validatePattern(pattern);
    if (issues.length > 0) throw new Error(`Invalid failure pattern: ${issues.join(" ")}`);
    const patterns = this.list();
    if (patterns.some((item) => item.PATTERN_ID === pattern.PATTERN_ID || item.LESSON_ID === pattern.LESSON_ID)) throw new Error(`Duplicate failure pattern ${pattern.PATTERN_ID} (${pattern.LESSON_ID}).`);
    this.write([...patterns, pattern]);
  }

  /** Adds patterns that are not stored yet; existing ones are left exactly as they are. */
  seed(patterns: readonly FailurePattern[]): { readonly added: number; readonly skipped: number } {
    let added = 0;
    for (const pattern of patterns) {
      if (this.list().some((item) => item.PATTERN_ID === pattern.PATTERN_ID)) continue;
      this.add(pattern);
      added += 1;
    }
    return { added, skipped: patterns.length - added };
  }

  setStatus(patternId: BuntyId<"PAT">, status: Exclude<PatternStatus, "ACTIVE">, reason: string): void {
    if (reason.trim() === "") throw new Error("A status change needs a reason.");
    const patterns = this.list();
    if (!patterns.some((item) => item.PATTERN_ID === patternId)) throw new Error(`Unknown pattern ${patternId}.`);
    this.write(patterns.map((item) => (item.PATTERN_ID === patternId ? { ...item, STATUS: status, STATUS_REASON: reason } : item)));
  }

  linkedTo(incidentId: BuntyId<"INC">): FailurePattern[] {
    return this.list().filter((item) => item.INCIDENT_IDS.includes(incidentId));
  }
}
