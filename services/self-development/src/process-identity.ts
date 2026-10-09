import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { linkSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { hostname as osHostname } from "node:os";

/**
 * DEC-041 process identity for locks and leases. A holder is identified by host, pid and process start time, so a pid
 * that the OS reused for an unrelated process is not mistaken for the original holder. A holder on another host, or one
 * whose identity cannot be established, is never taken over.
 */
export interface ProcessProbe {
  readonly hostname: () => string;
  readonly alive: (pid: number) => boolean;
  /** Start time of a live process in epoch milliseconds, or null when it cannot be determined. */
  readonly startedAt: (pid: number) => number | null;
}

export interface HolderIdentity {
  readonly pid: number;
  readonly hostname?: string;
  readonly processStart?: number;
}

export type HolderState = "ALIVE" | "DEAD" | "OTHER_HOST";

/** Process starts within this tolerance are the same process (clock granularity of the probes differs). */
const START_TOLERANCE_MS = 5_000;

export const ownProcessStart = (): number => Math.round(Date.now() - process.uptime() * 1000);

function aliveByKill(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

function startedAtBySystem(pid: number): number | null {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  const probe =
    process.platform === "win32"
      ? spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `(Get-Process -Id ${pid} -ErrorAction Stop).StartTime.ToUniversalTime().ToString('o')`], { encoding: "utf8", timeout: 8_000, windowsHide: true })
      : spawnSync("ps", ["-o", "lstart=", "-p", String(pid)], { encoding: "utf8", timeout: 5_000 });
  if (probe.status !== 0 || typeof probe.stdout !== "string") return null;
  const parsed = Date.parse(probe.stdout.trim());
  return Number.isFinite(parsed) ? parsed : null;
}

export const systemProcessProbe: ProcessProbe = { hostname: osHostname, alive: aliveByKill, startedAt: startedAtBySystem };

export function holderState(holder: HolderIdentity, probe: ProcessProbe = systemProcessProbe): HolderState {
  if (holder.hostname !== undefined && holder.hostname !== probe.hostname()) return "OTHER_HOST";
  if (!probe.alive(holder.pid)) return "DEAD";
  if (holder.processStart === undefined) return "ALIVE";
  const started = holder.pid === process.pid ? ownProcessStart() : probe.startedAt(holder.pid);
  if (started === null) return "ALIVE";
  return Math.abs(started - holder.processStart) > START_TOLERANCE_MS ? "DEAD" : "ALIVE";
}

export const newNonce = (): string => randomBytes(8).toString("hex");

/**
 * Creates `path` with `content` only if it does not exist, atomically and never half-written: the content is written to a
 * unique temp file first and then hard-linked into place (link fails if the target exists). Returns false when it exists.
 */
export function createExclusiveFile(path: string, content: string): boolean {
  const temp = `${path}.${process.pid}.${newNonce()}.tmp`;
  writeFileSync(temp, content, { encoding: "utf8", flag: "wx" });
  try {
    linkSync(temp, path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw error;
  } finally {
    rmSync(temp, { force: true });
  }
}

/** The nonce of a lock written before DEC-041, which recorded no nonce. */
export const LEGACY_NONCE = "legacy";

/** A takeover mutex older than this was left by a crashed process (a takeover itself takes milliseconds). */
const TAKEOVER_MUTEX_STALE_MS = 60_000;

/**
 * Replaces a provably stale lock with `content`, with one winner. Takeovers are serialised by an atomic `mkdir` mutex; under
 * it the lock is read again and moved aside to `<path>.stale-<nonce>` only if it is still the same stale record, then the new
 * lock is created exclusively. Returns false when another process won or the lock is no longer stale.
 */
export function takeOverStale(path: string, nonce: string, stillStale: (currentNonce: string | undefined) => boolean, content: string, unreadable = false): boolean {
  const mutex = `${path}.takeover`;
  try {
    mkdirSync(mutex);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    try {
      if (Date.now() - statSync(mutex).mtimeMs < TAKEOVER_MUTEX_STALE_MS) return false;
      rmSync(mutex, { recursive: true, force: true });
      mkdirSync(mutex);
    } catch {
      return false;
    }
  }
  try {
    let current: string | undefined;
    try {
      current = (JSON.parse(readFileSync(path, "utf8")) as { nonce?: string }).nonce ?? LEGACY_NONCE;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return createExclusiveFile(path, content);
      current = undefined;
    }
    if ((unreadable ? current !== undefined : current !== nonce) || !stillStale(current)) return false;
    renameSync(path, `${path}.stale-${nonce}`);
    return createExclusiveFile(path, content);
  } finally {
    rmSync(mutex, { recursive: true, force: true });
  }
}
