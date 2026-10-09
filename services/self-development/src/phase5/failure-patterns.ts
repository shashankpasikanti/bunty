import { createHash } from "node:crypto";
import { writeFileAtomicSync } from "../atomic-file.js";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createBuntyId, isBuntyId, type BuntyId } from "../../../../packages/contracts/src/ids.js";
import type { FailureClass, FailureLayer } from "./error-intelligence.js";
import { isProjectId } from "./error-intelligence.js";
import { phase5Dir, type IncidentEntry } from "./incident-registry.js";
import { SAFE_AUTO_FIXES, SELF_HEAL_CLASSES, type SafeAutoFix, type SelfHealClass } from "./self-heal/classes.js";

export type PatternStatus = "ACTIVE" | "SUPERSEDED" | "RETIRED";

/** LESSON: a verified lesson (DEC-020). RESOLVED_INCIDENT: a root cause proven, repaired and verified (DEC-043 failure memory). */
export type PatternSource = "LESSON" | "RESOLVED_INCIDENT";
export type PatternEnvironment = "DOCKER_SANDBOX" | "LOCAL_PROCESS" | "HOST";

/** When a remembered remediation applies again. Every listed field must match; an empty rule never applies. */
export interface ApplicabilityRule {
  readonly FAILURE_CODES?: readonly string[];
  readonly HALT_CODES?: readonly string[];
  readonly DISPOSITIONS?: readonly string[];
  /** Exact historical work orders; a remediation proven for one work order is not assumed for another. */
  readonly WORK_IDS?: readonly string[];
  readonly CLASSES?: readonly SelfHealClass[];
  /** Regular expressions that must all match the recorded failure detail (incident summary or halt reason). */
  readonly DETAIL_PATTERNS?: readonly string[];
  /** The remediation commits that must be in the history of HEAD (the fix is still present). */
  readonly REQUIRES_COMMITS_IN_HEAD?: readonly string[];
  readonly ENVIRONMENTS?: readonly PatternEnvironment[];
}

export interface PatternRepair {
  readonly ACTION: SafeAutoFix;
  readonly DESCRIPTION: string;
  /** Files the repair changes; a repair outside the approved scope or inside protected code is only proposed. */
  readonly PATHS?: readonly string[];
}

export interface DoNotRetryRule {
  /** After this many failed reuses the pattern no longer applies (anti-thrashing across missions). */
  readonly MAX_FAILED_REUSE: number;
  readonly DESCRIPTION: string;
}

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
  readonly SOURCE?: PatternSource;
  readonly FAILURE_SIGNATURE?: string;
  readonly ROOT_CAUSE_CLASS?: SelfHealClass;
  readonly ROOT_CAUSE?: string;
  readonly ENVIRONMENT?: readonly PatternEnvironment[];
  readonly APPLICABILITY_RULE?: ApplicabilityRule;
  readonly REPAIR?: PatternRepair;
  readonly DO_NOT_RETRY_RULE?: DoNotRetryRule;
  readonly FIRST_SEEN?: string;
  readonly LAST_SEEN?: string;
  readonly OCCURRENCE_COUNT?: number;
  readonly SUCCESSFUL_REUSE_COUNT?: number;
  readonly FAILED_REUSE_COUNT?: number;
}

/** Facts of the current failure that a pattern's applicability rule is evaluated against. */
export interface ApplicabilityFacts {
  readonly failureCode: string | null;
  readonly haltCode: string | null;
  readonly disposition: string | null;
  readonly workId: string | null;
  readonly selfHealClass: SelfHealClass | null;
  readonly detail: string | null;
  readonly environment: PatternEnvironment;
  readonly inHead: (commit: string) => boolean;
}

