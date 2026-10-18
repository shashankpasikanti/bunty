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
import type { CommandCenterReadModel } from "./api/command-center-read-model";
import { SelfDevPanel } from "./self-dev-view";
import { statusText, toneForStatus } from "./ui-format";

interface OperatorProposalView {
  readonly PROPOSAL_ID: string;
  readonly PROJECT_ID: string;
  readonly PROFILE: { readonly TECH_STACK: readonly string[]; readonly PACKAGE_MANAGER: string; readonly BUILD_COMMAND: string; readonly TYPECHECK_COMMAND: string; readonly TEST_COMMAND: string; readonly WRITE_POLICY: string; readonly CURRENT_BRANCH: string; readonly BASELINE_COMMIT: string };
  readonly AUDIT: { readonly git: { readonly status: string; readonly branch: string; readonly head: string; readonly dirtyFiles: number }; readonly sensitiveFileProtection: { readonly status: string; readonly unprotectedFiles: readonly string[]; readonly missingPatterns: readonly string[] }; readonly components: readonly string[]; readonly candidateBaselineFiles: readonly string[]; readonly excludedCategories: readonly string[]; readonly excludedFiles: readonly string[] };
  readonly ACTIONS: readonly { readonly ACTION_ID: string; readonly DESCRIPTION: string; readonly WRITES_PROJECT: boolean }[];
}

interface OperatorResultView {
  readonly STATUS: string;
  readonly BASELINE_COMMIT: string;
  readonly ACTIONS_EXECUTED: readonly string[];
  readonly STAGED_FILES: readonly string[];
  readonly EXCLUDED_CATEGORIES: readonly string[];
  readonly EVIDENCE_IDS: readonly string[];
  readonly FAILURES: readonly string[];
}

interface OperatorViewState { readonly proposal: OperatorProposalView | null; readonly result: OperatorResultView | null; readonly error?: string; readonly busy?: boolean; }

interface UnderstandingClaimView { readonly VALUE: string | readonly string[]; readonly STATUS: string; readonly CONFIDENCE: string; readonly SOURCE: string; readonly EVIDENCE: readonly string[]; }
interface UnderstandingView { readonly PROJECT_ID: string; readonly INSPECTED_AT: string; readonly MODEL_CALLS: number; readonly SOURCE_REVISION: { readonly branch: string; readonly head: string; readonly dirtyFiles: number; readonly status: string }; readonly UNDERSTANDING: Record<string, UnderstandingClaimView>; readonly RELATIONSHIPS: readonly { readonly FROM: string; readonly RELATION: string; readonly TO: string; readonly STATUS: string }[]; readonly EVIDENCE: readonly { readonly EVIDENCE_ID: string; readonly SOURCE: string; readonly OBSERVATION: string }[]; readonly CONFLICTS: readonly { readonly FIELD: string; readonly DESCRIPTION: string }[]; readonly UNKNOWN_AREAS: readonly UnderstandingClaimView[]; readonly PROTECTION: { readonly EXTERNAL_PROJECT_WRITES: number; readonly GIT_WRITES: number; readonly GIT_PUSHES: number; readonly DATABASE_WRITES: number; readonly EXTERNAL_INTEGRATION_CALLS: number; readonly SECRET_VALUES_RETURNED: number } }
interface UnderstandingViewState { readonly result: UnderstandingView | null; readonly error?: string; readonly busy?: boolean; }

const understandingSections = [
  ["Overview", ["SYSTEM_PURPOSE", "PROJECT_TYPE", "DOMAIN", "SUBDOMAIN"]],
  ["Architecture", ["TECHNOLOGY", "ARCHITECTURE", "COMPONENTS", "MODULES", "DEPENDENCIES", "ENTRY_POINTS"]],
  ["Data and interfaces", ["APIS", "DATA_STORES", "SCHEMAS", "EVENTS", "QUEUES", "EXTERNAL_INTEGRATIONS"]],
  ["Business model", ["ACTORS", "ROLES", "BUSINESS_ENTITIES", "BUSINESS_RULES", "WORKFLOWS", "PROCESSES", "APPROVALS", "POLICIES"]],
  ["Security", ["SECURITY_BOUNDARIES", "AUTHENTICATION", "AUTHORIZATION", "SENSITIVE_DATA", "SECRET_REFERENCES", "TENANT_BOUNDARIES"]],
  ["Testing and operations", ["TEST_STRATEGY", "BUILD_SYSTEM", "RUNTIME", "DEPLOYMENT", "OBSERVABILITY"]],
  ["Documentation and risk", ["DOCUMENTATION", "DOC_CODE_DRIFT", "KNOWN_FAILURES", "RISKS", "TECHNICAL_DEBT", "UNKNOWN_AREAS"]],
] as const;

