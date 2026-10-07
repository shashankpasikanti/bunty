import { execFile } from "node:child_process";
import { readFileSync, statfsSync } from "node:fs";
import { freemem, totalmem } from "node:os";

/** Minimum resources before heavy Docker validation may start. Environment overrides can only raise them. */
export interface ResourceThresholds {
  readonly minFreePhysicalMb: number;
  readonly minCommitAvailableMb: number;
  readonly minDockerMemoryMb: number;
  readonly minDiskFreeMb: number;
}

export const DEFAULT_RESOURCE_THRESHOLDS: ResourceThresholds = { minFreePhysicalMb: 2048, minCommitAvailableMb: 4096, minDockerMemoryMb: 2560, minDiskFreeMb: 5120 };

export interface ResourceReadings {
  readonly freePhysicalMb: number;
  readonly totalPhysicalMb: number;
  /** Windows: free virtual memory (commit headroom). Linux: MemAvailable + SwapFree. */
  readonly commitAvailableMb?: number;
  readonly dockerReachable: boolean;
  readonly dockerMemoryMb?: number;
  readonly diskFreeMb?: number;
}

export type ResourceStatus = "OK" | "ENVIRONMENT_RESOURCE_BLOCKED";

export interface ResourcePreflight {
  readonly status: ResourceStatus;
  readonly checkedAt: string;
  readonly stage: string;
  readonly readings: ResourceReadings;
  readonly thresholds: ResourceThresholds;
  readonly issues: readonly string[];
}

/** Exit code the CLI uses when validation is refused for lack of resources; distinct from PASS (0) and FAIL (1). */
export const RESOURCE_BLOCKED_EXIT_CODE = 3;

const thresholdEnv: Readonly<Record<keyof ResourceThresholds, string>> = {
  minFreePhysicalMb: "BUNTY_PREFLIGHT_MIN_FREE_MB",
  minCommitAvailableMb: "BUNTY_PREFLIGHT_MIN_COMMIT_MB",
  minDockerMemoryMb: "BUNTY_PREFLIGHT_MIN_DOCKER_MB",
  minDiskFreeMb: "BUNTY_PREFLIGHT_MIN_DISK_MB",
};

/** Megabytes for a Docker memory setting such as `2g` or `512m`. */
export function memoryMb(setting: string): number {
  const match = /^(\d+(?:\.\d+)?)([kmg])?b?$/i.exec(setting.trim());
  if (!match) return Number.NaN;
  const value = Number(match[1]);
  const unit = (match[2] ?? "m").toLowerCase();
  return unit === "g" ? value * 1024 : unit === "k" ? value / 1024 : value;
}

/** Thresholds for a sandbox memory limit; the Docker VM must hold the sandbox plus 512 MB. Overrides below a default are ignored. */
export function resourceThresholds(env: Readonly<Record<string, string | undefined>> = process.env, sandboxMemory = "2g"): ResourceThresholds {
  const sandboxMb = memoryMb(sandboxMemory);
  const base: ResourceThresholds = { ...DEFAULT_RESOURCE_THRESHOLDS, minDockerMemoryMb: Math.max(DEFAULT_RESOURCE_THRESHOLDS.minDockerMemoryMb, Number.isFinite(sandboxMb) ? sandboxMb + 512 : 0) };
  const raised = { ...base };
  for (const key of Object.keys(thresholdEnv) as (keyof ResourceThresholds)[]) {
    const value = Number(env[thresholdEnv[key]]);
    if (Number.isFinite(value) && value > base[key]) raised[key] = value;
  }
  return raised;
}

