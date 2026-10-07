import { routeKindForId, type RecordDetail, type RecordRouteKind } from "./mission-control.js";

export const NOT_AVAILABLE = "NOT_AVAILABLE";

export type RecordScope = "CURRENT MISSION" | "CURRENT SYSTEM" | "HISTORICAL";

export interface RecordFact {
  readonly label: string;
  readonly value: string;
}

export interface RecordPresentation {
  readonly kindLabel: string;
  readonly title: string;
  readonly summary: string;
  readonly meaning?: string;
  readonly scope: RecordScope;
  readonly scopeExplanation: string;
  readonly facts: readonly RecordFact[];
  readonly relatedSummary: string;
  readonly technical: readonly RecordFact[];
}

export interface RecordPresentationContext {
  readonly currentRunId?: string | undefined;
  readonly projectName?: ((projectId: string) => string | undefined) | undefined;
  readonly lookup?: ((id: string) => RecordDetail | undefined) | undefined;
}

const systemKinds: ReadonlySet<RecordRouteKind> = new Set(["sources", "documents", "chunks", "memory", "tools", "mcp", "backups"]);

const evidenceTitles: Readonly<Record<string, readonly [title: string, meaning: string]>> = {
  TASK_GRAPH: ["Task plan evidence", "Shows the steps BUNTY planned for this mission and the order they depend on."],
  SANDBOX: ["Sandbox evidence", "Shows what happened inside the isolated sandbox for this mission."],
  CODE_CHANGE: ["Code change evidence", "Shows the exact source change BUNTY made and where."],
  BUILD_TEST: ["Test run evidence", "Shows a real test command BUNTY ran and its recorded result."],
  PLAYWRIGHT: ["Browser test evidence", "Shows the result of an automated browser check."],
  CONSOLE_NETWORK: ["Console and network evidence", "Shows browser console and network output captured during a check."],
  SECURITY: ["Security check evidence", "Shows the result of a security policy check."],
  VERIFIER: ["Verification evidence", "Shows the independent verifier's verdict and each check it ran."],
  ROLLBACK: ["Rollback evidence", "Shows that a change was reverted and how."],
  INSPECTION: ["Repository inspection evidence", "Shows what BUNTY inspected in the project before changing anything."],
  REPRODUCTION: ["Problem reproduction evidence", "Shows whether the reported problem could be reproduced before any change."],
  ROOT_CAUSE: ["Root cause evidence", "Shows BUNTY's analysis of why the problem happens."],
  BUDGET: ["Change budget evidence", "Shows how much change BUNTY made against the allowed budget."],
  BASELINE: ["Baseline test evidence", "Shows the test results before any change, used as the comparison point."],
  ACCEPTANCE: ["Acceptance criteria evidence", "Shows the acceptance criteria and whether each one was met."],
  ERROR_RECORD: ["Error record", "Shows an engineering failure BUNTY tracked during the mission."],
  MISSION_HISTORY: ["Mission history check", "Shows how this mission relates to earlier missions."],
};

export function presentRecord(record: RecordDetail, context: RecordPresentationContext = {}): RecordPresentation {
  const field = (label: string): string | undefined => record.fields.find((item) => item.label === label)?.value;
  const titleOf = (id: string | undefined): string | undefined => (id ? context.lookup?.(id)?.summary : undefined);
  const scope = scopeFor(record, context.currentRunId);
  const shape = describe(record, field, titleOf);
  const projectName = record.projectId ? (context.projectName?.(record.projectId) ?? record.projectId) : NOT_AVAILABLE;
  return {
    kindLabel: shape.kindLabel,
    title: shape.title,
    summary: shape.summary,
    ...(shape.meaning ? { meaning: shape.meaning } : {}),
    scope,
    scopeExplanation: scopeExplanation(scope),
    facts: [{ label: "Project", value: projectName }, ...shape.facts, { label: record.routeKind === "sources" ? "Trust level" : "Status", value: humanize(record.status) }],
    relatedSummary: relatedSummary(record),
    technical: [
      { label: "ID", value: record.id },
      { label: "Record type", value: record.type },
      { label: "Raw status", value: record.status },
      { label: "Project ID", value: record.projectId ?? NOT_AVAILABLE },
      { label: "Run ID", value: record.runId ?? NOT_AVAILABLE },
      { label: "Trace ID", value: record.traceId ?? NOT_AVAILABLE },
      ...record.fields,
    ],
  };
}

