export type BuntyPrefix =
  | "USR"
  | "DEV"
  | "SES"
  | "ORG"
  | "SVC"
  | "PRJ"
  | "GOAL"
  | "TASK"
  | "RUN"
  | "AGT"
  | "SKILL"
  | "TOOL"
  | "CONN"
  | "MODEL"
  | "CTX"
  | "MEM"
  | "SRC"
  | "EVD"
  | "CHUNK"
  | "INDEX"
  | "FND"
  | "DEC"
  | "APP"
  | "EXP"
  | "TECH"
  | "PROC"
  | "CASE"
  | "EVT"
  | "FILE"
  | "DOC"
  | "ACT"
  | "BKP"
  | "MCP"
  | "ERR"
  | "TRACE"
  | "WORK"
  | "PLAN"
  | "PATCH"
  | "TRUN"
  | "REV"
  | "INC"
  | "MSN"
  | "SLC"
  | "ROLE"
  | "PAT";

export type BuntyId<TPrefix extends BuntyPrefix = BuntyPrefix> = `${TPrefix}-${string}`;

const PREFIX_PATTERN = /^[A-Z]+-[A-Z0-9]{10,}$/;

export function createBuntyId<TPrefix extends BuntyPrefix>(
  prefix: TPrefix,
  seed: string,
): BuntyId<TPrefix> {
  const normalized = seed
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "")
    .slice(0, 18)
    .padEnd(10, "0");
  return `${prefix}-${normalized}` as BuntyId<TPrefix>;
}

export function isBuntyId(value: string): value is BuntyId {
  return PREFIX_PATTERN.test(value);
}