/** Pure decision: any missing reading or reading below its threshold blocks. */
export function evaluateResources(readings: ResourceReadings, thresholds: ResourceThresholds, stage: string, checkedAt = new Date().toISOString()): ResourcePreflight {
  const issues: string[] = [];
  const below = (label: string, value: number | undefined, minimum: number) => {
    if (value === undefined || !Number.isFinite(value)) issues.push(`${label} could not be measured`);
    else if (value < minimum) issues.push(`${label} ${Math.round(value)} MB is below the ${minimum} MB minimum`);
  };
  below("free physical memory", readings.freePhysicalMb, thresholds.minFreePhysicalMb);
  below("available commit memory", readings.commitAvailableMb, thresholds.minCommitAvailableMb);
  if (!readings.dockerReachable) issues.push("Docker is not reachable");
  else below("Docker memory", readings.dockerMemoryMb, thresholds.minDockerMemoryMb);
  below("free disk", readings.diskFreeMb, thresholds.minDiskFreeMb);
  return { status: issues.length === 0 ? "OK" : "ENVIRONMENT_RESOURCE_BLOCKED", checkedAt, stage, readings, thresholds, issues };
}

function execText(command: string, args: readonly string[], timeoutMs: number): Promise<string | undefined> {
  return new Promise((resolveText) => {
    execFile(command, [...args], { timeout: timeoutMs, windowsHide: true }, (error, stdout) => resolveText(error ? undefined : String(stdout).trim()));
  });
}

async function commitAvailableMb(): Promise<number | undefined> {
  if (process.platform === "win32") {
    const kb = Number(await execText("powershell", ["-NoProfile", "-Command", "(Get-CimInstance Win32_OperatingSystem).FreeVirtualMemory"], 20_000));
    return Number.isFinite(kb) && kb > 0 ? kb / 1024 : undefined;
  }
  try {
    const meminfo = readFileSync("/proc/meminfo", "utf8");
    const field = (name: string) => Number(new RegExp(`^${name}:\\s+(\\d+) kB`, "m").exec(meminfo)?.[1]);
    const total = field("MemAvailable") + field("SwapFree");
    return Number.isFinite(total) ? total / 1024 : undefined;
  } catch {
    return undefined;
  }
}

export async function readResources(diskPath: string): Promise<ResourceReadings> {
  const dockerBytes = Number(await execText("docker", ["info", "--format", "{{.MemTotal}}"], 30_000));
  let diskFreeMb: number | undefined;
  try {
    const stats = statfsSync(diskPath);
    diskFreeMb = (stats.bavail * stats.bsize) / (1024 * 1024);
  } catch {
    diskFreeMb = undefined;
  }
  const commit = await commitAvailableMb();
  const dockerReachable = Number.isFinite(dockerBytes) && dockerBytes > 0;
  return {
    freePhysicalMb: freemem() / (1024 * 1024),
    totalPhysicalMb: totalmem() / (1024 * 1024),
    ...(commit !== undefined ? { commitAvailableMb: commit } : {}),
    dockerReachable,
    ...(dockerReachable ? { dockerMemoryMb: dockerBytes / (1024 * 1024) } : {}),
    ...(diskFreeMb !== undefined ? { diskFreeMb } : {}),
  };
}

export type ResourceProbe = (stage: string) => Promise<ResourcePreflight>;

/** Measures this machine; used before attestation, before a run and before the full regression. */
export function systemResourceProbe(diskPath: string, sandboxMemory = "2g", env: Readonly<Record<string, string | undefined>> = process.env): ResourceProbe {
  return async (stage) => evaluateResources(await readResources(diskPath), resourceThresholds(env, sandboxMemory), stage);
}

export function formatPreflight(result: ResourcePreflight): string {
  const r = result.readings;
  const mb = (value: number | undefined) => (value === undefined ? "unmeasured" : `${Math.round(value)} MB`);
  return [
    `${result.status} (${result.stage})`,
    `free physical ${mb(r.freePhysicalMb)} / min ${result.thresholds.minFreePhysicalMb} MB`,
    `commit available ${mb(r.commitAvailableMb)} / min ${result.thresholds.minCommitAvailableMb} MB`,
    `docker ${r.dockerReachable ? mb(r.dockerMemoryMb) : "unreachable"} / min ${result.thresholds.minDockerMemoryMb} MB`,
    `disk free ${mb(r.diskFreeMb)} / min ${result.thresholds.minDiskFreeMb} MB`,
    ...result.issues.map((issue) => `issue: ${issue}`),
  ].join("\n");
}
