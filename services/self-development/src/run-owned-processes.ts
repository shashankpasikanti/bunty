import { execFile } from "node:child_process";

/** One entry of the host process list. createdAt is an ISO time, or null when the OS does not report it. */
export interface ProcessEntry {
  readonly pid: number;
  readonly parentPid: number;
  readonly name: string;
  readonly createdAt: string | null;
  readonly workingSetMb: number;
}

/**
 * The processes a certification run owns: descendants of the gate process (rootPid) by parent links, where every process
 * on the chain was created at or after the run started, so a reused PID never counts. The gate itself is excluded. Nothing
 * is selected by name, so Docker Desktop, its VM and every other user process are never selected unless the gate spawned them.
 */
export function runOwnedProcesses(snapshot: readonly ProcessEntry[], options: { readonly rootPid: number; readonly startedAt: string }): ProcessEntry[] {
  const started = Date.parse(options.startedAt);
  if (!Number.isFinite(started)) return [];
  const createdAfterStart = (entry: ProcessEntry) => entry.createdAt !== null && Number.isFinite(Date.parse(entry.createdAt)) && Date.parse(entry.createdAt) >= started;
  const children = new Map<number, ProcessEntry[]>();
  for (const entry of snapshot) {
    if (entry.pid === entry.parentPid) continue;
    children.set(entry.parentPid, [...(children.get(entry.parentPid) ?? []), entry]);
  }
  const owned: ProcessEntry[] = [];
  const seen = new Set<number>([options.rootPid]);
  const queue = [options.rootPid];
  while (queue.length > 0) {
    const parent = queue.shift() as number;
    for (const child of children.get(parent) ?? []) {
      if (seen.has(child.pid) || !createdAfterStart(child)) continue;
      seen.add(child.pid);
      owned.push(child);
      queue.push(child.pid);
    }
  }
  return owned;
}

function execText(command: string, args: readonly string[], timeoutMs: number): Promise<string | undefined> {
  return new Promise((resolveText) => {
    execFile(command, [...args], { timeout: timeoutMs, windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (error, stdout) => resolveText(error ? undefined : String(stdout)));
  });
}

/** Parses `pid|ppid|created ISO or empty|working set bytes|name` lines (the Windows snapshot format). */
export function parseWindowsSnapshot(text: string): ProcessEntry[] {
  const entries: ProcessEntry[] = [];
  for (const line of text.split(/\r?\n/)) {
    const [pid, parentPid, createdAt, bytes, ...name] = line.split("|");
    if (!pid || !/^\d+$/.test(pid.trim()) || !/^\d+$/.test((parentPid ?? "").trim())) continue;
    entries.push({ pid: Number(pid), parentPid: Number(parentPid), name: name.join("|").trim(), createdAt: createdAt?.trim() ? new Date(createdAt.trim()).toISOString() : null, workingSetMb: Number(bytes) / (1024 * 1024) || 0 });
  }
  return entries;
}

/** Parses `ps -eo pid=,ppid=,rss=,lstart=,comm=` output (lstart is five fields such as `Fri Oct  9 07:03:15 2026`). */
export function parsePsSnapshot(text: string): ProcessEntry[] {
  const entries: ProcessEntry[] = [];
  for (const line of text.split(/\r?\n/)) {
    const fields = line.trim().split(/\s+/);
    if (fields.length < 9 || !fields.slice(0, 3).every((field) => /^\d+$/.test(field))) continue;
    const created = Date.parse(fields.slice(3, 8).join(" "));
    entries.push({ pid: Number(fields[0]), parentPid: Number(fields[1]), name: fields.slice(8).join(" "), createdAt: Number.isFinite(created) ? new Date(created).toISOString() : null, workingSetMb: Number(fields[2]) / 1024 });
  }
  return entries;
}

/** The host process list, or undefined when it cannot be read (then nothing is ever terminated). */
export async function processSnapshot(): Promise<ProcessEntry[] | undefined> {
  if (process.platform === "win32") {
    const script = "Get-CimInstance Win32_Process | ForEach-Object { $c = if ($_.CreationDate) { $_.CreationDate.ToUniversalTime().ToString('o') } else { '' }; \"$($_.ProcessId)|$($_.ParentProcessId)|$c|$($_.WorkingSetSize)|$($_.Name)\" }";
    const text = await execText("powershell", ["-NoProfile", "-Command", script], 60_000);
    return text === undefined ? undefined : parseWindowsSnapshot(text);
  }
  const text = await execText("ps", ["-eo", "pid=,ppid=,rss=,lstart=,comm="], 30_000);
  return text === undefined ? undefined : parsePsSnapshot(text);
}

export interface RunOwnedCleanup {
  readonly snapshotAvailable: boolean;
  readonly found: readonly ProcessEntry[];
  readonly terminated: readonly number[];
  /** Exited on its own before termination, such as the process that read the snapshot. */
  readonly alreadyExited: readonly number[];
  readonly failed: readonly { readonly pid: number; readonly error: string }[];
}

/** Terminates only the run-owned processes of rootPid, by PID, deepest first. An unreadable process list terminates nothing. */
export async function cleanupRunOwnedProcesses(options: { readonly rootPid: number; readonly startedAt: string }): Promise<RunOwnedCleanup> {
  const snapshotStartedAt = Date.now();
  const snapshot = await processSnapshot();
  if (snapshot === undefined) return { snapshotAvailable: false, found: [], terminated: [], alreadyExited: [], failed: [] };
  // The snapshot helper is created after snapshotStartedAt and has exited, so its PID may already belong to someone else.
  const found = runOwnedProcesses(snapshot, options).filter((entry) => entry.pid !== process.pid && Date.parse(entry.createdAt as string) < snapshotStartedAt);
  const terminated: number[] = [];
  const alreadyExited: number[] = [];
  const failed: { pid: number; error: string }[] = [];
  for (const entry of [...found].reverse()) {
    try {
      process.kill(entry.pid, "SIGKILL");
      terminated.push(entry.pid);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ESRCH") alreadyExited.push(entry.pid);
      else failed.push({ pid: entry.pid, error: (error as Error).message });
    }
  }
  return { snapshotAvailable: true, found, terminated, alreadyExited, failed };
}