function understandingValue(claim: UnderstandingClaimView): string { return typeof claim.VALUE === "string" ? claim.VALUE : claim.VALUE.join(", ") || "NONE"; }

const sections = [
  ["command", "Dashboard", "/ops"],
  ["projects", "Projects", "/ops/projects"],
  ["task", "Task / Chat", "/ops/task"],
  ["missions", "Missions", "/ops/missions"],
  ["approvals", "Approvals", "/ops/approvals"],
  ["evidence", "Evidence", "/ops/evidence"],
  ["incidents", "Incidents", "/ops/incidents"],
  ["settings", "Settings", "/ops/settings"],
  ["graph", "Runs / Live Graph", "/ops/runs"],
  ["context", "Context", "/ops/context"],
  ["knowledge", "Knowledge / RAG", "/ops/rag"],
  ["memory", "Memory", "/ops/memory"],
  ["self-dev", "Self-Development", "/ops/self-dev"],
  ["decisions", "Decision Intelligence", "/ops/decisions"],
  ["tools", "Tools / MCP", "/ops/tools"],
  ["backups", "Backups / Recovery", "/ops/backups"],
  ["health", "System Health", "/ops/health"],
] as const;

const defaultCommand =
  "Inspect the selected authorized project. Find one real failing test or reproducible code defect, fix it, run the tests and verify the result. Do not deploy. Do not send external messages. No other project access. No security-policy changes.";

export function CommandCenter({ model, initialView = "focus", initialOpsSection, selfDev, readModel }: Readonly<{ model: CommandCenterModel; initialView?: "focus" | "ops"; initialOpsSection?: string; selfDev?: SelfDevStatus; readModel?: CommandCenterReadModel }>) {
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
  return <OpsView model={model} live={live} records={records} section={initialOpsSection ?? "command"} onMissionUpdated={handleMissionUpdated} {...(selfDev ? { selfDev } : {})} {...(readModel ? { readModel } : {})} />;
}

