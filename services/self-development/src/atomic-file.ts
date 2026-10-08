import { renameSync } from "node:fs";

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
