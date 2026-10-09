import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createExclusiveFile, holderState, newNonce, ownProcessStart, systemProcessProbe, takeOverStale, type ProcessProbe } from "../../process-identity.js";
import { writeFileAtomicSync } from "../../atomic-file.js";

/**
 * DEC-041 project lease: one controller per project at a time. The autopilot and every mutating `bunty` command hold
 * `artifacts/phase5/<PRJ>/autopilot/controller.lease` while they change state; a second process gets WAITING and changes
 * nothing. A lease is taken over only when the same host holds it and its process is provably gone (dead pid, or a pid
 * reused by another process). A lease from another host or an unreadable lease is never taken over (LEASE_UNVERIFIABLE).
 */
export interface LeaseRecord {
  readonly pid: number;
  readonly hostname: string;
  readonly processStart: number;
  readonly nonce: string;
  readonly command: string;
  readonly acquiredAt: string;
  readonly heartbeatAt: string;
}

export type LeaseAcquisition =
  | { readonly kind: "ACQUIRED"; readonly lease: ProjectLease; readonly tookOver: LeaseRecord | null }
  | { readonly kind: "WAITING"; readonly holder: LeaseRecord; readonly message: string }
  | { readonly kind: "LEASE_UNVERIFIABLE"; readonly path: string; readonly message: string };

export interface LeaseOptions {
  readonly command: string;
  readonly now?: () => string;
  readonly probe?: ProcessProbe;
}

export const leasePath = (root: string, projectId: string): string => join(root, "artifacts", "phase5", projectId, "autopilot", "controller.lease");

export function readLease(root: string, projectId: string): LeaseRecord | "UNREADABLE" | null {
  const file = leasePath(root, projectId);
  if (!existsSync(file)) return null;
  try {
    const record = JSON.parse(readFileSync(file, "utf8")) as Partial<LeaseRecord>;
    if (typeof record.pid !== "number" || typeof record.hostname !== "string" || typeof record.nonce !== "string") return "UNREADABLE";
    return record as LeaseRecord;
  } catch {
    return "UNREADABLE";
  }
}

export class ProjectLease {
  private released = false;

  constructor(
    readonly root: string,
    readonly projectId: string,
    public record: LeaseRecord,
    private readonly now: () => string,
  ) {}

  /** Still held by this process (the file names this lease's nonce). */
  held(): boolean {
    const current = readLease(this.root, this.projectId);
    return !this.released && current !== null && current !== "UNREADABLE" && current.nonce === this.record.nonce;
  }

  heartbeat(): void {
    if (!this.held()) return;
    this.record = { ...this.record, heartbeatAt: this.now() };
    writeFileAtomicSync(leasePath(this.root, this.projectId), `${JSON.stringify(this.record)}\n`);
  }

  release(): void {
    if (this.held()) rmSync(leasePath(this.root, this.projectId), { force: true });
    this.released = true;
  }
}

const describe = (holder: LeaseRecord) => `controller pid ${holder.pid} on ${holder.hostname} (${holder.command}, since ${holder.acquiredAt})`;

export function acquireProjectLease(root: string, projectId: string, options: LeaseOptions): LeaseAcquisition {
  const now = options.now ?? (() => new Date().toISOString());
  const probe = options.probe ?? systemProcessProbe;
  const file = leasePath(root, projectId);
  mkdirSync(join(root, "artifacts", "phase5", projectId, "autopilot"), { recursive: true });
  const at = now();
  const record: LeaseRecord = { pid: process.pid, hostname: probe.hostname(), processStart: ownProcessStart(), nonce: newNonce(), command: options.command, acquiredAt: at, heartbeatAt: at };
  const content = `${JSON.stringify(record)}\n`;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (createExclusiveFile(file, content)) return { kind: "ACQUIRED", lease: new ProjectLease(root, projectId, record, now), tookOver: null };
    const holder = readLease(root, projectId);
    if (holder === null) continue;
    if (holder === "UNREADABLE") return { kind: "LEASE_UNVERIFIABLE", path: file, message: `The controller lease of ${projectId} cannot be read, so its holder cannot be verified; it is never taken over.` };
    const state = holderState(holder, probe);
    if (state === "OTHER_HOST") return { kind: "LEASE_UNVERIFIABLE", path: file, message: `The controller lease of ${projectId} is held by ${describe(holder)}, another host; it is never taken over from here.` };
    if (state === "ALIVE") return { kind: "WAITING", holder, message: `${describe(holder)} holds ${projectId}; nothing was changed.` };
    if (takeOverStale(file, holder.nonce, () => holderState(holder, probe) === "DEAD", content)) return { kind: "ACQUIRED", lease: new ProjectLease(root, projectId, record, now), tookOver: holder };
  }
  const holder = readLease(root, projectId);
  return holder && holder !== "UNREADABLE"
    ? { kind: "WAITING", holder, message: `${describe(holder)} holds ${projectId}; nothing was changed.` }
    : { kind: "LEASE_UNVERIFIABLE", path: file, message: `The controller lease of ${projectId} changed while it was being acquired; nothing was changed.` };
}

/**
 * Human-authorised release of a lease BUNTY cannot verify (another host or unreadable), after the human confirmed that no
 * BUNTY process holds it. The lease is moved aside, never deleted, so the evidence stays.
 */
export function breakUnverifiableLease(root: string, projectId: string, probe: ProcessProbe = systemProcessProbe): { readonly broken: boolean; readonly reason: string } {
  const holder = readLease(root, projectId);
  if (holder === null) return { broken: false, reason: "No controller lease exists." };
  if (holder !== "UNREADABLE" && holderState(holder, probe) === "ALIVE") return { broken: false, reason: `${describe(holder)} is alive on this host; it is not broken.` };
  const file = leasePath(root, projectId);
  const content = readFileSync(file, "utf8");
  writeFileSync(`${file}.broken-${Date.now()}`, content, "utf8");
  rmSync(file, { force: true });
  return { broken: true, reason: holder === "UNREADABLE" ? "The unreadable lease was moved aside." : `The lease of ${describe(holder)} was moved aside.` };
}