function OpsView({
  model,
  live,
  records,
  section,
  onMissionUpdated,
  selfDev,
  readModel,
}: Readonly<{
  model: CommandCenterModel;
  live: MissionApiResponse | undefined;
  records: readonly RecordDetail[];
  section: string;
  onMissionUpdated: (response: MissionApiResponse) => void;
  selfDev?: SelfDevStatus;
  readModel?: CommandCenterReadModel;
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

        {section === "command" || section === "graph" || section === "approvals" || section === "missions" ? (
          <OpsMissionPanel model={model} live={live} showApprovalCallout={section !== "approvals"} />
        ) : live ? (
          <MissionIndicator mission={live.mission} reviewHref="/ops/approvals" {...(live.currentApproval ? { approval: live.currentApproval } : {})} />
        ) : null}

        {section === "command" ? <RuntimeOverview model={model} selfDev={selfDev} readModel={readModel} /> : null}
        {section === "projects" ? <ProjectsPanel model={model} selfDev={selfDev} readModel={readModel} /> : null}
        {section === "task" ? <TaskChatReadOnly /> : null}
        {section === "missions" ? <MissionsPanel model={model} live={live} selfDev={selfDev} readModel={readModel} /> : null}
        {section === "approvals" ? <ReadOnlyApprovals model={model} live={live} selfDev={selfDev} readModel={readModel} /> : null}
        {section === "incidents" ? <IncidentsPanel selfDev={selfDev} readModel={readModel} /> : null}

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
        {show("evidence") ? <EvidencePanel model={model} selfDev={selfDev} records={records} readModel={readModel} /> : null}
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
  const initialProjectId = defaultProjectForNewMission(model);
  const [projectId, setProjectId] = useState(initialProjectId);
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
  const resumedFromFinishedMission = model.missionSource === "CURRENT_MISSION" && isMissionFinished(model.mission.status) && initialProjectId !== model.activeProject;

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
              {resumedFromFinishedMission ? <p className="composer-notice" role="status">The previous mission is finished. BUNTY Repository is selected for this new command; review and approve it before execution.</p> : null}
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

function defaultProjectForNewMission(model: CommandCenterModel): CommandCenterModel["activeProject"] {
  if (model.missionSource === "CURRENT_MISSION" && !isMissionFinished(model.mission.status)) return model.activeProject;
  return model.projects.find((project) => project.id === "PRJ-PHASE1000")?.id ?? model.activeProject;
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

function RuntimeOverview({ model, selfDev, readModel }: Readonly<{ model: CommandCenterModel; selfDev: SelfDevStatus | undefined; readModel: CommandCenterReadModel | undefined }>) {
  const core = selfDev?.certifiedCore;
  const runtime = readModel?.runtime;
  const mission = readModel?.missions.find((item) => !item.historical) ?? selfDev?.mission;
  return (
    <section className="runtime-overview" aria-label="BUNTY runtime overview">
      <div className="section-title">
        <h2>Runtime overview</h2>
        <span>READ-ONLY CONTROL PLANE</span>
      </div>
      <div className="runtime-summary-grid">
        <Metric label="Active project" value={model.projects.find((project) => project.id === model.activeProject)?.name ?? model.activeProject} />
        <Metric label="Certified core" value={runtime?.coreCommit ? `${runtime.coreTag} @ ${runtime.coreCommit.slice(0, 8)}` : core?.commit ? `${core.tag} @ ${core.commit.slice(0, 8)}` : "NOT_AVAILABLE"} mono />
        <Metric label="Current mission" value={mission?.id ?? "NONE"} mono />
        <Metric label="Mission state" value={mission?.status ?? "NO_CURRENT_MISSION"} />
        <Metric label="Current HEAD" value={runtime?.head ?? selfDev?.head ?? "NOT_AVAILABLE"} mono />
        <Metric label="Pending approvals" value={String(readModel?.decisions.length ?? (model.currentApproval?.state === "REQUESTED" ? 1 : 0))} />
      </div>
      <div className="runtime-note">
        <span className={`status-dot ${toneForStatus(selfDev?.controlPlane?.operational ?? "UNKNOWN")}`} aria-hidden="true" />
        <strong>Phase 1 read-only mode</strong>
        <span>State is observed through existing BUNTY read models. No mission, approval, registry or runtime writes are available from these pages.</span>
      </div>
    </section>
  );
}

function ProjectsPanel({ model, selfDev, readModel }: Readonly<{ model: CommandCenterModel; selfDev: SelfDevStatus | undefined; readModel: CommandCenterReadModel | undefined }>) {
  const projectRows = readModel?.projects ?? model.projects.map((project) => ({ id: project.id, name: project.name, description: project.description, repository: project.workspace, status: project.id === model.activeProject ? "ACTIVE" : "REGISTERED", currentMissionId: null, lastActivity: null, health: "UNKNOWN", readiness: "UNKNOWN", availability: "UNKNOWN" as const }));
  const externalProject = projectRows.find((project) => "details" in project);
  const operatorProjectId = externalProject?.id;
  const externalDetails = externalProject && "details" in externalProject ? externalProject.details : undefined;
  const [operator, setOperator] = useState<OperatorViewState>({ proposal: null, result: null });
  const [operatorBusy, setOperatorBusy] = useState(false);
  const [understanding, setUnderstanding] = useState<UnderstandingViewState>({ result: null });
  const [understandingBusy, setUnderstandingBusy] = useState(false);

  useEffect(() => {
    if (!operatorProjectId) return;
    void fetch(`/api/ops/projects?projectId=${encodeURIComponent(operatorProjectId)}`).then(async (response) => {
      if (!response.ok) return;
      const value = await response.json() as { proposal?: OperatorProposalView | null; result?: OperatorResultView | null };
      setOperator({ proposal: value.proposal ?? null, result: value.result ?? null });
    }).catch(() => undefined);
    void fetch(`/api/ops/projects/understanding?projectId=${encodeURIComponent(operatorProjectId)}`).then(async (response) => {
      if (!response.ok) return;
      const value = await response.json() as { result?: UnderstandingView | null };
      setUnderstanding({ result: value.result ?? null });
    }).catch(() => undefined);
  }, [operatorProjectId]);

  const runOperatorAction = async (action: "PREPARE" | "APPROVE" | "REJECT") => {
    if (!operatorProjectId) return;
    setOperatorBusy(true);
    setOperator((current) => ({ proposal: current.proposal, result: current.result, busy: true }));
    try {
      const response = await fetch("/api/ops/projects", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ projectId: operatorProjectId, action, ...(operator.proposal ? { proposalId: operator.proposal.PROPOSAL_ID } : {}) }) });
      const value = await response.json() as { proposal?: OperatorProposalView; result?: OperatorResultView; reason?: string };
      if (!response.ok) throw new Error(value.reason ?? "Operator action was blocked.");
      setOperator({ proposal: value.proposal ?? operator.proposal, result: value.result ?? operator.result });
    } catch (error) {
      setOperator((current) => ({ ...current, error: error instanceof Error ? error.message : "Operator action was blocked." }));
    } finally {
      setOperatorBusy(false);
      setOperator((current) => ({ ...current, busy: false }));
    }
  };

  const runUnderstanding = async () => {
    if (!operatorProjectId) return;
    setUnderstandingBusy(true);
    setUnderstanding((current) => ({ result: current.result, busy: true }));
    try {
      const response = await fetch("/api/ops/projects/understanding", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ projectId: operatorProjectId, action: "INSPECT" }) });
      const value = await response.json() as { result?: UnderstandingView; reason?: string };
      if (!response.ok) throw new Error(value.reason ?? "Project understanding was blocked.");
      setUnderstanding({ result: value.result ?? null });
    } catch (error) {
      setUnderstanding((current) => ({ result: current.result, error: error instanceof Error ? error.message : "Project understanding was blocked." }));
    } finally {
      setUnderstandingBusy(false);
      setUnderstanding((current) => ({ ...current, busy: false }));
    }
  };

  return (
    <section className="data-panel" id="projects" aria-label="Registered projects">
      <SectionTitle title="Projects" meta={`${projectRows.length} registered`} />
      <div className="table-frame">
        <table>
          <thead><tr><th>Project</th><th>ID</th><th>Workspace</th><th>Status</th><th>Current mission</th><th>Last activity</th><th>Health</th></tr></thead>
          <tbody>
            {projectRows.map((project) => {
              const active = project.id === model.activeProject;
              return (
                <tr key={project.id}>
                  <td><strong>{project.name}</strong><small className="table-subtext">{project.description}</small></td>
                  <td><code>{project.id}</code></td>
                  <td><code>{project.repository}</code></td>
                  <td><span className={`badge ${toneForStatus(project.status)}`}>{project.status}</span></td>
                  <td>{project.currentMissionId ? <code>{project.currentMissionId}</code> : <span className="not-available">NONE</span>}</td>
                  <td>{project.lastActivity ? new Date(project.lastActivity).toLocaleString() : <span className="not-available">NOT_AVAILABLE</span>}</td>
                  <td><span className={`badge ${toneForStatus(project.health)}`}>{project.health}</span></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {externalDetails ? (
        <div className="project-detail-grid" aria-label="Registered project read-only detail">
          {Object.entries(externalDetails).map(([label, value]) => (
            <div className="status-tile" key={label}>
              <span>{label.replace(/[A-Z]/g, (letter) => ` ${letter}`).toUpperCase()}</span>
              <strong>{Array.isArray(value) ? value.join(", ") || "NONE" : String(value)}</strong>
            </div>
          ))}
        </div>
      ) : null}
      {externalDetails ? (
        <section className="project-understanding-panel" aria-label="Project understanding">
          <SectionTitle title="Project understanding" meta={understanding.result ? `INSPECTED ${new Date(understanding.result.INSPECTED_AT).toLocaleString()}` : "NOT INSPECTED"} />
          <div className="project-operator-actions">
            <button type="button" onClick={() => void runUnderstanding()} disabled={understandingBusy}>{understanding.result ? "Refresh understanding" : "Inspect project"}</button>
          </div>
          {understanding.error ? <p className="operator-error">{understanding.error}</p> : null}
          {understanding.result ? <>
            <div className="operator-facts">
              <div><span>GIT HEAD</span><strong><code>{understanding.result.SOURCE_REVISION.head}</code></strong></div>
              <div><span>BRANCH</span><strong>{understanding.result.SOURCE_REVISION.branch}</strong></div>
              <div><span>DIRTY FILES</span><strong>{understanding.result.SOURCE_REVISION.dirtyFiles}</strong></div>
              <div><span>EVIDENCE</span><strong>{understanding.result.EVIDENCE.length}</strong></div>
              <div><span>CONFLICTS</span><strong>{understanding.result.CONFLICTS.length}</strong></div>
              <div><span>MODEL CALLS</span><strong>{understanding.result.MODEL_CALLS}</strong></div>
            </div>
            <div className="understanding-sections">
              {understandingSections.map(([title, keys]) => (
                <details className="understanding-section" open key={title}>
                  <summary>{title}</summary>
                  <div className="understanding-grid">
                    {keys.map((key) => {
                      const item = understanding.result?.UNDERSTANDING[key];
                      return item ? <div className="understanding-claim" key={key}><span>{key.replaceAll("_", " ")}</span><strong>{understandingValue(item)}</strong><small><span className={`badge ${toneForStatus(item.STATUS)}`}>{item.STATUS}</span> {item.CONFIDENCE} · {item.SOURCE}</small></div> : null;
                    })}
                  </div>
                </details>
              ))}
            </div>
            {understanding.result.CONFLICTS.length > 0 ? <div className="understanding-callout"><strong>Conflicting evidence</strong>{understanding.result.CONFLICTS.map((item) => <span key={`${item.FIELD}-${item.DESCRIPTION}`}>{item.FIELD}: {item.DESCRIPTION}</span>)}</div> : null}
            <div className="table-frame"><table><thead><tr><th>Relationship</th><th>From</th><th>To</th><th>Status</th></tr></thead><tbody>{understanding.result.RELATIONSHIPS.map((item, index) => <tr key={`${item.FROM}-${item.RELATION}-${index}`}><td>{item.RELATION}</td><td>{item.FROM}</td><td>{item.TO}</td><td>{item.STATUS}</td></tr>)}</tbody></table></div>
            <div className="operator-result"><strong>READ-ONLY PROTECTION</strong><span>External writes: {understanding.result.PROTECTION.EXTERNAL_PROJECT_WRITES}</span><span>Git writes: {understanding.result.PROTECTION.GIT_WRITES}</span><span>Pushes: {understanding.result.PROTECTION.GIT_PUSHES}</span><span>Secrets returned: {understanding.result.PROTECTION.SECRET_VALUES_RETURNED}</span></div>
          </> : <p className="read-only-note">No understanding artifact is stored yet. Inspection reads only the registered workspace and records BUNTY-side evidence.</p>}
        </section>
      ) : null}
      {externalDetails ? (
        <section className="project-operator-panel" aria-label="Universal project operator">
          <SectionTitle title="Project preparation" meta={operator.result?.STATUS ?? (operator.proposal ? "PROPOSAL READY" : "NOT PREPARED")} />
          <div className="project-operator-actions">
            {!operator.proposal && !operator.result ? <button type="button" onClick={() => void runOperatorAction("PREPARE")} disabled={operatorBusy}>Prepare project</button> : null}
            {operator.proposal && !operator.result ? <><button type="button" onClick={() => void runOperatorAction("APPROVE")} disabled={operatorBusy}>Approve bounded actions</button><button type="button" className="secondary-action" onClick={() => void runOperatorAction("REJECT")} disabled={operatorBusy}>Reject</button></> : null}
          </div>
          {operator.error ? <p className="operator-error">{operator.error}</p> : null}
          {operator.proposal ? <>
            <div className="operator-facts">
              <div><span>GIT STATE</span><strong>{operator.proposal.AUDIT.git.status}</strong></div>
              <div><span>SENSITIVE FILE PROTECTION</span><strong>{operator.proposal.AUDIT.sensitiveFileProtection.status}</strong></div>
              <div><span>DETECTED COMPONENTS</span><strong>{operator.proposal.AUDIT.components.join(", ") || "UNKNOWN"}</strong></div>
              <div><span>BASELINE CANDIDATES</span><strong>{operator.proposal.AUDIT.candidateBaselineFiles.length}</strong></div>
              <div><span>EXCLUDED CATEGORIES</span><strong>{operator.proposal.AUDIT.excludedCategories.join(", ") || "NONE"}</strong></div>
              <div><span>WRITE POLICY</span><strong>{operator.proposal.PROFILE.WRITE_POLICY}</strong></div>
            </div>
            <div className="table-frame">
              <table><thead><tr><th>Action</th><th>Scope</th><th>Human approval</th></tr></thead><tbody>{operator.proposal.ACTIONS.map((item) => <tr key={item.ACTION_ID}><td><strong>{item.ACTION_ID}</strong><small className="table-subtext">{item.DESCRIPTION}</small></td><td>{item.WRITES_PROJECT ? "PROJECT WRITE" : "READ ONLY"}</td><td>{item.WRITES_PROJECT ? "REQUIRED" : "NO"}</td></tr>)}</tbody></table>
            </div>
          </> : null}
          {operator.result ? <div className="operator-result"><strong>{operator.result.STATUS}</strong><span>Baseline: <code>{operator.result.BASELINE_COMMIT}</code></span><span>Staged: {operator.result.STAGED_FILES.length}</span><span>Evidence: <code>{operator.result.EVIDENCE_IDS.join(", ")}</code></span><span>Excluded: {operator.result.EXCLUDED_CATEGORIES.join(", ") || "NONE"}</span>{operator.result.FAILURES.length > 0 ? <span>Failures: {operator.result.FAILURES.join("; ")}</span> : null}</div> : null}
          <p className="read-only-note">Preparation audits the registered profile first. Project writes are disabled until a human approves this exact proposal; push, integrations, deletes and arbitrary commands are unavailable.</p>
        </section>
      ) : null}
      <p className="read-only-note">Project operations are intentionally unavailable here. Registration and workspace labels come from BUNTY&apos;s canonical project registries.</p>
    </section>
  );
}

function TaskChatReadOnly() {
  return (
    <section className="data-panel task-readonly" id="task-chat" aria-label="Task and chat">
      <SectionTitle title="Task / Chat" meta="READ-ONLY SHELL" />
      <div className="task-shell-copy">
        <div>
          <p className="ops-kicker">Future governed entry point</p>
          <h2>Describe work without starting it</h2>
          <p>This surface is reserved for a future task bridge. Phase 1 does not create missions, call models, or write project state from the browser.</p>
        </div>
        <div className="task-composer-preview" aria-label="Disabled task composer">
          <textarea disabled value="BUNTY, review a selected project and propose the next governed step." readOnly aria-label="Read-only task prompt preview" />
          <div><span className="badge neutral">DISABLED</span><button type="button" disabled>Submit task</button></div>
        </div>
      </div>
    </section>
  );
}

function MissionsPanel({ model, live, selfDev, readModel }: Readonly<{ model: CommandCenterModel; live: MissionApiResponse | undefined; selfDev: SelfDevStatus | undefined; readModel: CommandCenterReadModel | undefined }>) {
  const missions = readModel?.missions ?? [];
  const mission = missions.find((item) => !item.historical) ?? selfDev?.mission;
  return (
    <section className="data-panel" id="missions" aria-label="Missions">
      <SectionTitle title="Missions" meta={missions.length > 0 ? `${missions.length} canonical records` : mission ? "PRJ-BUNTY CONTROL-PLANE STATE" : "NO P5 MISSION STATE"} />
      <div className="table-frame">
        <table>
          <thead><tr><th>Mission ID</th><th>Capability</th><th>Status</th><th>Work ID</th><th>Current stage</th><th>Verification</th><th>Next action</th></tr></thead>
          <tbody>
            {missions.length > 0 ? missions.map((item) => (
              <tr key={item.id}>
                <td><code>{item.id}</code></td>
                <td>{item.capability}<small className="table-subtext">{item.backlog}</small></td>
                <td><span className={`badge ${toneForStatus(item.status)}`}>{statusText(item.status)}</span></td>
                <td><code>{item.workIds.join(", ") || "NONE"}</code></td>
                <td>{item.stage}</td>
                <td>{item.historical ? "HISTORICAL" : readModel?.runtime.coreState ?? model.status.productionReadiness}</td>
                <td>{item.nextAction}</td>
              </tr>
            )) : mission ? (
              <tr>
                <td><code>{mission.id}</code></td>
                <td>{mission.capability}<small className="table-subtext">{mission.backlog}</small></td>
                <td><span className={`badge ${toneForStatus(mission.status)}`}>{statusText(mission.status)}</span></td>
                <td><code>{mission.workIds.join(", ") || "NONE"}</code></td>
                <td>{selfDev?.autopilot?.stage ?? "NOT_AVAILABLE"}</td>
                <td>{model.status.productionReadiness}</td>
                <td>{mission.nextAction}</td>
              </tr>
            ) : null}
            {live ? (
              <tr>
                <td><code>{live.mission.missionId}</code></td>
                <td>{live.understanding.title}</td>
                <td><span className={`badge ${toneForStatus(live.mission.status)}`}>{statusText(live.mission.status)}</span></td>
                <td><span className="not-available">WEB MISSION</span></td>
                <td>{live.mission.currentStage}</td>
                <td>{live.mission.verifierResult}</td>
                <td>{live.currentApproval ? "Human approval requested" : "See mission record"}</td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      {!mission && !live ? <EmptyState title="Missions" detail="NO_CURRENT_MISSION" /> : null}
      <p className="read-only-note">Mission rows are observational. Governed lifecycle actions remain outside this Phase 1 command center.</p>
    </section>
  );
}

function ReadOnlyApprovals({ model, live, selfDev, readModel }: Readonly<{ model: CommandCenterModel; live: MissionApiResponse | undefined; selfDev: SelfDevStatus | undefined; readModel: CommandCenterReadModel | undefined }>) {
  const approval = live?.currentApproval ?? model.currentApproval;
  return (
    <section className="data-panel approval-readonly" id="approval-review" aria-label="Read-only approvals">
      <SectionTitle title="Human review queue" meta="NO ACTIONS IN V0.1" />
      {approval ? (
        <div className="approval-readonly-grid">
          <Metric label="Approval ID" value={approval.id} mono />
          <Metric label="Requested action" value={approval.requestedAction} />
          <Metric label="State" value={approval.state} />
          <Metric label="Policy" value={approval.policyDecision} />
          <Metric label="Project" value={approval.projectId} mono />
          <Metric label="Requested at" value={approval.requestedAt} />
        </div>
      ) : (
        <EmptyState title="No pending approval" detail={selfDev?.autopilot?.gate ? `AUTOPILOT GATE: ${selfDev.autopilot.gate}` : "EMPTY"} />
      )}
      {readModel?.decisions.map((decision) => <div className="read-model-decision" key={decision.id}><strong>{decision.type}</strong><span>{decision.status}</span><code>{decision.action}</code></div>)}
      <p className="read-only-note">Approve, reject, merge, capability-state and acceptance-spec decisions are visible only when an existing read model exposes them. No buttons in this screen call a governed action.</p>
    </section>
  );
}

function EvidencePanel({ model, selfDev, records, readModel }: Readonly<{ model: CommandCenterModel; selfDev: SelfDevStatus | undefined; records: readonly RecordDetail[]; readModel: CommandCenterReadModel | undefined }>) {
  const core = selfDev?.certifiedCore;
  const observedRows = [
    { id: "CORE", cells: [readModel?.runtime.coreTag ?? core?.tag ?? "bunty-v0.1-core", readModel?.runtime.coreCommit ?? core?.commit ?? "NOT_AVAILABLE", readModel?.runtime.coreState ?? core?.state ?? "NOT_CERTIFIED", "Git tag read-only"] },
    { id: "HEAD", cells: ["CURRENT_HEAD", readModel?.runtime.head ?? selfDev?.head ?? "NOT_AVAILABLE", "OBSERVED", "git rev-parse"] },
    { id: "WORK", cells: ["LINKED_WORK_ORDERS", readModel?.verification.map((item) => item.workId).join(", ") || selfDev?.workOrders.map((order) => order.id).join(", ") || "NONE", "OBSERVED", "canonical work ledgers"] },
    { id: "MODEL_USAGE", cells: ["MODEL_CALLS / COST", readModel?.modelUsage.modelCalls === null ? "UNKNOWN" : `${readModel?.modelUsage.modelCalls} / $${readModel?.modelUsage.costUsd?.toFixed(4) ?? "UNKNOWN"}`, readModel?.modelUsage.availability ?? "UNKNOWN", "USAGE_RECORDED"] },
  ];
  return (
    <>
      <section className="data-panel" id="evidence-summary" aria-label="Observed verification evidence">
        <SectionTitle title="Verification evidence" meta="OBSERVED SOURCES" />
        <div className="table-frame">
          <table>
            <thead><tr><th>Evidence</th><th>Value</th><th>State</th><th>Source</th></tr></thead>
            <tbody>{observedRows.map((row) => { const state = row.cells[2] ?? "NOT_AVAILABLE"; return <tr key={row.id}><td><code>{row.cells[0]}</code></td><td><code>{row.cells[1]}</code></td><td><span className={`badge ${toneForStatus(state)}`}>{state}</span></td><td>{row.cells[3]}</td></tr>; })}</tbody>
          </table>
        </div>
        <p className="read-only-note">Verification and attestation rows come from canonical work ledgers and recorded baseline artifacts. Missing source data remains UNKNOWN.</p>
      </section>
      {readModel ? <section className="data-panel" aria-label="Canonical verification records"><SectionTitle title="Canonical verification" meta={`${readModel.verification.length} records · ${readModel.attestations.length} attestations`} /><div className="table-frame"><table><thead><tr><th>Run</th><th>Work / patch</th><th>Typecheck</th><th>Regression</th><th>Security</th><th>Named tests</th><th>Attestation</th></tr></thead><tbody>{readModel.verification.map((item) => <tr key={item.id}><td><code>{item.id}</code></td><td><code>{item.workId} / {item.patchId ?? "UNKNOWN"}</code></td><td>{item.typecheck}</td><td>{item.fullRegression}</td><td>{item.security}</td><td>{item.namedTests}</td><td><code>{item.attestationId ?? "UNKNOWN"}</code></td></tr>)}</tbody></table></div></section> : null}
      {readModel ? <section className="data-panel" aria-label="Baseline attestations"><SectionTitle title="Baseline attestations" meta="RECORDED ARTIFACTS" /><div className="table-frame"><table><thead><tr><th>Attestation</th><th>Revision</th><th>Status</th><th>Tests</th><th>Pass / fail</th><th>Shards</th><th>Integrity</th></tr></thead><tbody>{readModel.attestations.slice(0, 8).map((item) => <tr key={item.id}><td><code>{item.id}</code></td><td><code>{item.revision.slice(0, 12)}</code></td><td>{item.status}</td><td>{item.tests ?? "UNKNOWN"}</td><td>{item.pass ?? "UNKNOWN"} / {item.fail ?? "UNKNOWN"}</td><td>{item.shards ?? "UNKNOWN"}</td><td>{item.integrity}</td></tr>)}</tbody></table></div></section> : null}
      <DashboardTable id="evidence" title="Evidence records" table={model.pages.evidence} records={records} initialLimit={8} />
    </>
  );
}

function IncidentsPanel({ selfDev, readModel }: Readonly<{ selfDev: SelfDevStatus | undefined; readModel: CommandCenterReadModel | undefined }>) {
  const incidents = readModel?.incidents ?? selfDev?.incidents.map((incident) => ({ ...incident, status: "UNKNOWN", historical: true, timestamp: null, missionId: incident.missionId === "NOT_AVAILABLE" ? null : incident.missionId, workId: incident.workId === "NOT_AVAILABLE" ? null : incident.workId })) ?? [];
  return (
    <section className="data-panel" id="incidents" aria-label="Incidents">
      <SectionTitle title="Incidents" meta={`${incidents.length} ledger records`} />
      {incidents.length === 0 ? <EmptyState title="Incidents" detail="EMPTY_OR_UNAVAILABLE" /> : (
        <div className="table-frame">
          <table>
            <thead><tr><th>Incident ID</th><th>Class</th><th>Mission</th><th>Work</th><th>Root cause</th><th>Human required</th><th>Failure code</th><th>Remediation</th></tr></thead>
            <tbody>{incidents.map((incident) => <tr key={`${incident.id}-${incident.workId ?? "none"}`}><td><code>{incident.id}</code><small className="table-subtext">{incident.historical ? "HISTORICAL" : "ACTIVE"}</small></td><td><span className={`badge ${toneForStatus(incident.class)}`}>{incident.class}</span></td><td><code>{incident.missionId ?? "UNKNOWN"}</code></td><td><code>{incident.workId ?? "UNKNOWN"}</code></td><td>{incident.rootCause}</td><td>{incident.humanRequired ? "YES" : "NO"}</td><td><code>{incident.failureCode}</code></td><td><code>{incident.remediationId}</code></td></tr>)}</tbody>
          </table>
        </div>
      )}
      <p className="read-only-note">Incident rows are read from the existing append-only Phase 5 incident ledger. No incident history is edited here.</p>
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
