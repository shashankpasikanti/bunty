"use client";

import { useMemo, useState } from "react";
import type { CommandCenterModel, UiGraphNode, UiTable } from "../../../packages/ui/src/index";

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
  const selectedNode = model.graph.nodes.find((node) => node.id === selectedNodeId) ?? model.graph.nodes[0];
  const filteredEvents = useMemo(
    () =>
      model.activity.filter((event) => {
        const query = eventFilter.trim().toLowerCase();
        if (query.length === 0) return true;
        return `${event.type} ${event.status} ${event.correlation} ${event.detail}`.toLowerCase().includes(query);
      }),
    [eventFilter, model.activity],
  );

  if (viewMode === "focus") {
    return <FocusMode model={model} onOpenOps={() => setViewMode("ops")} />;
  }

  return (
    <main className="ops-shell">
      <aside className="ops-sidebar" aria-label="Primary">
        <div className="ops-brand">
          <BrandMark />
          <div>
            <strong>BUNTY</strong>
            <small>Command Center V1</small>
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
            <StatusTile label="System" value={model.status.systemHealth} />
            <StatusTile label="Backup" value={model.status.backup} />
            <StatusTile label="Security" value={model.status.security} />
            <StatusTile label="Jev authority" value={model.status.jevAuthority} forceTone="neutral" />
          </div>
        </header>

        <section className="workbench" id="graph" aria-label="Live intelligence graph">
          <div className="graph-panel">
            <SectionTitle title="Runs / Live Graph" meta={`${model.graph.nodes.length} nodes / ${model.graph.edges.length} references`} />
            <div className="trace-rail" role="list" aria-label="Run graph nodes">
              {model.graph.nodes.map((node, index) => (
                <button
                  className={`trace-node ${node.id === selectedNode?.id ? "selected" : ""}`}
                  key={node.id}
                  onClick={() => setSelectedNodeId(node.id)}
                  type="button"
                  aria-pressed={node.id === selectedNode?.id}
                >
                  <span className="node-index">{String(index + 1).padStart(2, "0")}</span>
                  <span className="node-kind">{node.kind}</span>
                  <strong>{node.label}</strong>
                  <small>{node.status}</small>
                </button>
              ))}
            </div>
          </div>

          <aside className="inspector" aria-label="Selected node inspector">
            {selectedNode === undefined ? <EmptyState title="No node selected" detail="EMPTY" /> : <NodeInspector node={selectedNode} />}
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
            {filteredEvents.map((event) => (
              <article className="event-row" key={event.id}>
                <span className={`status-dot ${toneForStatus(event.status)}`} />
                <strong>{event.type}</strong>
                <span>{event.status}</span>
                <code>{event.correlation}</code>
                <small>{event.detail}</small>
              </article>
            ))}
          </div>
        </section>

        <DashboardTable id="context" title="Context" table={model.pages.context} />
        <DashboardTable id="knowledge" title="Knowledge / RAG" table={model.pages.knowledge} />
        <DashboardTable id="memory" title="Memory" table={model.pages.memory} />
        <DashboardTable id="evidence" title="Evidence" table={model.pages.evidence} initialLimit={8} />
        <DashboardTable id="decisions" title="Decision Intelligence" table={model.pages.decisions} />
        <DashboardTable id="tools" title="Tools / MCP" table={model.pages.tools} />
        <DashboardTable id="approvals" title="Approvals" table={model.pages.approvals} />
        <DashboardTable id="backups" title="Backups / Recovery" table={model.pages.backups} />
        <DashboardTable id="health" title="System Health" table={model.pages.health} />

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

function FocusMode({ model, onOpenOps }: Readonly<{ model: CommandCenterModel; onOpenOps: () => void }>) {
  const goalNode = model.graph.nodes.find((node) => node.kind === "GOAL") ?? model.graph.nodes[0];
  const evidenceNode = model.graph.nodes.find((node) => node.kind === "EVIDENCE");
  const languageNode = model.graph.nodes.find((node) => node.kind === "LANGUAGE");
  const activeNodes = model.graph.nodes.slice(0, 6);
  const healthyCount = [model.status.bunty, model.status.backup, model.status.security].filter((status) => /HEALTHY/i.test(status)).length;
  const pendingApprovals = model.pages.approvals.rows.filter((row) => /PENDING/i.test(row.status ?? row.cells.join(" "))).length;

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
            <div className="focus-composer" role="group" aria-label="BUNTY prompt composer">
              <span>Ask BUNTY to build, investigate, research, fix, compare or explain...</span>
              <div>
                <button type="button">Attach</button>
                <button type="button">{model.activeProject}</button>
                <button type="button" onClick={onOpenOps}>Send</button>
              </div>
            </div>
          </div>
        </section>

        <section className="focus-mission" id="focus-mission" aria-label="Current mission">
          <div>
            <p className="ops-kicker">Current mission</p>
            <h2>{goalNode?.summary ?? "No active goal"}</h2>
            <p>{model.active.traceId}</p>
          </div>
          <div className="focus-stage-rail" aria-label="Runtime stages">
            {activeNodes.map((node, index) => (
              <div className="focus-stage" key={node.id}>
                <span className={toneForStatus(node.status)}>{String(index + 1).padStart(2, "0")}</span>
                <strong>{node.label}</strong>
                <small>{node.status}</small>
              </div>
            ))}
          </div>
        </section>

        <section className="focus-grid" id="focus-knowledge" aria-label="Runtime summary">
          <FocusMetric title="Language" value={languageNode?.status ?? "NOT_MEASURED"} detail="Confidence is split in Ops" tone={toneForStatus(languageNode?.status ?? "NOT_MEASURED")} />
          <FocusMetric title="Evidence" value={`${model.pages.evidence.rows.length} refs`} detail={evidenceNode?.status ?? "NOT_MEASURED"} tone={toneForStatus(evidenceNode?.status ?? "NOT_MEASURED")} />
          <FocusMetric title="System" value={`${healthyCount}/3 healthy`} detail={model.status.systemHealth} tone={toneForStatus(model.status.systemHealth)} />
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

function SectionTitle({ title, meta }: Readonly<{ title: string; meta: string }>) {
  return (
    <div className="section-title">
      <h2>{title}</h2>
      <span>{meta}</span>
    </div>
  );
}

function NodeInspector({ node }: Readonly<{ node: UiGraphNode }>) {
  return (
    <>
      <div className="inspector-head">
        <span>{node.kind}</span>
        <h2>{node.label}</h2>
        <strong className={`badge ${toneForStatus(node.status)}`}>{node.status}</strong>
      </div>
      <p>{node.summary}</p>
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

function DashboardTable({ id, title, table, initialLimit = 5 }: Readonly<{ id: string; title: string; table: UiTable; initialLimit?: number }>) {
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
                    <td><code>{row.id}</code></td>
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
