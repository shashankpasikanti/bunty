/**
 * Environment interruption detection (DEC-036). A command whose own timer should have stopped it at `timeoutMs` but whose
 * wall-clock duration is far beyond that, or a process heartbeat that stalled for over a minute, means the host itself
 * was suspended (sleep, hibernate, VM pause). Such a run is neither a pass nor a test failure: the candidate is verified
 * again. Portable: only wall-clock time and a timer heartbeat are used, no operating-system log.
 */
export type InterruptionCode = "HOST_SUSPENDED" | "VERIFICATION_INTERRUPTED";

export interface InterruptionEvidence {
  readonly CLASS: "ENVIRONMENT";
  readonly CODE: InterruptionCode;
  readonly command?: string;
  readonly wallClockMs: number;
  readonly timeoutMs: number;
  readonly overshootMs: number;
  readonly maxHeartbeatGapMs?: number;
  readonly detail: string;
}

export const HEARTBEAT_INTERVAL_MS = 5_000;
export const HEARTBEAT_GAP_LIMIT_MS = 60_000;

/** How far beyond its timeout a command may run before only a stopped clock explains it. */
export function suspendGraceMs(timeoutMs: number): number {
  return Math.max(60_000, Math.round(timeoutMs * 0.25));
}

export interface CommandTiming {
  readonly command?: string;
  readonly timeoutMs: number;
  readonly durationMs: number;
  readonly exitCode: number | null;
  readonly timedOut: boolean;
  readonly maxHeartbeatGapMs?: number;
}

export interface CommandObservation extends CommandTiming {
  readonly stdout?: string;
  readonly stderr?: string;
}

/**
 * A command that completed with an exit code is trusted even if the host slept meanwhile. A command that did not complete
 * is HOST_SUSPENDED when its timer overshot materially or the heartbeat stalled; VERIFICATION_INTERRUPTED when the process
 * was killed without timing out; and an ordinary timeout within the grace stays an ordinary timeout (null).
 */
export function detectSuspension(timing: CommandTiming): InterruptionEvidence | null {
  if (!timing.timedOut && timing.exitCode !== null) return null;
  const overshootMs = Math.max(0, timing.durationMs - timing.timeoutMs);
  const gap = timing.maxHeartbeatGapMs ?? 0;
  const base = { CLASS: "ENVIRONMENT" as const, ...(timing.command ? { command: timing.command } : {}), wallClockMs: timing.durationMs, timeoutMs: timing.timeoutMs, overshootMs, ...(timing.maxHeartbeatGapMs !== undefined ? { maxHeartbeatGapMs: timing.maxHeartbeatGapMs } : {}) };
  if (overshootMs > suspendGraceMs(timing.timeoutMs) || gap > HEARTBEAT_GAP_LIMIT_MS) {
    return { ...base, CODE: "HOST_SUSPENDED", detail: `host suspended: ${timing.command ?? "the command"} ran ${timing.durationMs} ms wall-clock against a ${timing.timeoutMs} ms timeout${gap > HEARTBEAT_GAP_LIMIT_MS ? `; the process heartbeat stalled for ${gap} ms` : ""}` };
  }
  if (!timing.timedOut && timing.exitCode === null) return { ...base, CODE: "VERIFICATION_INTERRUPTED", detail: `${timing.command ?? "the command"} was interrupted without an exit code` };
  return null;
}

/**
 * Docker and npm can report a child process signal even though the harness timer did not fire. With no compiler or TAP
 * failure evidence, that is an interrupted verification environment, not an implementation failure.
 */
