"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import type {
  CommandCenterModel,
  CommandMode,
  MissionControlResult,
  MissionEvent,
  MissionStage,
  RecordDetail,
  UiGraphNode,
  UiTable,
} from "../../../packages/ui/src/index";

const sections = [
  ["command", "Command Center"],
  ["graph", "Runs / Live Graph"],
  ["context", "Context"],
  ["knowledge", "Knowledge / RAG"],
  ["memory", "Memory"],
  ["evidence", "Evidence"],
  ["decisions", "Decision Intelligence"],
  ["tools", "Tools / MCP"],
  ["approvals", "Approvals"],
  ["backups", "Backups / Recovery"],
  ["health", "System Health"],
  ["settings", "Settings"],
] as const;

export function CommandCenter({ model }: Readonly<{ model: CommandCenterModel }>) {
  const [viewMode, setViewMode] = useState<"focus" | "ops">("focus");
  const [selectedNodeId, setSelectedNodeId] = useState(model.graph.nodes[0]?.id ?? "");
  const [eventFilter, setEventFilter] = useState("");
  const [missionResponse, setMissionResponse] = useState<MissionApiResponse | undefined>();
  const [streamedEvents, setStreamedEvents] = useState<readonly MissionEvent[]>([]);
  const handleMissionAccepted = useCallback((response: MissionApiResponse) => {
    setMissionResponse(response);
    setStreamedEvents([]);
  }, []);
  const handleStreamEvent = useCallback((event: MissionEvent) => {
    setStreamedEvents((current) => [...current.filter((item) => item.eventId !== event.eventId), event]);
  }, []);
  const records = useMemo(() => mergeRecords(model.records, missionResponse?.records ?? []), [model.records, missionResponse?.records]);
  const selectedNode = model.graph.nodes.find((node) => node.id === selectedNodeId) ?? model.graph.nodes[0];
  const selectedRecord = selectedNode ? records.find((record) => record.id === selectedNode.id) : undefined;
  const missionEvents = streamedEvents.length > 0 ? streamedEvents : (missionResponse?.events ?? []);
  const filteredEvents = useMemo(
    () =>
      [...missionEvents.map(eventToActivity), ...model.activity].filter((event) => {
        const query = eventFilter.trim().toLowerCase();
        if (query.length === 0) return true;
        return `${event.type} ${event.status} ${event.correlation} ${event.detail}`.toLowerCase().includes(query);
      }),
    [eventFilter, missionEvents, model.activity],
  );

  if (viewMode === "focus") {
    return (
      <FocusMode
        model={model}
        missionResponse={missionResponse}
        streamedEvents={streamedEvents}
        onMissionAccepted={handleMissionAccepted}
        onStreamEvent={handleStreamEvent}
        onOpenOps={() => setViewMode("ops")}
      />
    );
  }

  return (
    <main className="ops-shell">
      <aside className="ops-sidebar" aria-label="Primary">
        <div className="ops-brand">
          <BrandMark />
          <div>
            <strong>BUNTY</strong>
            <small>Mission UX V2</small>
          </div>
        </div>
        <button className="mode-switch" type="button" onClick={() => setViewMode("focus")}>
          Focus Mode
        </button>
        <nav className="ops-nav">
          {sections.map(([id, label]) => (
            <a href={`#${id}`} key={id}>
              {label}
            </a>
          ))}
        </nav>
      </aside>

      <section className="ops-main">
        <header className="ops-top" id="command">
          <div className="ops-title-block">
            <p className="ops-kicker">Operational control surface</p>
            <h1>BUNTY Command Center</h1>
            <div className="ops-runtime-card" aria-label="Current trace summary">
              <span>TRACE</span>
              <strong>{model.active.traceId}</strong>
              <small>{model.generatedAt}</small>
            </div>
            <dl className="identity-strip" aria-label="Active runtime identifiers">
              <Metric label="Environment" value={model.environment} />
              <Metric label="Project" value={model.activeProject} />
              <Metric label="GOAL-ID" value={model.active.goalId} />
              <Metric label="RUN-ID" value={model.active.runId} />
            </dl>
          </div>
          <div className="top-status-grid">
            <StatusTile label="BUNTY" value={model.status.bunty} />
            <StatusTile label="Local health" value={model.status.systemHealth} />
            <StatusTile label="Backup" value={model.status.backup} />
            <StatusTile label="Security controls" value={model.status.security} />
            <StatusTile label="Production" value={model.status.productionReadiness} forceTone="neutral" />
            <StatusTile label="Jev authority" value={model.status.jevAuthority} forceTone="neutral" />
          </div>
          <GlobalIdSearch records={records} />
        </header>

        <MissionPanel
          mission={missionResponse?.mission ?? model.mission}
          understanding={missionResponse?.understanding ?? model.understanding}
          stages={missionResponse?.stages ?? model.missionStages}
        />

        <section className="workbench" id="graph" aria-label="Live intelligence graph">
          <div className="graph-panel">
            <SectionTitle title="Runs / Live Graph" meta={`${model.graph.nodes.length} nodes / ${model.graph.edges.length} references`} />
            <div className="trace-rail" role="list" aria-label="Run graph nodes">
              {model.graph.nodes.map((node, index) => (
                <article
                  className={`trace-node ${node.id === selectedNode?.id ? "selected" : ""}`}
                  key={node.id}
                >
                  <button type="button" onClick={() => setSelectedNodeId(node.id)} aria-pressed={node.id === selectedNode?.id}>
                    <span className="node-index">{String(index + 1).padStart(2, "0")}</span>
                    <span className="node-kind">{node.kind}</span>
                    <strong>{node.label}</strong>
                    <small>{node.status}</small>
                  </button>
                  {recordHrefForId(node.id, records) ? <Link href={recordHrefForId(node.id, records) ?? "#"}>Open</Link> : <span className="not-available">Preview only</span>}
                </article>
              ))}
            </div>
          </div>

          <aside className="inspector" aria-label="Selected node inspector">
            {selectedNode === undefined ? <EmptyState title="No node selected" detail="EMPTY" /> : <NodeInspector node={selectedNode} record={selectedRecord} records={records} />}
          </aside>
        </section>

        <section className="activity-panel" aria-label="Activity stream">
          <div className="activity-header">
            <SectionTitle title="Activity Stream" meta={`${filteredEvents.length} visible`} />
            <label className="filter-box">
              <span>Filter</span>
              <input suppressHydrationWarning value={eventFilter} onChange={(event) => setEventFilter(event.target.value)} placeholder="event, status, ID" />
            </label>
          </div>
          <div className="event-stream">
            {filteredEvents.map((event, index) => (
              <article className="event-row" key={`${event.id}-${index}`}>
                <span className={`status-dot ${toneForStatus(event.status)}`} />
                <strong>{event.type}</strong>
                <span>{event.status}</span>
                <code>{event.correlation}</code>
                <small>{event.detail}</small>
              </article>
            ))}
          </div>
        </section>

        <DashboardTable id="context" title="Context" table={model.pages.context} records={records} />
        <DashboardTable id="knowledge" title="Knowledge / RAG" table={model.pages.knowledge} records={records} />
        <DashboardTable id="memory" title="Memory" table={model.pages.memory} records={records} />
        <DashboardTable id="evidence" title="Evidence" table={model.pages.evidence} records={records} initialLimit={8} />
        <DashboardTable id="decisions" title="Decision Intelligence" table={model.pages.decisions} records={records} />
        <DashboardTable id="tools" title="Tools / MCP" table={model.pages.tools} records={records} />
        <DashboardTable id="approvals" title="Approvals" table={model.pages.approvals} records={records} />
        <DashboardTable id="backups" title="Backups / Recovery" table={model.pages.backups} records={records} />
        <DashboardTable id="health" title="System Health" table={model.pages.health} records={records} />

        <section className="settings-grid" id="settings">
          <SectionTitle title="Settings" meta="Phase boundaries" />
          <div className="boundary-tile"><strong>Technology Radar</strong><span>{model.emptyStates.technologyRadar}</span></div>
          <div className="boundary-tile"><strong>Autonomous R&D</strong><span>{model.emptyStates.autonomousResearch}</span></div>
          <div className="boundary-tile"><strong>Voice</strong><span>{model.emptyStates.voice}</span></div>
          <div className="boundary-tile"><strong>Camera / Ambient</strong><span>{model.emptyStates.cameraAmbient}</span></div>
        </section>
      </section>
    </main>
  );
}