interface Shape {
  readonly kindLabel: string;
  readonly title: string;
  readonly summary: string;
  readonly meaning?: string;
  readonly facts: readonly RecordFact[];
}

function describe(record: RecordDetail, field: (label: string) => string | undefined, titleOf: (id: string | undefined) => string | undefined): Shape {
  switch (record.routeKind) {
    case "evidence": {
      const type = field("Type");
      const known = type ? evidenceTitles[type] : undefined;
      const storedTitle = field("Title");
      return {
        kindLabel: "Evidence",
        title: known?.[0] ?? storedTitle ?? "Evidence record",
        summary: [storedTitle, record.summary].filter(Boolean).join(": ") || NOT_AVAILABLE,
        meaning: known?.[1] ?? NOT_AVAILABLE,
        facts: optionalFacts([
          ["Test command", field("Command")],
          ["Tests", field("Tests")],
          ["Verdict", field("Verdict")],
        ]),
      };
    }
    case "findings":
      return {
        kindLabel: "Finding",
        title: "Root cause finding",
        summary: record.summary || NOT_AVAILABLE,
        meaning: "BUNTY's explanation of why the problem happens, with the files involved and its confidence.",
        facts: optionalFacts([
          ["Affected files", field("Affected files")],
          ["Confidence", field("Confidence")],
        ]),
      };
    case "sources": {
      const reference = field("Reference");
      const kind = field("Kind");
      return {
        kindLabel: "Knowledge source",
        title: record.summary || reference || "Knowledge source",
        summary: kind && reference ? `A ${humanize(kind)} that BUNTY reads knowledge from, located at ${reference}.` : NOT_AVAILABLE,
        meaning: "This is where BUNTY's knowledge comes from. Documents ingested from it can be retrieved and cited.",
        facts: optionalFacts([
          ["File", reference],
          ["Sensitivity", field("Sensitivity") ? humanize(field("Sensitivity") ?? "") : undefined],
        ]),
      };
    }
    case "documents": {
      const sourceId = record.parentIds.find((id) => routeKindForId(id) === "sources");
      const chunkCount = record.childIds.filter((id) => routeKindForId(id) === "chunks").length;
      const sourceTitle = titleOf(sourceId);
      return {
        kindLabel: "Knowledge document",
        title: record.summary || "Knowledge document",
        summary: `A document in BUNTY's knowledge base${sourceTitle ? ` from the source "${sourceTitle}"` : ""}, split into ${chunkCount} retrievable chunk${chunkCount === 1 ? "" : "s"}.`,
        meaning: "BUNTY retrieves this document's chunks as cited context when answering or planning.",
        facts: optionalFacts([
          ["Source", sourceTitle ?? sourceId ?? NOT_AVAILABLE],
          ["Chunks", String(chunkCount)],
          ["Version", field("Version")],
        ]),
      };
    }
    case "chunks": {
      const documentId = record.parentIds.find((id) => routeKindForId(id) === "documents");
      const documentTitle = titleOf(documentId);
      const kind = field("Kind");
      const tokens = field("Tokens");
      return {
        kindLabel: "Knowledge chunk",
        title: documentTitle ? `Passage from "${documentTitle}"` : "Knowledge passage",
        summary: record.summary ? `"${record.summary}"` : NOT_AVAILABLE,
        meaning: "This is the exact text BUNTY can quote and cite when it uses this document.",
        facts: optionalFacts([
          ["Document", documentTitle ?? documentId ?? NOT_AVAILABLE],
          ["Location", field("Location")],
          ["Passage type", kind ? humanize(kind) : undefined],
          ["Length", tokens ? `${tokens} tokens` : undefined],
        ]),
      };
    }
    case "memory": {
      const memoryType = field("Type");
      const sourceId = field("Source");
      return {
        kindLabel: "Memory",
        title: memoryType ? capitalize(humanize(memoryType)) : "Memory",
        summary: record.summary || NOT_AVAILABLE,
        meaning: "Something BUNTY remembers and can reuse in later work. It is linked to the evidence that supports it.",
        facts: optionalFacts([
          ["Learned from", titleOf(sourceId) ?? sourceId ?? NOT_AVAILABLE],
          ["Confidence", field("Confidence")],
          ["Supporting evidence", String(record.relatedIds.filter((id) => routeKindForId(id) === "evidence").length)],
        ]),
      };
    }
    case "context": {
      const items = field("Items")?.split(", ").filter(Boolean) ?? [];
      return {
        kindLabel: "Mission context",
        title: "Mission context package",
        summary: `The context BUNTY assembled for this goal: ${items.length} item${items.length === 1 ? "" : "s"}${field("Token budget") ? ` within a ${field("Token budget")}-token budget` : ""}.`,
        meaning: "This is the information BUNTY was allowed to use while working on the mission.",
        facts: [],
      };
    }
    case "files":
      return {
        kindLabel: "Changed file",
        title: field("Path") ? `Changed file: ${field("Path")}` : "Changed file",
        summary: field("Reason") ?? NOT_AVAILABLE,
        meaning: "A source file BUNTY changed in an isolated worktree during this mission.",
        facts: optionalFacts([["Lines", field("Lines")]]),
      };
    default:
      return {
        kindLabel: capitalize(humanize(record.type)),
        title: capitalize(humanize(record.type)),
        summary: record.summary || NOT_AVAILABLE,
        facts: [],
      };
  }
}

