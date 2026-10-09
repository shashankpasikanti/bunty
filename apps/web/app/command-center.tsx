"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import type {
  CommandCenterModel,
  CommandMode,
  MissionEvent,
  RecordDetail,
  UiGraphNode,
  UiTable,
} from "../../../packages/ui/src/index";
import {
  ApprovalActionCard,
  FinalResultPanel,
  isMissionFinished,
  MissionIndicator,
  MissionLiveUpdates,
  MissionSummary,
  MissionTimeline,
  type MissionApiResponse,
} from "./mission-view";
import type { SelfDevStatus } from "./api/self-dev-status";
import { SelfDevPanel } from "./self-dev-view";
import { statusText, toneForStatus } from "./ui-format";

const sections = [
  ["command", "Command Center", "/ops"],
  ["graph", "Runs / Live Graph", "/ops/runs"],
  ["context", "Context", "/ops/context"],
  ["knowledge", "Knowledge / RAG", "/ops/rag"],
  ["memory", "Memory", "/ops/memory"],
  ["evidence", "Evidence", "/ops/evidence"],
  ["self-dev", "Self-Development", "/ops/self-dev"],
  ["decisions", "Decision Intelligence", "/ops/decisions"],
  ["tools", "Tools / MCP", "/ops/tools"],
  ["approvals", "Approvals", "/ops/approvals"],
  ["backups", "Backups / Recovery", "/ops/backups"],
  ["health", "System Health", "/ops/health"],
  ["settings", "Settings", "/ops/settings"],
] as const;

const defaultCommand =
  "Inspect the selected authorized project. Find one real failing test or reproducible code defect, fix it, run the tests and verify the result. Do not deploy. Do not send external messages. No other project access. No security-policy changes.";

export function CommandCenter({ model, initialView = "focus", initialOpsSection, selfDev }: Readonly<{ model: CommandCenterModel; initialView?: "focus" | "ops"; initialOpsSection?: string; selfDev?: SelfDevStatus }>) {
  const [missionResponse, setMissionResponse] = useState<MissionApiResponse | undefined>();

  useEffect(() => {
    setMissionResponse(undefined);
  }, [model.generatedAt]);

  const handleMissionUpdated = useCallback((response: MissionApiResponse) => {
    setMissionResponse(response);
  }, []);

  const live = missionResponse ?? (model.missionSource === "CURRENT_MISSION" ? modelMission(model) : undefined);
  const records = useMemo(() => mergeRecords(model.records, missionResponse?.records ?? []), [model.records, missionResponse?.records]);

  if (initialView === "focus") {
    return <FocusMode model={model} live={live} records={records} onMissionUpdated={handleMissionUpdated} />;
  }
  return <OpsView model={model} live={live} records={records} section={initialOpsSection ?? "command"} onMissionUpdated={handleMissionUpdated} {...(selfDev ? { selfDev } : {})} />;
}

