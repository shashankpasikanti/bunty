import { createHash } from "node:crypto";
import { createBuntyId, type BuntyId } from "../../../packages/contracts/src/ids.js";
import { runKeyOf, type EngineeringErrorRecord } from "./types.js";

export interface ObservedFailure {
  readonly name: string;
  readonly file?: string;
}

export function failureSignature(failure: ObservedFailure): string {
  const normalized = `${failure.name.replace(/\(\d+(\.\d+)?m?s\)/g, "").replace(/\s+/g, " ").trim().toLowerCase()}@${(failure.file ?? "").toLowerCase()}`;
  return createHash("sha256").update(normalized).digest("hex").slice(0, 10).toUpperCase();
}

export class ErrorRegistry {
  private readonly records = new Map<string, EngineeringErrorRecord>();

  constructor(
    private readonly runId: BuntyId<"RUN">,
    private readonly prior: readonly EngineeringErrorRecord[] = [],
    private readonly now: () => string = () => new Date().toISOString(),
  ) {}

  observe(failures: readonly ObservedFailure[], taskId: BuntyId<"TASK">, origin: { readonly baseline: boolean; readonly baselineSignatures?: ReadonlySet<string>; readonly status?: EngineeringErrorRecord["status"] }): EngineeringErrorRecord[] {
    const observed: EngineeringErrorRecord[] = [];
    for (const failure of failures) {
      const signature = failureSignature(failure);
      const existing = this.records.get(signature);
      if (existing) {
        observed.push(existing);
        continue;
      }
      const introduced = !origin.baseline && !(origin.baselineSignatures?.has(signature) ?? false);
      const duplicate = this.prior.find((item) => item.signature === signature);
      const record: EngineeringErrorRecord = {
        id: createBuntyId("ERR", `${runKeyOf(this.runId)}${signature}`),
        runId: this.runId,
        taskId,
        signature,
        firstSeen: this.now(),
        symptom: `${failure.name}${failure.file ? ` (${failure.file})` : ""}`.slice(0, 400),
        ...(duplicate ? { duplicateOf: duplicate.id } : {}),
        introducedByCurrentPatch: introduced,
        status: origin.status ?? (origin.baseline ? "EXISTING" : "OPEN"),
      };
      this.records.set(signature, record);
      observed.push(record);
    }
    return observed;
  }

  update(signature: string, patch: Partial<Pick<EngineeringErrorRecord, "status" | "rootCause">>): void {
    const record = this.records.get(signature);
    if (record) this.records.set(signature, { ...record, ...patch });
  }

  resolveAbsent(stillFailing: ReadonlySet<string>, statuses: readonly EngineeringErrorRecord["status"][] = ["OPEN", "EXISTING"]): number {
    let resolved = 0;
    for (const [signature, record] of this.records) {
      if (statuses.includes(record.status) && !stillFailing.has(signature)) {
        this.records.set(signature, { ...record, status: "RESOLVED" });
        resolved += 1;
      }
    }
    return resolved;
  }

  list(): EngineeringErrorRecord[] {
    return [...this.records.values()];
  }
}
