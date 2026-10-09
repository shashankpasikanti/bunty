import { randomBytes } from "node:crypto";
import { closeSync, fsyncSync, mkdirSync, openSync, renameSync, rmSync, writeSync } from "node:fs";
import { dirname } from "node:path";

const TRANSIENT = new Set(["EPERM", "EBUSY", "EACCES"]);
const pause = new Int32Array(new SharedArrayBuffer(4));

/**
 * Replaces `target` with `temporary` atomically. On Windows a file that was just written can be held briefly by the
 * indexer or an antivirus scanner, which fails the rename with EPERM/EBUSY/EACCES; the rename is retried a bounded
 * number of times (under one second in total) before the error is raised (DEC-038).
 */
export function replaceFileSync(temporary: string, target: string): void {
  for (let attempt = 0; ; attempt += 1) {
    try {
      renameSync(temporary, target);
      return;
    } catch (error) {
      if (attempt >= 8 || !TRANSIENT.has((error as NodeJS.ErrnoException).code ?? "")) throw error;
      Atomics.wait(pause, 0, 0, 25 * (attempt + 1));
    }
  }
}

/** Writes `content` to `fd` completely and flushes it to the device. */
function writeAllAndSync(fd: number, content: string): void {
  const buffer = Buffer.from(content, "utf8");
  for (let offset = 0; offset < buffer.length; ) offset += writeSync(fd, buffer, offset, buffer.length - offset);
  fsyncSync(fd);
}

/** Best effort: makes a rename durable where the platform supports syncing a directory (not Windows). */
function syncDirectory(dir: string): void {
  if (process.platform === "win32") return;
  try {
    const fd = openSync(dir, "r");
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  } catch {
    // Some filesystems refuse to sync a directory; the rename itself is still atomic.
  }
}

/**
 * DEC-041: the whole file or the previous file, never a torn one. The content goes to a unique temp file
 * (`<path>.<pid>.<nonce>.tmp`, so concurrent writers never share one), is flushed with fsync, and then replaces the target
 * with a bounded retry. A temp file left by a crash is removed by the workspace janitor once its process is gone.
 */
export function writeFileAtomicSync(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.${randomBytes(8).toString("hex")}.tmp`;
  const fd = openSync(temporary, "wx");
  try {
    writeAllAndSync(fd, content);
  } finally {
    closeSync(fd);
  }
  try {
    replaceFileSync(temporary, path);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
  syncDirectory(dirname(path));
}

/** Appends `content` and flushes it to the device before returning (ledger lines). */
export function appendFileDurableSync(path: string, content: string): void {
  const fd = openSync(path, "a");
  try {
    writeAllAndSync(fd, content);
  } finally {
    closeSync(fd);
  }
}