/** Whether a remembered remediation provably applies to this failure. Retired, superseded or over-failed patterns never apply. */
export function patternApplies(pattern: FailurePattern, facts: ApplicabilityFacts): { readonly applies: boolean; readonly reasons: readonly string[] } {
  const reasons: string[] = [];
  const rule = pattern.APPLICABILITY_RULE;
  if (pattern.STATUS !== "ACTIVE") reasons.push(`pattern is ${pattern.STATUS}`);
  if (!rule || !pattern.REPAIR) reasons.push("pattern has no applicability rule or repair");
  if (rule) {
    const listed = [rule.FAILURE_CODES, rule.HALT_CODES, rule.DISPOSITIONS, rule.WORK_IDS, rule.CLASSES].some((items) => items !== undefined && items.length > 0);
    if (!listed) reasons.push("applicability rule names no failure");
    const match = (label: string, items: readonly string[] | undefined, value: string | null) => {
      if (items !== undefined && items.length > 0 && (value === null || !items.includes(value))) reasons.push(`${label} ${value ?? "(none)"} is not in ${items.join(", ")}`);
    };
    match("failure code", rule.FAILURE_CODES, facts.failureCode);
    match("halt code", rule.HALT_CODES, facts.haltCode);
    match("disposition", rule.DISPOSITIONS, facts.disposition);
    match("work order", rule.WORK_IDS, facts.workId);
    match("class", rule.CLASSES, facts.selfHealClass);
    match("environment", rule.ENVIRONMENTS, facts.environment);
    for (const source of rule.DETAIL_PATTERNS ?? []) {
      let matched = false;
      try {
        matched = facts.detail !== null && new RegExp(source).test(facts.detail);
      } catch {
        matched = false;
      }
      if (!matched) reasons.push(`failure detail does not match /${source}/`);
    }
    for (const commit of rule.REQUIRES_COMMITS_IN_HEAD ?? []) if (!facts.inHead(commit)) reasons.push(`remediation commit ${commit} is not in HEAD`);
  }
  const limit = pattern.DO_NOT_RETRY_RULE?.MAX_FAILED_REUSE;
  if (limit !== undefined && (pattern.FAILED_REUSE_COUNT ?? 0) >= limit) reasons.push(`failed reuse ${pattern.FAILED_REUSE_COUNT} reached the do-not-retry limit ${limit}`);
  return { applies: reasons.length === 0, reasons };
}