function OpsView({
  model,
  live,
  records,
  section,
  onMissionUpdated,
  selfDev,
}: Readonly<{
  model: CommandCenterModel;
  live: MissionApiResponse | undefined;
  records: readonly RecordDetail[];
  section: string;
  onMissionUpdated: (response: MissionApiResponse) => void;
  selfDev?: SelfDevStatus;
}>) {
  const [selectedNodeId, setSelectedNodeId] = useState(model.graph.nodes[0]?.id ?? "");
  const [eventFilter, setEventFilter] = useState("");
  const selectedNode = model.graph.nodes.find((node) => node.id === selectedNodeId) ?? model.graph.nodes[0];
  const selectedRecord = selectedNode ? records.find((record) => record.id === selectedNode.id) : undefined;
  const missionEvents = live?.events ?? [];
  const filteredEvents = useMemo(
    () =>
      [...missionEvents.map(eventToActivity), ...model.activity].filter((event) => {
        const query = eventFilter.trim().toLowerCase();
        if (query.length === 0) return true;
        return `${event.type} ${event.status} ${event.correlation} ${event.detail}`.toLowerCase().includes(query);
      }),
    [eventFilter, missionEvents, model.activity],
  );
  const show = (id: string) => (section === "command" ? id === "command" || id === "graph" : section === id);
  const pendingApproval = live?.currentApproval?.state === "REQUESTED" ? live.currentApproval : undefined;

  return (
    <main className="ops-shell">
      <aside className="ops-sidebar" aria-label="Ops navigation">
        <div className="ops-brand">
          <BrandMark />
          <div>
            <strong>BUNTY</strong>
            <small>Ops</small>
          </div>
        </div>
        <Link className="mode-switch" href="/">Back to Focus</Link>
        <nav className="ops-nav">
          {sections.map(([id, label, href]) => (
            <Link href={href} key={id} aria-current={section === id ? "page" : undefined}>
              {label}
              {id === "approvals" && pendingApproval ? <span className="nav-badge" aria-label="1 pending approval">1</span> : null}
            </Link>
          ))}
        </nav>
      </aside>

      <section className="ops-main">
        <header className="ops-top" id="command">
          <div className="ops-title-block">
            <p className="ops-kicker">Operational control surface</p>
            <h1>{sections.find(([id]) => id === section)?.[1] ?? "BUNTY Command Center"}</h1>
          </div>
          <div className="top-status-grid">
            <StatusTile label="BUNTY" value={model.status.bunty} />
            <StatusTile label="Local health" value={model.status.systemHealth} />
            <StatusTile label="Backup" value={model.status.backup} />
            <StatusTile label="Security" value={model.status.security} />
            <StatusTile label="Production" value={model.status.productionReadiness} forceTone="neutral" />
            <StatusTile label="Jev authority" value={model.status.jevAuthority} forceTone="neutral" />
          </div>
          <GlobalIdSearch records={records} />
        </header>

        {section === "command" || section === "graph" || section === "approvals" ? (
          <OpsMissionPanel model={model} live={live} showApprovalCallout={section !== "approvals"} />
        ) : live ? (
          <MissionIndicator mission={live.mission} reviewHref="/ops/approvals" {...(live.currentApproval ? { approval: live.currentApproval } : {})} />
        ) : null}

        {live?.currentApproval && section === "approvals" ? (
          <ApprovalActionCard approval={live.currentApproval} projectName={live.understanding.project.name} onUpdated={onMissionUpdated} />
        ) : null}

        {show("graph") ? (
          <section className="workbench" id="graph" aria-label="Live intelligence graph">
            <div className="graph-panel">
              <SectionTitle title="Runs / Live Graph" meta={`${model.graph.nodes.length} nodes · ${scopeLabel(model)}`} />
              <div className="trace-rail" role="list" aria-label="Run graph nodes">
                {model.graph.nodes.map((node, index) => {
                  const href = recordHrefForId(node.id, records);
                  return (
                    <article className={`trace-node ${node.id === selectedNode?.id ? "selected" : ""}`} key={node.id} role="listitem">
                      <button type="button" onClick={() => setSelectedNodeId(node.id)} aria-pressed={node.id === selectedNode?.id}>
                        <span className="node-index">{String(index + 1).padStart(2, "0")}</span>
                        <span className="node-kind">{node.kind}</span>
                        <strong title={node.label}>{node.label}</strong>
                        <small className="node-status" title={node.status}>{statusText(node.status)}</small>
                      </button>
                      {href ? <Link href={href}>Open record</Link> : <span className="not-available">Preview</span>}
                    </article>
                  );
                })}
              </div>
            </div>
            <aside className="inspector" aria-label="Selected node inspector">
              {selectedNode === undefined ? <EmptyState title="No node selected" detail="EMPTY" /> : <NodeInspector node={selectedNode} record={selectedRecord} records={records} />}
            </aside>
          </section>
        ) : null}

        {show("command") ? (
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
                  <span className={`status-dot ${toneForStatus(event.status)}`} aria-hidden="true" />
                  <strong>{event.type}</strong>
                  <span>{event.status}</span>
                  <code>{event.correlation}</code>
                  <small>{event.detail}</small>
                </article>
              ))}
            </div>
          </section>
        ) : null}

        {show("context") ? <DashboardTable id="context" title="Context" table={model.pages.context} records={records} /> : null}
        {show("knowledge") ? <DashboardTable id="knowledge" title="Knowledge / RAG" table={model.pages.knowledge} records={records} /> : null}
        {show("memory") ? <DashboardTable id="memory" title="Memory" table={model.pages.memory} records={records} /> : null}
        {show("evidence") ? <DashboardTable id="evidence" title="Evidence" table={model.pages.evidence} records={records} initialLimit={8} /> : null}
        {show("self-dev") && selfDev ? <SelfDevPanel status={selfDev} /> : null}
        {show("decisions") ? <DashboardTable id="decisions" title="Decision Intelligence" table={model.pages.decisions} records={records} /> : null}
        {show("tools") ? <DashboardTable id="tools" title="Tools / MCP" table={model.pages.tools} records={records} /> : null}
        {show("approvals") ? <DashboardTable id="approvals" title="Approval records" table={model.pages.approvals} records={records} /> : null}
        {show("backups") ? <DashboardTable id="backups" title="Backups / Recovery" table={model.pages.backups} records={records} /> : null}
        {show("health") ? <DashboardTable id="health" title="System Health" table={model.pages.health} records={records} /> : null}

        {show("settings") ? (
          <section className="settings-grid" id="settings">
            <SectionTitle title="Settings" meta="Phase boundaries · read-only" />
            <div className="boundary-tile"><strong>Technology Radar</strong><span>{model.emptyStates.technologyRadar}</span></div>
            <div className="boundary-tile"><strong>Autonomous R&D</strong><span>{model.emptyStates.autonomousResearch}</span></div>
            <div className="boundary-tile"><strong>Voice</strong><span>{model.emptyStates.voice}</span></div>
            <div className="boundary-tile"><strong>Camera / Ambient</strong><span>{model.emptyStates.cameraAmbient}</span></div>
          </section>
        ) : null}
      </section>
    </main>
  );
}

