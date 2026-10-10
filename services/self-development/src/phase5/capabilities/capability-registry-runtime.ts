import { readFileSync } from "node:fs";
import { join } from "node:path";

/** Canonical capability registry. The runtime only reads it; it has no write path. */
export const CAPABILITY_REGISTRY_PATH = "docs/roadmap/BUNTY_CAPABILITY_REGISTRY.json";

const CAPABILITY_ID = /^CAP-[A-Z0-9]+(?:-[A-Z0-9]+)*$/;

type RawRecord = Record<string, unknown>;

export interface CapabilityRegistryOptions {
  /** When given, STATUS must be one of these values. */
  readonly statuses?: readonly string[];
  /** When given, VERIFICATION_LEVEL must be one of these values. */
  readonly verificationLevels?: readonly string[];
}

/** Only what the registry records: parent and evidence are null when the registry does not record them. */
export interface CapabilityView {
  readonly id: string;
  readonly parent: string | null;
  readonly status: string;
  readonly verificationLevel: string;
  readonly evidence: readonly string[] | null;
  readonly record: Readonly<RawRecord>;
}

const isObject = (value: unknown): value is RawRecord => typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** Returns every problem found; an empty list means the registry data is valid. */
export function validateCapabilityRegistry(capabilities: unknown, options: CapabilityRegistryOptions = {}): string[] {
  if (!Array.isArray(capabilities)) return ["Capability registry has no capabilities list."];
  const issues: string[] = [];
  const ids = new Set<string>();
  for (const item of capabilities as unknown[]) if (isObject(item) && isText(item.CAPABILITY_ID)) ids.add(item.CAPABILITY_ID);
  const seen = new Set<string>();
  (capabilities as unknown[]).forEach((item, index) => {
    if (!isObject(item)) {
      issues.push(`Capability #${index} is not an object.`);
      return;
    }
    const id = item.CAPABILITY_ID;
    const label = typeof id === "string" ? id : `#${index}`;
    if (typeof id !== "string" || !CAPABILITY_ID.test(id)) issues.push(`Capability ${label} has an invalid CAPABILITY_ID.`);
    else if (seen.has(id)) issues.push(`Capability ${label} is duplicated.`);
    else seen.add(id);
    if (!isText(item.STATUS) || (options.statuses && !options.statuses.includes(item.STATUS))) issues.push(`Capability ${label} has an invalid STATUS.`);
    if (!isText(item.VERIFICATION_LEVEL) || (options.verificationLevels && !options.verificationLevels.includes(item.VERIFICATION_LEVEL))) issues.push(`Capability ${label} has an invalid VERIFICATION_LEVEL.`);
    if (item.PARENT_ID !== undefined && (!isText(item.PARENT_ID) || item.PARENT_ID === id || !ids.has(item.PARENT_ID))) issues.push(`Capability ${label} has a PARENT_ID that does not reference another registered capability.`);
    if (item.EVIDENCE !== undefined && (!Array.isArray(item.EVIDENCE) || !item.EVIDENCE.every(isText))) issues.push(`Capability ${label} has invalid EVIDENCE; it must be a list of non-empty strings.`);
  });
  return issues;
}

export class CapabilityRegistryRuntime {
  private readonly records = new Map<string, RawRecord>();

  private constructor(readonly valid: boolean, readonly issues: readonly string[], capabilities: readonly RawRecord[]) {
    if (valid) for (const item of capabilities) this.records.set(item.CAPABILITY_ID as string, clone(item));
  }

  /** Reads the canonical registry file and validates it. Never writes to it. */
  static load(root: string, options: CapabilityRegistryOptions = {}): CapabilityRegistryRuntime {
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(join(root, CAPABILITY_REGISTRY_PATH), "utf8"));
    } catch {
      return new CapabilityRegistryRuntime(false, [`Capability registry ${CAPABILITY_REGISTRY_PATH} cannot be read as JSON.`], []);
    }
    const capabilities = isObject(parsed) ? parsed.capabilities : undefined;
    const issues = validateCapabilityRegistry(capabilities, options);
    return new CapabilityRegistryRuntime(issues.length === 0, issues, issues.length === 0 ? (capabilities as RawRecord[]) : []);
  }

  /** Every capability record as recorded; empty when the registry is not valid. */
  list(): CapabilityView[] {
    return [...this.records.keys()].map((id) => this.get(id)!);
  }

  get(id: string): CapabilityView | undefined {
    const record = this.records.get(id);
    if (!record) return undefined;
    return {
      id,
      parent: typeof record.PARENT_ID === "string" ? record.PARENT_ID : null,
      status: record.STATUS as string,
      verificationLevel: record.VERIFICATION_LEVEL as string,
      evidence: Array.isArray(record.EVIDENCE) ? [...(record.EVIDENCE as string[])] : null,
      record: clone(record),
    };
  }
}
