import type { ChangeBudgetSnapshot } from "./types.js";

export interface ChangeLimits {
  readonly maxFiles: number;
  readonly maxChangedLines: number;
}

export type BudgetDecision =
  | { readonly action: "CONTINUE" }
  | { readonly action: "REJECT_CANDIDATE"; readonly reason: string }
  | { readonly action: "STOP"; readonly reason: string };

export class ChangeBudget {
  private expectedFiles = 0;
  private expectedChangedLines = 0;
  private actualFiles = 0;
  private actualChangedLines = 0;
  private newFailuresIntroduced = 0;
  private resolvedFailures = 0;
  private repairAttempts = 0;
  private rejectedCandidates = 0;
  private stopReason: string | undefined;
  private readonly failureHistory: string[] = [];

  constructor(readonly limits: ChangeLimits) {}

  declare(expectedFiles: number, expectedChangedLines: number): string | undefined {
    this.expectedFiles = Math.max(1, Math.round(expectedFiles));
    this.expectedChangedLines = Math.max(1, Math.round(expectedChangedLines));
    if (this.expectedFiles > this.limits.maxFiles || this.expectedChangedLines > this.limits.maxChangedLines) {
      return this.stop(`declared scope (${this.expectedFiles} files, ~${this.expectedChangedLines} lines) exceeds the safe change limit (${this.limits.maxFiles} files, ${this.limits.maxChangedLines} lines)`);
    }
    return undefined;
  }

  measure(files: number, changedLines: number): string | undefined {
    this.actualFiles = files;
    this.actualChangedLines = changedLines;
    if (files > this.limits.maxFiles || changedLines > this.limits.maxChangedLines) {
      return this.stop(`actual change (${files} files, ${changedLines} lines) exceeds the safe change limit (${this.limits.maxFiles} files, ${this.limits.maxChangedLines} lines)`);
    }
    const lineAllowance = Math.max(this.expectedChangedLines * 2, this.expectedChangedLines + 40);
    const fileAllowance = this.expectedFiles + 2;
    if (this.expectedChangedLines > 0 && (changedLines > lineAllowance || files > fileAllowance)) {
      return this.stop(`actual change (${files} files, ${changedLines} lines) greatly exceeds the declared scope (${this.expectedFiles} files, ~${this.expectedChangedLines} lines)`);
    }
    return undefined;
  }

  record(files: number, changedLines: number): void {
    this.actualFiles = files;
    this.actualChangedLines = changedLines;
  }

  assessAttempt(newFailures: readonly string[], resolved: number, remainingFailures: readonly string[]): BudgetDecision {
    this.newFailuresIntroduced = newFailures.length;
    this.resolvedFailures = resolved;
    const signature = [...remainingFailures].sort().join("|");
    const repeated = signature.length > 0 && this.failureHistory.includes(signature);
    this.failureHistory.push(signature);
    if (newFailures.length > 0 && newFailures.length > resolved) {
      this.rejectedCandidates += 1;
      if (repeated) return { action: "STOP", reason: this.stop(`repeated repair without progress: the same failures returned (${remainingFailures.slice(0, 3).join("; ")})`) };
      return { action: "REJECT_CANDIDATE", reason: `candidate introduced ${newFailures.length} new failure(s) but resolved ${resolved}: ${newFailures.slice(0, 3).join("; ")}` };
    }
    if (repeated) return { action: "STOP", reason: this.stop(`repeated repair without progress: the same failures remain (${remainingFailures.slice(0, 3).join("; ")})`) };
    return { action: "CONTINUE" };
  }

  recordRepair(): void {
    this.repairAttempts += 1;
  }

  stop(reason: string): string {
    this.stopReason ??= reason;
    return reason;
  }

  get stopped(): string | undefined {
    return this.stopReason;
  }

  snapshot(): ChangeBudgetSnapshot {
    return {
      expectedFiles: this.expectedFiles,
      expectedChangedLines: this.expectedChangedLines,
      maxFiles: this.limits.maxFiles,
      maxChangedLines: this.limits.maxChangedLines,
      actualFiles: this.actualFiles,
      actualChangedLines: this.actualChangedLines,
      newFailuresIntroduced: this.newFailuresIntroduced,
      resolvedFailures: this.resolvedFailures,
      repairAttempts: this.repairAttempts,
      rejectedCandidates: this.rejectedCandidates,
      ...(this.stopReason ? { stopReason: this.stopReason } : {}),
    };
  }
}