function FocusMode({
  model,
  live,
  records,
  onMissionUpdated,
}: Readonly<{
  model: CommandCenterModel;
  live: MissionApiResponse | undefined;
  records: readonly RecordDetail[];
  onMissionUpdated: (response: MissionApiResponse) => void;
}>) {
  const [command, setCommand] = useState(defaultCommand);
  const [mode, setMode] = useState<CommandMode>("EXECUTE");
  const [projectId, setProjectId] = useState(model.activeProject);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const runId = live?.mission.runId;

  async function submitCommand() {
    setSubmitting(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/commands", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ command, projectId, requestedMode: mode }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.reason ?? "Command rejected.");
      const accepted = payload as MissionApiResponse;
      onMissionUpdated(accepted);
      setNotice(`New mission ${accepted.mission.runId} created for ${accepted.understanding.project.name}. Nothing runs until you review it below and click Approve & Continue.`);
      document.getElementById("focus-mission")?.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (caught) {
      setError(String(caught instanceof Error ? caught.message : caught));
    } finally {
      setSubmitting(false);
    }
  }

  const missionHref = runId ? `/runs/${encodeURIComponent(runId)}` : "#focus-mission";
  const finished = live && isMissionFinished(live.mission.status);

  return (
    <main className="focus-shell">
      <aside className="focus-rail" aria-label="Primary navigation">
        <div className="focus-brand">
          <BrandMark />
          <strong>BUNTY</strong>
        </div>
        <nav>
          <Link href="/" aria-current="page">Home</Link>
          <Link href={missionHref}>Mission</Link>
          <Link href="/ops/rag">Knowledge</Link>
          <Link href="/ops">Ops</Link>
        </nav>
      </aside>

      <section className="focus-main" id="focus-home">
        <header className="focus-topbar">
          <div className="focus-health-pill">
            <span className={`status-dot ${toneForStatus(model.status.bunty)}`} aria-hidden="true" />
            <strong>BUNTY</strong>
            <small>{model.status.bunty}</small>
          </div>
          {live ? <MissionIndicator mission={live.mission} {...(live.currentApproval ? { approval: live.currentApproval } : {})} /> : <span className="mission-indicator idle">No active mission</span>}
          <Link className="focus-ops-button" href="/ops">Open Ops</Link>
        </header>

        <section className="focus-hero" aria-label="BUNTY command">
          <BuntyPresence />
          <div className="focus-copy">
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
                <div className="mode-control" role="radiogroup" aria-label="Command mode">
                  {model.commandModes.map((item) => (
                    <button className={mode === item ? "selected" : ""} type="button" role="radio" aria-checked={mode === item} onClick={() => setMode(item)} key={item}>{modeLabel(item)}</button>
                  ))}
                </div>
                <button className="send-button" type="button" onClick={submitCommand} disabled={submitting || command.trim().length < 8}>{submitting ? "Sending…" : "Send command"}</button>
              </div>
              {error ? <p className="composer-error" role="alert">{error}</p> : null}
              {notice && live?.mission.status === "WAITING_FOR_APPROVAL" ? <p className="composer-notice" role="status" aria-live="polite">{notice}</p> : null}
            </div>
          </div>
        </section>

        <section className="focus-mission" id="focus-mission" aria-label="Current mission">
          {live ? (
            <>
              <MissionSummary mission={live.mission} understanding={live.understanding} contract={live.contract} {...(live.currentApproval ? { approval: live.currentApproval } : {})} />
              {live.currentApproval ? (
                <ApprovalActionCard approval={live.currentApproval} projectName={live.understanding.project.name} onUpdated={onMissionUpdated} />
              ) : null}
              <MissionLiveUpdates runId={live.mission.runId} status={live.mission.status} />
              <MissionTimeline stages={live.stages} />
              <div className="mission-actions">
                <Link href={missionHref}>Open Mission</Link>
                <Link href="/ops">Open Ops</Link>
              </div>
              {finished ? <FinalResultPanel records={records} mission={live.mission} {...(live.execution ? { execution: live.execution } : {})} /> : null}
            </>
          ) : (
            <EmptyState title="No active mission" detail="Send a command to start one. Earlier validation runs are in Ops as historical evidence." />
          )}
        </section>
      </section>
    </main>
  );
}

function OpsMissionPanel({ model, live, showApprovalCallout }: Readonly<{ model: CommandCenterModel; live: MissionApiResponse | undefined; showApprovalCallout: boolean }>) {
  const mission = live?.mission ?? model.mission;
  const pending = live?.currentApproval?.state === "REQUESTED" ? live.currentApproval : undefined;
  const understanding = live?.understanding ?? model.understanding;
  const stages = live?.stages ?? model.missionStages;
  return (
    <section className="mission-panel" id="mission" aria-label="Mission summary">
      <div className="section-title">
        <h2>{live ? "Current mission" : "No active mission"}</h2>
        <span className={`scope-badge ${live ? "current" : "historical"}`}>{live ? "CURRENT MISSION" : "HISTORICAL EVIDENCE"}</span>
      </div>
      <p className="mission-panel-title">
        <strong>{live ? understanding.title : "Phase 2E validation run (historical)"}</strong>
        <span className={toneForStatus(mission.status)}>{statusText(mission.status)}</span>
      </p>
      {pending && showApprovalCallout ? (
        <div className="approval-callout" role="status">
          <strong>Approval pending</strong>
          <span>{pending.actionClass} on {live?.understanding.project.name}. No code has been changed yet.</span>
          <Link href="/ops/approvals">Review approval</Link>
        </div>
      ) : null}
      <div className="mission-summary-grid">
        <Metric label="Project" value={understanding.project.name} />
        <Metric label="Risk" value={`${understanding.risk} · ${understanding.riskCategory}`} />
        <Metric label="RUN-ID" value={mission.runId} mono />
        <Metric label="TRACE-ID" value={mission.traceId} mono />
      </div>
      <div className="compact-stage-rail" aria-label="Stages">
        {stages.map((stage) => (
          <div className="compact-stage" key={stage.label}>
            <strong>{stage.label}</strong>
            <span className={toneForStatus(stage.state)}>{statusText(stage.state)}</span>
          </div>
        ))}
      </div>
      <div className="mission-actions">
        {live ? <Link href={`/runs/${encodeURIComponent(mission.runId)}`}>Open Mission</Link> : null}
        <Link href={`/traces/${encodeURIComponent(mission.traceId)}`}>Open trace</Link>
      </div>
    </section>
  );
}

function modelMission(model: CommandCenterModel): MissionApiResponse {
  return {
    status: "ACCEPTED",
    contract: model.contract,
    mission: model.mission,
    understanding: model.understanding,
    ...(model.currentApproval ? { currentApproval: model.currentApproval } : {}),
    stages: model.missionStages,
    events: model.missionEvents,
    records: model.records,
    ...(model.execution ? { execution: model.execution } : {}),
  };
}

function scopeLabel(model: CommandCenterModel): string {
  return model.missionSource === "CURRENT_MISSION" ? "current mission" : "historical evidence";
}

function modeLabel(mode: CommandMode): string {
  return mode.charAt(0) + mode.slice(1).toLowerCase();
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

function Metric({ label, value, mono = false }: Readonly<{ label: string; value: string; mono?: boolean }>) {
  return (
    <div className="identity-metric">
      <dt>{label}</dt>
      <dd>{mono ? <code>{value}</code> : value}</dd>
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

function GlobalIdSearch({ records }: Readonly<{ records: readonly RecordDetail[] }>) {
  const [query, setQuery] = useState("");
  const exact = records.find((record) => record.id === query.trim());
  const href = exact ? recordHrefForId(exact.id, records) : undefined;
  return (
    <label className="global-id-search">
      <span>Exact ID lookup</span>
      <input suppressHydrationWarning value={query} onChange={(event) => setQuery(event.target.value)} placeholder="RUN-, TASK-, TRACE-, EVD-, APP-" />
      {href ? <Link href={href}>Open record</Link> : query.trim() ? <small role="status">No record with this exact ID</small> : null}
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

function NodeInspector({ node, record, records }: Readonly<{ node: UiGraphNode; record: RecordDetail | undefined; records: readonly RecordDetail[] }>) {
  const fullHref = record ? recordHrefForId(record.id, records) : undefined;
  const relatedRun = record?.runId && record.runId !== record.id ? recordHrefForId(record.runId, records) : undefined;
  const evidenceId = record?.relatedIds.find((id) => id.startsWith("EVD-"));
  const evidenceHref = evidenceId ? recordHrefForId(evidenceId, records) : undefined;
  const traceHref = record?.traceId && record.traceId !== record.id ? recordHrefForId(record.traceId, records) : undefined;
  return (
    <>
      <div className="inspector-head">
        <span>{fullHref ? "SELECTED RECORD" : "PREVIEW"}</span>
        <h2>{node.label}</h2>
        <code>{node.id}</code>
        <strong className={`badge ${toneForStatus(node.status)}`}>{node.status}</strong>
      </div>
      <p>{node.summary}</p>
      <div className="inspector-actions">
        {fullHref ? <Link href={fullHref}>Open full record</Link> : <span className="not-available">Preview only — no stored record</span>}
        {relatedRun ? <Link href={relatedRun}>View related run</Link> : null}
        {evidenceHref ? <Link href={evidenceHref}>View evidence</Link> : null}
        {traceHref ? <Link href={traceHref}>Open trace</Link> : null}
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
  const [selectedId, setSelectedId] = useState("");
  const filtered = table.rows.filter((row) => `${row.id} ${row.cells.join(" ")}`.toLowerCase().includes(query.trim().toLowerCase()));
  const visible = filtered.slice(0, limit);
  const selectedRow = table.rows.find((row) => row.id === selectedId);
  const selectedRecord = selectedRow ? records.find((record) => record.id === selectedRow.id) : undefined;
  const selectedHref = selectedRow ? recordHrefForId(selectedRow.id, records) : undefined;

  return (
    <section className="data-panel" id={id}>
      <div className="table-toolbar">
        <SectionTitle title={title} meta={`${filtered.length} rows`} />
        <span className={`scope-badge ${table.scope === "CURRENT MISSION" ? "current" : table.scope === "HISTORICAL EVIDENCE" ? "historical" : ""}`}>{table.scope}</span>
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
                  <th><span className="visually-hidden">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {visible.map((row, rowIndex) => {
                  const href = recordHrefForId(row.id, records);
                  return (
                    <tr key={`${row.id}-${rowIndex}`} className={row.id === selectedId ? "selected" : ""} aria-selected={row.id === selectedId}>
                      <td>
                        <button type="button" className="row-select" onClick={() => setSelectedId(row.id === selectedId ? "" : row.id)} aria-pressed={row.id === selectedId} aria-label={`Preview ${row.id}`} title={row.id}>
                          <code>{row.id}</code>
                        </button>
                      </td>
                      {row.cells.map((cell, index) => <td key={`${row.id}-${index}`}>{cell}</td>)}
                      <td><span className={`badge ${toneForStatus(row.status ?? "NOT_AVAILABLE")}`}>{row.status ?? "NOT_AVAILABLE"}</span></td>
                      <td>{href ? <Link className="row-open" href={href}>Open</Link> : <span className="not-available">Preview</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {selectedRow ? (
            <div className="row-preview" role="region" aria-label={`Preview of ${selectedRow.id}`}>
              <strong>{selectedRecord?.summary ?? selectedRow.cells.join(" · ")}</strong>
              <dl>
                {(selectedRecord?.fields ?? table.columns.map((column, index) => ({ label: column, value: selectedRow.cells[index] ?? "" }))).slice(0, 6).map((field) => (
                  <div key={field.label}>
                    <dt>{field.label}</dt>
                    <dd>{field.value}</dd>
                  </div>
                ))}
              </dl>
              {selectedHref ? <Link href={selectedHref}>Open full record</Link> : <span className="not-available">No stored record — preview only</span>}
            </div>
          ) : null}
          {filtered.length > visible.length ? (
            <button className="load-more" type="button" onClick={() => setLimit((value) => value + initialLimit)}>Show more ({filtered.length - visible.length})</button>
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

function recordHrefForId(id: string, records: readonly RecordDetail[]): string | undefined {
  const record = records.find((item) => item.id === id);
  if (!record || record.authorization !== "AUTHORIZED") return undefined;
  return `/${record.routeKind}/${encodeURIComponent(id)}`;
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