export function detectProcessInterruption(timing: CommandObservation): InterruptionEvidence | null {
  const suspended = detectSuspension(timing);
  if (suspended) return suspended;
  if (timing.timedOut || timing.exitCode === 0) return null;
  const output = `${timing.stdout ?? ""}\n${timing.stderr ?? ""}`;
  if (!/\b(?:signal|killed by signal)\s+SIG(?:TERM|KILL)\b/i.test(output)) return null;
  if (/\berror TS\d+\b|^\s*not ok \d+\b|^# fail [1-9]\d*/im.test(output)) return null;
  const overshootMs = Math.max(0, timing.durationMs - timing.timeoutMs);
  return {
    CLASS: "ENVIRONMENT",
    CODE: "VERIFICATION_INTERRUPTED",
    ...(timing.command ? { command: timing.command } : {}),
    wallClockMs: timing.durationMs,
    timeoutMs: timing.timeoutMs,
    overshootMs,
    ...(timing.maxHeartbeatGapMs !== undefined ? { maxHeartbeatGapMs: timing.maxHeartbeatGapMs } : {}),
    detail: `${timing.command ?? "the command"} was terminated by SIGTERM/SIGKILL without compiler or test failure evidence`,
  };
}

export interface Heartbeat {
  /** Largest gap between heartbeat ticks observed since `startMs`, including the time since the last tick. */
  maxGapSince(startMs: number): number;
  stop(): void;
}

/** A timer heartbeat: while the host is suspended no tick fires, so the first tick after resume shows the gap. */
export function startHeartbeat(now: () => number = Date.now, intervalMs = HEARTBEAT_INTERVAL_MS): Heartbeat {
  let last = now();
  const gaps: { readonly at: number; readonly gap: number }[] = [];
  const timer = setInterval(() => {
    const at = now();
    const gap = at - last;
    if (gap > intervalMs * 2) gaps.push({ at, gap });
    if (gaps.length > 100) gaps.shift();
    last = at;
  }, intervalMs);
  timer.unref?.();
  return {
    maxGapSince(startMs) {
      const current = now();
      const observed = gaps.filter((item) => item.at > startMs).map((item) => Math.min(item.gap, item.at - startMs));
      return Math.max(0, current - Math.max(last, startMs), ...observed);
    },
    stop() {
      clearInterval(timer);
    },
  };
}

export const NO_HEARTBEAT: Heartbeat = { maxGapSince: () => 0, stop: () => undefined };

interface RecordedCheck {
  readonly name?: string;
  readonly command?: string;
  readonly status?: string;
  readonly exitCode?: number | null;
  readonly timedOut?: boolean;
  readonly durationMs?: number;
  readonly detail?: string;
}

/**
 * Reads a VERIFIED ledger entry recorded before DEC-036. Proof of a host suspend needs both: a check that did not complete
 * and ran far beyond the longest timeout any single command could have had, and a later check that never executed
 * (no exit code) because the runtime budget was consumed by the suspend.
 */
export function detectHistoricalSuspension(verification: { readonly checks?: readonly RecordedCheck[] } | undefined, commandTimeoutMs: number): InterruptionEvidence | null {
  const checks = verification?.checks ?? [];
  const stalled = checks.find((check) => typeof check.durationMs === "number" && (check.timedOut === true || check.exitCode === null || /timed out/i.test(check.detail ?? "")) && check.durationMs - commandTimeoutMs > suspendGraceMs(commandTimeoutMs));
  if (!stalled) return null;
  const neverRan = checks.filter((check) => check !== stalled && check.exitCode === undefined && /runtime exhausted|not run/i.test(check.detail ?? ""));
  if (neverRan.length === 0) return null;
  const durationMs = stalled.durationMs!;
  return {
    CLASS: "ENVIRONMENT",
    CODE: "HOST_SUSPENDED",
    ...(stalled.name ? { command: stalled.name } : {}),
    wallClockMs: durationMs,
    timeoutMs: commandTimeoutMs,
    overshootMs: durationMs - commandTimeoutMs,
    detail: `host suspended: ${stalled.name ?? "a check"} ran ${durationMs} ms wall-clock against at most a ${commandTimeoutMs} ms command timeout; ${neverRan.map((check) => check.name ?? "a check").join(", ")} never executed`,
  };
}

/** Historical ledger shape for npm/Docker signal stops recorded before signal-aware verification accounting. */
export function detectHistoricalProcessInterruption(verification: { readonly checks?: readonly RecordedCheck[] } | undefined, commandTimeoutMs: number): InterruptionEvidence | null {
  for (const check of verification?.checks ?? []) {
    if (typeof check.durationMs !== "number") continue;
    const command = check.command ?? check.name;
    const interrupted = detectProcessInterruption({
      ...(command ? { command } : {}),
      timeoutMs: commandTimeoutMs,
      durationMs: check.durationMs,
      exitCode: check.exitCode ?? null,
      timedOut: check.timedOut === true,
      ...(check.detail ? { stderr: check.detail } : {}),
    });
    if (interrupted) return interrupted;
  }
  return null;
}