export function resolvedPatternIdFor(projectId: string, signature: string): BuntyId<"PAT"> {
  return createBuntyId("PAT", createHash("sha256").update(JSON.stringify(["PAT", projectId, "RESOLVED_INCIDENT", signature])).digest("hex"));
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

/** Historical remediations the owner approved (DEC-036..DEC-042), committed so a fresh checkout remembers them. */
export const SELF_HEAL_PATTERNS_PATH = "docs/self-improvement/BUNTY_SELF_HEAL_PATTERNS.json";

type SeedPattern = Omit<FailurePattern, "PATTERN_ID" | "PROJECT_ID" | "SOURCE" | "SCOPE" | "STATUS"> & { readonly FAILURE_SIGNATURE: string };

/** Loads the committed historical remediations as RESOLVED_INCIDENT patterns of `projectId`; an absent file is no patterns. */
export function loadSelfHealPatterns(root: string, projectId: BuntyId<"PRJ">): FailurePattern[] {
  const file = join(root, SELF_HEAL_PATTERNS_PATH);
  if (!existsSync(file)) return [];
  return (JSON.parse(readFileSync(file, "utf8")) as { patterns: SeedPattern[] }).patterns.map((seed) => ({
    ...seed,
    PATTERN_ID: resolvedPatternIdFor(projectId, seed.FAILURE_SIGNATURE),
    PROJECT_ID: projectId,
    SOURCE: "RESOLVED_INCIDENT" as const,
    SCOPE: "PROJECT" as const,
    STATUS: "ACTIVE" as const,
  }));
}

export function validatePattern(pattern: FailurePattern): readonly string[] {
  const issues: string[] = [];
  if (!isBuntyId(pattern.PATTERN_ID ?? "") || !pattern.PATTERN_ID.startsWith("PAT-")) issues.push("PATTERN_ID is malformed.");
  if (!isProjectId(pattern.PROJECT_ID)) issues.push("PROJECT_ID is malformed.");
  const resolved = pattern.SOURCE === "RESOLVED_INCIDENT";
  if (pattern.SOURCE !== undefined && pattern.SOURCE !== "LESSON" && !resolved) issues.push("SOURCE is invalid.");
  if (!(resolved ? /^(LESSON-\d{3}|DEC-\d{3}|SHC-[A-F0-9]{16})$/ : /^LESSON-\d{3}$/).test(pattern.LESSON_ID ?? "")) issues.push("LESSON_ID is malformed.");
  if (resolved) {
    if (!/^[0-9a-f]{16,64}$/.test(pattern.FAILURE_SIGNATURE ?? "")) issues.push("A resolved incident needs a FAILURE_SIGNATURE.");
    if (!pattern.ROOT_CAUSE_CLASS || !(SELF_HEAL_CLASSES as readonly string[]).includes(pattern.ROOT_CAUSE_CLASS)) issues.push("A resolved incident needs a ROOT_CAUSE_CLASS.");
    if (typeof pattern.ROOT_CAUSE !== "string" || pattern.ROOT_CAUSE.trim() === "") issues.push("A resolved incident needs a ROOT_CAUSE.");
    if (!pattern.APPLICABILITY_RULE) issues.push("A resolved incident needs an APPLICABILITY_RULE.");
    if (!pattern.REPAIR || !(SAFE_AUTO_FIXES as readonly string[]).includes(pattern.REPAIR.ACTION)) issues.push("A resolved incident needs a REPAIR with a known ACTION.");
    if (!pattern.DO_NOT_RETRY_RULE || !Number.isInteger(pattern.DO_NOT_RETRY_RULE.MAX_FAILED_REUSE) || pattern.DO_NOT_RETRY_RULE.MAX_FAILED_REUSE < 1) issues.push("A resolved incident needs a DO_NOT_RETRY_RULE.");
  }
  for (const key of ["OCCURRENCE_COUNT", "SUCCESSFUL_REUSE_COUNT", "FAILED_REUSE_COUNT"] as const) {
    const value = pattern[key];
    if (value !== undefined && (!Number.isInteger(value) || value < 0)) issues.push(`${key} must be a non-negative integer.`);
  }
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
    writeFileAtomicSync(this.path, `${JSON.stringify({ projectId: this.projectId, patterns }, null, 2)}\n`);
  }

  add(pattern: FailurePattern): void {
    if (pattern.PROJECT_ID !== this.projectId) throw new Error(`Pattern for ${pattern.PROJECT_ID} refused by the ${this.projectId} store.`);
    const issues = validatePattern(pattern);
    if (issues.length > 0) throw new Error(`Invalid failure pattern: ${issues.join(" ")}`);
    const patterns = this.list();
    const duplicate = (item: FailurePattern) =>
      item.PATTERN_ID === pattern.PATTERN_ID ||
      (pattern.SOURCE === "RESOLVED_INCIDENT" ? item.SOURCE === "RESOLVED_INCIDENT" && item.FAILURE_SIGNATURE === pattern.FAILURE_SIGNATURE : item.SOURCE !== "RESOLVED_INCIDENT" && item.LESSON_ID === pattern.LESSON_ID);
    if (patterns.some(duplicate)) throw new Error(`Duplicate failure pattern ${pattern.PATTERN_ID} (${pattern.LESSON_ID}).`);
    this.write([...patterns, pattern]);
  }

  /**
   * DEC-043 failure memory: records a proven, repaired and verified root cause. A known signature only gains an occurrence
   * (LAST_SEEN, OCCURRENCE_COUNT); its rule, repair and history are never rewritten.
   */
  recordResolution(pattern: FailurePattern, at: string): { readonly added: boolean; readonly pattern: FailurePattern } {
    const existing = this.list().find((item) => item.SOURCE === "RESOLVED_INCIDENT" && item.FAILURE_SIGNATURE === pattern.FAILURE_SIGNATURE);
    if (existing) {
      const updated = { ...existing, LAST_SEEN: at, OCCURRENCE_COUNT: (existing.OCCURRENCE_COUNT ?? 1) + 1 };
      this.replace(updated);
      return { added: false, pattern: updated };
    }
    const fresh: FailurePattern = { ...pattern, SOURCE: "RESOLVED_INCIDENT", FIRST_SEEN: pattern.FIRST_SEEN ?? at, LAST_SEEN: at, OCCURRENCE_COUNT: pattern.OCCURRENCE_COUNT ?? 1, SUCCESSFUL_REUSE_COUNT: pattern.SUCCESSFUL_REUSE_COUNT ?? 0, FAILED_REUSE_COUNT: pattern.FAILED_REUSE_COUNT ?? 0 };
    this.add(fresh);
    return { added: true, pattern: fresh };
  }

  /** Counts one reuse of a pattern by the self-heal supervisor; the do-not-retry rule reads FAILED_REUSE_COUNT. */
  recordReuse(patternId: BuntyId<"PAT">, outcome: "SUCCESS" | "FAILED", at: string): FailurePattern {
    const pattern = this.list().find((item) => item.PATTERN_ID === patternId);
    if (!pattern) throw new Error(`Unknown pattern ${patternId}.`);
    const updated = {
      ...pattern,
      LAST_SEEN: at,
      SUCCESSFUL_REUSE_COUNT: (pattern.SUCCESSFUL_REUSE_COUNT ?? 0) + (outcome === "SUCCESS" ? 1 : 0),
      FAILED_REUSE_COUNT: (pattern.FAILED_REUSE_COUNT ?? 0) + (outcome === "FAILED" ? 1 : 0),
    };
    this.replace(updated);
    return updated;
  }

  private replace(pattern: FailurePattern): void {
    const issues = validatePattern(pattern);
    if (issues.length > 0) throw new Error(`Invalid failure pattern: ${issues.join(" ")}`);
    this.write(this.list().map((item) => (item.PATTERN_ID === pattern.PATTERN_ID ? pattern : item)));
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