function scopeFor(record: RecordDetail, currentRunId: string | undefined): RecordScope {
  if (systemKinds.has(record.routeKind)) return "CURRENT SYSTEM";
  if (record.routeKind === "approvals" && record.fields.some((item) => item.label === "Approval group" && item.value !== "CURRENT MISSION")) return "HISTORICAL";
  return currentRunId && record.runId === currentRunId ? "CURRENT MISSION" : "HISTORICAL";
}

function scopeExplanation(scope: RecordScope): string {
  if (scope === "CURRENT MISSION") return "Created by the mission you are looking at now.";
  if (scope === "CURRENT SYSTEM") return "Part of BUNTY's shared knowledge and system state, not created by one mission.";
  return "From an earlier mission or another context.";
}

function relatedSummary(record: RecordDetail): string {
  const ids = [...new Set([...record.parentIds, ...record.childIds, ...record.relatedIds])].filter((id) => id !== record.id);
  const counts = new Map<string, number>();
  for (const id of ids) {
    const kind = routeKindForId(id);
    if (kind) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  if (counts.size === 0) return "No linked records.";
  return [...counts].map(([kind, count]) => `${count} ${count === 1 ? singular(kind) : kind}`).join(", ");
}

function optionalFacts(entries: readonly (readonly [string, string | undefined])[]): RecordFact[] {
  return entries.filter((entry): entry is readonly [string, string] => Boolean(entry[1])).map(([label, value]) => ({ label, value }));
}

function singular(kind: string): string {
  if (kind === "memory" || kind === "evidence" || kind === "context" || kind === "mcp") return kind;
  return kind.endsWith("s") ? kind.slice(0, -1) : kind;
}

function humanize(value: string): string {
  return value.replace(/_+/g, " ").trim().toLowerCase();
}

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}