interface MissionApiResponse {
  readonly status: "ACCEPTED";
  readonly contract: MissionControlResult["contract"];
  readonly mission: MissionControlResult["mission"];
  readonly understanding: MissionControlResult["understanding"];
  readonly stages: readonly MissionStage[];
  readonly events: readonly MissionEvent[];
  readonly records: readonly RecordDetail[];
}

function FocusMode({
  model,
  missionResponse,
  streamedEvents,
  onMissionAccepted,
  onStreamEvent,
  onOpenOps,
}: Readonly<{
  model: CommandCenterModel;
  missionResponse: MissionApiResponse | undefined;
  streamedEvents: readonly MissionEvent[];
  onMissionAccepted: (response: MissionApiResponse) => void;
  onStreamEvent: (event: MissionEvent) => void;
  onOpenOps: () => void;
}>) {
  const [command, setCommand] = useState("Inspect this project, identify the failing test, fix it, run the tests and verify the result.");
  const [mode, setMode] = useState<CommandMode>("EXECUTE");
  const [projectId, setProjectId] = useState(model.activeProject);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const goalNode = model.graph.nodes.find((node) => node.kind === "GOAL") ?? model.graph.nodes[0];
  const evidenceNode = model.graph.nodes.find((node) => node.kind === "EVIDENCE");
  const languageNode = model.graph.nodes.find((node) => node.kind === "LANGUAGE");
  const stages = missionResponse?.stages ?? model.missionStages;
  const mission = missionResponse?.mission ?? model.mission;
  const understanding = missionResponse?.understanding ?? model.understanding;
  const healthyCount = [model.status.bunty, model.status.backup, model.status.security, model.status.systemHealth].filter((status) => /HEALTHY/i.test(status)).length;
  const pendingApprovals = stages.filter((stage) => stage.state === "WAITING_FOR_APPROVAL").length;

  useEffect(() => {
    if (!missionResponse) return undefined;
    const source = new EventSource(`/api/missions/${missionResponse.mission.runId}/events`);
    source.onmessage = (event) => {
      onStreamEvent(JSON.parse(event.data) as MissionEvent);
    };
    for (const stage of missionResponse.stages) {
      source.addEventListener(`MISSION_${stage.label.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`, (event) => {
        onStreamEvent(JSON.parse((event as MessageEvent).data) as MissionEvent);
      });
    }
    source.onerror = () => source.close();
    return () => source.close();
  }, [missionResponse, onStreamEvent]);

  async function submitCommand() {
    setSubmitting(true);
    setError("");
    try {
      const response = await fetch("/api/commands", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ command, projectId, requestedMode: mode }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.reason ?? "Command rejected.");
      onMissionAccepted(payload as MissionApiResponse);
    } catch (caught) {
      setError(String(caught instanceof Error ? caught.message : caught));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="focus-shell">
      <aside className="focus-rail" aria-label="Focus navigation">
        <div className="focus-brand">
          <BrandMark />
          <strong>BUNTY</strong>
        </div>
        <nav>
          <a href="#focus-home" aria-current="page">Home</a>
          <a href="#focus-mission">Mission</a>
          <a href="#focus-knowledge">Knowledge</a>
          <button type="button" onClick={onOpenOps}>Ops</button>
        </nav>
      </aside>

      <section className="focus-main" id="focus-home">
        <header className="focus-topbar">
          <div className="focus-health-pill">
            <span className="status-dot green" />
            <strong>BUNTY</strong>
            <small>{model.status.bunty}</small>
          </div>
          <GlobalIdSearch records={missionResponse?.records ?? model.records} compact />
          <button className="focus-ops-button" type="button" onClick={onOpenOps}>
            Open Ops
          </button>
        </header>

        <section className="focus-hero" aria-label="BUNTY focus mode">
          <BuntyPresence />
          <div className="focus-copy">
            <p className="ops-kicker">Focus mode</p>
            <h1>Hi Shashank</h1>
            <p>What should we work on today?</p>
            <div className="focus-composer" role="group" aria-label="BUNTY command composer">
              <label>
                <span>Command</span>
                <textarea value={command} onChange={(event) => setCommand(event.target.value)} aria-label="Command for BUNTY" />
              </label>
              <div className="composer-row">
                <label>
                  <span>Project</span>
                  <select value={projectId} onChange={(event) => setProjectId(event.target.value as typeof model.activeProject)}>
                    {model.projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
                  </select>
                </label>
                <div className="mode-control" aria-label="Command mode">
                  {model.commandModes.map((item) => (
                    <button className={mode === item ? "selected" : ""} type="button" onClick={() => setMode(item)} key={item}>{item}</button>
                  ))}
                </div>
                <button type="button" onClick={submitCommand} disabled={submitting}>{submitting ? "Sending" : "Send command"}</button>
              </div>
              {error ? <p className="composer-error" role="alert">{error}</p> : null}
            </div>
          </div>
        </section>

        <section className="focus-mission" id="focus-mission" aria-label="Current mission">
          <div>
            <p className="ops-kicker">Current mission</p>
            <h2>{missionResponse?.contract.commandText ?? goalNode?.summary ?? "No active goal"}</h2>
            <p>{mission.status} / {mission.traceId}</p>
            <div className="understanding-grid">
              <FocusMetric title="Project" value={understanding.project.name} detail={understanding.project.id} tone="blue" />
              <FocusMetric title="Mode" value={missionResponse?.contract.resolvedMode ?? "EXECUTE"} detail="Viewing and doing are separated" tone="green" />
              <FocusMetric title="Risk" value={understanding.risk} detail={understanding.approvalRequirements.join(" ") || "No human approval pending"} tone={understanding.risk === "HIGH" ? "orange" : "green"} />
            </div>
          </div>
          <div className="focus-stage-rail" aria-label="Runtime stages">
            {stages.map((stage, index) => (
              <div className="focus-stage" key={stage.label}>
                <span className={toneForStatus(stage.state)}>{String(index + 1).padStart(2, "0")}</span>
                <strong>{stage.label}</strong>
                <small>{stage.state}</small>
                <em>{stage.summary}</em>
              </div>
            ))}
          </div>
          <div className="mission-actions">
            <Link href={`/runs/${mission.runId}`}>Open mission</Link>
            <button type="button" disabled>Cancel not available</button>
            <button type="button" disabled>Resume not available</button>
          </div>
        </section>

        <section className="focus-grid" id="focus-knowledge" aria-label="Runtime summary">
          <FocusMetric title="Language" value={languageNode?.status ?? "NOT_MEASURED"} detail="Confidence is split in Ops" tone={toneForStatus(languageNode?.status ?? "NOT_MEASURED")} />
          <FocusMetric title="Evidence" value={`${model.pages.evidence.rows.length} refs`} detail={evidenceNode?.status ?? "NOT_MEASURED"} tone={toneForStatus(evidenceNode?.status ?? "NOT_MEASURED")} />
          <FocusMetric title="System" value={`${healthyCount}/4 healthy`} detail={`Production: ${model.status.productionReadiness}`} tone={toneForStatus(model.status.systemHealth)} />
          <FocusMetric title="Approvals" value={`${pendingApprovals} pending`} detail={pendingApprovals === 0 ? "CLEAR" : "REVIEW"} tone={pendingApprovals === 0 ? "green" : "orange"} />
        </section>
      </section>
    </main>
  );
}

function BuntyPresence() {
  return (
    <div className="bunty-presence" aria-hidden="true">
      <span className="presence-core" />
      <span className="presence-ring ring-one" />
      <span className="presence-ring ring-two" />
      <span className="presence-dot dot-blue" />
      <span className="presence-dot dot-green" />
      <span className="presence-dot dot-orange" />
      <span className="presence-dot dot-cyan" />
    </div>
  );
}

function FocusMetric({ title, value, detail, tone }: Readonly<{ title: string; value: string; detail: string; tone: string }>) {
  return (
    <article className="focus-metric">
      <span>{title}</span>
      <strong className={tone}>{value}</strong>
      <small>{detail}</small>
    </article>
  );
}

function BrandMark() {
  return (
    <svg className="ops-brand-mark" aria-hidden="true" viewBox="0 0 48 48" role="img">
      <rect x="6" y="6" width="36" height="36" rx="10" />
      <path d="M17 14h10.5c4.4 0 7 2.1 7 5.7 0 2.2-1.1 3.8-3.1 4.7 2.8.8 4.4 2.8 4.4 5.8 0 4-2.9 6.4-7.8 6.4H17V14Z" />
      <path d="M23 19.1v4h3.8c1.6 0 2.5-.8 2.5-2s-.9-2-2.5-2H23Zm0 9v4.5h4.5c1.9 0 2.9-.8 2.9-2.2 0-1.5-1-2.3-2.9-2.3H23Z" />
      <circle cx="38" cy="10" r="3" />
      <circle cx="10" cy="38" r="3" />
    </svg>
  );
}

function Metric({ label, value }: Readonly<{ label: string; value: string }>) {
  return (
    <div className="identity-metric">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function StatusTile({ label, value, forceTone }: Readonly<{ label: string; value: string; forceTone?: "neutral" }>) {
  return (
    <div className={`status-tile ${forceTone ?? toneForStatus(value)}`}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function GlobalIdSearch({ records, compact = false }: Readonly<{ records: readonly RecordDetail[]; compact?: boolean }>) {
  const [query, setQuery] = useState("");
  const exact = records.find((record) => record.id === query.trim());
  const href = exact ? recordHrefForId(exact.id, records) : undefined;
  return (
    <label className={`global-id-search ${compact ? "compact" : ""}`}>
      <span>Exact ID lookup</span>
      <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="RUN-, TASK-, TRACE-, EVD-, MEM-" />
      {href ? <Link href={href}>Open record</Link> : query.trim() ? <small>NOT_FOUND</small> : null}
    </label>
  );
}

function SectionTitle({ title, meta }: Readonly<{ title: string; meta: string }>) {
  return (
    <div className="section-title">
      <h2>{title}</h2>
      <span>{meta}</span>
    </div>
  );
}

function MissionPanel({
  mission,
  understanding,
  stages,
}: Readonly<{
  mission: CommandCenterModel["mission"];
  understanding: CommandCenterModel["understanding"];
  stages: readonly MissionStage[];
}>) {
  return (
    <section className="mission-panel" id="mission">
      <div className="section-title">
        <h2>Mission</h2>
        <span>{mission.status}</span>
      </div>
      <div className="mission-summary-grid">
        <Metric label="RUN-ID" value={mission.runId} />
        <Metric label="TRACE-ID" value={mission.traceId} />
        <Metric label="Project" value={understanding.project.name} />
        <Metric label="Risk" value={understanding.risk} />
      </div>
      <div className="compact-stage-rail">
        {stages.map((stage) => (
          <div className="compact-stage" key={stage.label}>
            <strong>{stage.label}</strong>
            <span className={toneForStatus(stage.state)}>{stage.state}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

function NodeInspector({ node, record, records }: Readonly<{ node: UiGraphNode; record: RecordDetail | undefined; records: readonly RecordDetail[] }>) {
  const relatedRun = record?.runId ? recordHrefForId(record.runId, records) : undefined;
  const evidenceId = record?.relatedIds.find((id) => id.startsWith("EVD-"));
  const evidenceHref = evidenceId ? recordHrefForId(evidenceId, records) : undefined;
  return (
    <>
      <div className="inspector-head">
        <span>SELECTED RECORD</span>
        <h2>{node.label}</h2>
        <code>{node.id}</code>
        <strong className={`badge ${toneForStatus(node.status)}`}>{node.status}</strong>
      </div>
      <p>{node.summary}</p>
      <div className="inspector-actions">
        {record ? <Link href={recordHrefForId(record.id, records) ?? "#"}>Open full record</Link> : <span>Full record not available</span>}
        {relatedRun ? <Link href={relatedRun}>View related run</Link> : null}
        {evidenceHref ? <Link href={evidenceHref}>View evidence</Link> : null}
        {record?.traceId && recordHrefForId(record.traceId, records) ? <Link href={recordHrefForId(record.traceId, records) ?? "#"}>Open trace</Link> : null}
      </div>
      <dl className="field-list">
        {node.fields.map((field) => (
          <div key={`${node.id}-${field.label}`}>
            <dt>{field.label}</dt>
            <dd>{field.value}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

function DashboardTable({ id, title, table, records, initialLimit = 5 }: Readonly<{ id: string; title: string; table: UiTable; records: readonly RecordDetail[]; initialLimit?: number }>) {
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(initialLimit);
  const filtered = table.rows.filter((row) => `${row.id} ${row.cells.join(" ")}`.toLowerCase().includes(query.trim().toLowerCase()));
  const visible = filtered.slice(0, limit);

  return (
    <section className="data-panel" id={id}>
      <div className="table-toolbar">
        <SectionTitle title={title} meta={`${filtered.length} rows`} />
        <label className="filter-box">
          <span>Search</span>
          <input suppressHydrationWarning value={query} onChange={(event) => setQuery(event.target.value)} placeholder="ID or field" />
        </label>
      </div>
      {table.rows.length === 0 ? (
        <EmptyState title={title} detail="EMPTY" />
      ) : (
        <>
          <div className="table-frame">
            <table>
              <thead>
                <tr>
                  <th>ID</th>
                  {table.columns.map((column) => <th key={`${id}-${column}`}>{column}</th>)}
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((row, rowIndex) => (
                  <tr key={`${row.id}-${rowIndex}`}>
                    <td>{recordHrefForId(row.id, records) ? <Link href={recordHrefForId(row.id, records) ?? "#"}><code>{row.id}</code></Link> : <code>{row.id}</code>}</td>
                    {row.cells.map((cell, index) => <td key={`${row.id}-${index}`}>{cell}</td>)}
                    <td><span className={`badge ${toneForStatus(row.status ?? "NOT_AVAILABLE")}`}>{row.status ?? "NOT_AVAILABLE"}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {filtered.length > visible.length ? (
            <button className="load-more" type="button" onClick={() => setLimit((value) => value + initialLimit)}>Show more</button>
          ) : null}
        </>
      )}
    </section>
  );
}

function EmptyState({ title, detail }: Readonly<{ title: string; detail: string }>) {
  return (
    <div className="empty-state">
      <strong>{title}</strong>
      <span>{detail}</span>
    </div>
  );
}

function toneForStatus(status: string): string {
  if (/PASS|PASSED|HEALTHY|VERIFIED|ADMITTED|GRANTED|RECORDED|WRITTEN|ACTIVE|ALLOWED/i.test(status)) return "green";
  if (/FAIL|FAILED|CORRUPT|DENIED|ERROR|CRITICAL|REVOKED/i.test(status)) return "red";
  if (/DEGRADED|SHADOW|PENDING|CREATED|NOT_STARTED/i.test(status)) return "orange";
  if (/DISABLED|NONE|EMPTY|NOT_CONFIGURED|NOT_AVAILABLE|UNAVAILABLE/i.test(status)) return "neutral";
  return "blue";
}

function recordHrefForId(id: string, records: readonly RecordDetail[]): string | undefined {
  if (records.length > 0 && !records.some((record) => record.id === id)) return undefined;
  const prefix = id.split("-")[0];
  const route = {
    GOAL: "goals",
    RUN: "runs",
    TASK: "tasks",
    TRACE: "traces",
    CTX: "context",
    MEM: "memory",
    EVD: "evidence",
    SRC: "sources",
    DOC: "documents",
    CHUNK: "chunks",
    TOOL: "tools",
    MCP: "mcp",
    APP: "approvals",
    BKP: "backups",
  }[prefix ?? ""];
  return route ? `/${route}/${encodeURIComponent(id)}` : undefined;
}

function mergeRecords(primary: readonly RecordDetail[], secondary: readonly RecordDetail[]): readonly RecordDetail[] {
  const byId = new Map<string, RecordDetail>();
  for (const record of primary) byId.set(record.id, record);
  for (const record of secondary) byId.set(record.id, record);
  return [...byId.values()];
}

function eventToActivity(event: MissionEvent) {
  return {
    id: event.eventId,
    type: event.type,
    status: event.state,
    correlation: `${event.runId} / ${event.taskId ?? event.traceId}`,
    detail: event.detail,
  };
}
