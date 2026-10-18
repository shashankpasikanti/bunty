import Link from "next/link";
import { buildCommandCenterModel, presentRecord, routeKindForId, type RecordDetail, type RecordRouteKind, type RecordScope } from "../../../packages/ui/src/index";
import { handleRecordLookup } from "../../../packages/ui/src/mission-http";
import { pageMissionContext } from "./api/request-context";
import { AuthRequired } from "./auth-required";
import { ApprovalActionCard, FinalResultPanel, MissionIndicator, MissionLiveUpdates, MissionSummary, MissionTimeline } from "./mission-view";
import { isTerminalStatus, statusText, toneForStatus } from "./ui-format";

export async function RecordDetailPage({ id, routeKind }: Readonly<{ id: string; routeKind: RecordRouteKind }>) {
  const access = await handleRecordLookup(await pageMissionContext(), id, (mission) => buildCommandCenterModel(undefined, mission).records, "RECORD_PAGE");
  if (access.status === 401) return <AuthRequired />;
  const liveMission = access.mission;
  const model = buildCommandCenterModel(undefined, liveMission);
  const found = model.records.find((item) => item.id === id && item.routeKind === routeKind);
  const record = found && access.status === 403 ? { ...found, authorization: "DENIED" as const, denialReason: String(access.body["reason"] ?? "Authorization policy denied the request.") } : access.status === 200 ? found : undefined;
  if (!record) {
    return (
      <main className="record-page">
        <RecordNav showMissions={routeKind === "runs"} />
        <section className="record-panel" aria-labelledby="record-missing">
          <p className="ops-kicker">Record lookup</p>
          <h1 id="record-missing">Record not found</h1>
          <p className="record-summary">
            No {routeKind} record with ID <code>{id}</code> exists in the current BUNTY state. It may be from an earlier server session or the ID may be wrong.
          </p>
          <div className="mission-actions">
            <Link href="/ops">Open Ops</Link>
            <Link href="/">Back to Focus</Link>
          </div>
        </section>
      </main>
    );
  }

  if (record.authorization !== "AUTHORIZED") {
    return (
      <main className="record-page">
        <RecordNav showMissions={routeKind === "runs"} />
        <section className="record-panel" aria-labelledby="record-denied">
          <p className="ops-kicker">Access denied</p>
          <h1 id="record-denied">You are not authorized to view this record</h1>
          <p className="record-summary">{record.denialReason ?? "Authorization policy denied the request."}</p>
        </section>
      </main>
    );
  }

  const isLiveRun = Boolean(liveMission && routeKind === "runs" && record.id === liveMission.mission.runId);
  const isLiveApproval = Boolean(liveMission?.currentApproval && routeKind === "approvals" && record.id === liveMission.currentApproval.id);
  const related = unique([...record.parentIds, ...record.childIds, ...record.relatedIds]).filter((relatedId) => relatedId !== record.id);
  const view = presentRecord(record, {
    currentRunId: liveMission?.mission.runId,
    projectName: (projectId) => model.projects.find((project) => project.id === projectId)?.name,
    lookup: (relatedId) => model.records.find((item) => item.id === relatedId && item.authorization === "AUTHORIZED"),
  });
  const correlated = [record.runId, record.traceId]
    .filter((relatedId): relatedId is NonNullable<typeof relatedId> => Boolean(relatedId) && relatedId !== record.id)
    .map((relatedId) => model.records.find((item) => item.id === relatedId && item.authorization === "AUTHORIZED"))
    .filter((item): item is RecordDetail => Boolean(item));

  return (
    <main className="record-page">
      <RecordNav showMissions={routeKind === "runs"} />
      {liveMission ? (
        <MissionIndicator
          mission={liveMission.mission}
          reviewHref={isLiveRun || isLiveApproval ? "#approval-card" : `/runs/${encodeURIComponent(liveMission.mission.runId)}`}
          {...(liveMission.currentApproval ? { approval: liveMission.currentApproval } : {})}
        />
      ) : null}

      {isLiveRun && liveMission ? (
        <section className="record-panel mission-page" aria-label="Mission">
          <MissionSummary mission={liveMission.mission} understanding={liveMission.understanding} contract={liveMission.contract} headingLevel={1} {...(liveMission.currentApproval ? { approval: liveMission.currentApproval } : {})} />
          {liveMission.currentApproval ? <ApprovalActionCard approval={liveMission.currentApproval} projectName={liveMission.understanding.project.name} /> : null}
          <MissionLiveUpdates runId={liveMission.mission.runId} status={liveMission.mission.status} />
          <MissionTimeline stages={liveMission.stages} />
          {isTerminalStatus(liveMission.mission.status) ? <FinalResultPanel mission={liveMission.mission} {...(liveMission.execution ? { execution: liveMission.execution } : {})} /> : null}
        </section>
      ) : null}

      {isLiveApproval && liveMission?.currentApproval ? <ApprovalActionCard approval={liveMission.currentApproval} projectName={liveMission.understanding.project.name} /> : null}

      <section className="record-panel">
        <div className="record-head">
          <div>
            <p className="ops-kicker">{isLiveRun ? "Run record" : view.kindLabel} · <span className={`scope-badge ${scopeClass(view.scope)}`}>{view.scope}</span></p>
            {isLiveRun ? <h2>{view.title}</h2> : <h1>{view.title}</h1>}
          </div>
          <span className={`badge ${toneForStatus(record.status)}`}>{statusText(record.status)}</span>
        </div>
        <p className="record-summary">{view.summary}</p>
        <dl className="record-grid">
          {view.meaning ? <Field label="What this means" value={view.meaning} /> : null}
          <Field label="Scope" value={view.scopeExplanation} />
          {view.facts.map((fact) => <Field key={fact.label} label={fact.label} value={fact.value} />)}
          <Field label="Related" value={view.relatedSummary} />
        </dl>
        {correlated.length > 0 ? (
          <div className="mission-actions record-correlation">
            {correlated.map((item) => (
              <Link key={item.id} href={`/${item.routeKind}/${encodeURIComponent(item.id)}`}>{item.type === "RUN" ? "View related run" : "Open trace"}</Link>
            ))}
          </div>
        ) : null}
        <details className="raw-request record-technical">
          <summary>Technical details</summary>
          <dl className="record-grid">
            {view.technical.map((fact) => <Field key={fact.label} label={fact.label} value={fact.value} />)}
          </dl>
        </details>
      </section>

      <section className="record-panel">
        <div className="section-title">
          <h2>Related records</h2>
          <span>{related.length} references</span>
        </div>
        <div className="related-list">
          {related.length === 0 ? <span className="neutral">No related records.</span> : null}
          {related.map((relatedId) => {
            const target = model.records.find((item) => item.id === relatedId && item.authorization === "AUTHORIZED");
            return target ? (
              <Link className="related-link" href={`/${target.routeKind}/${encodeURIComponent(relatedId)}`} key={relatedId}>
                <span>{target.routeKind.toUpperCase()}</span>
                <code>{relatedId}</code>
              </Link>
            ) : (
              <span className="related-ref" key={relatedId} title="Reference only — no stored record to open">
                <span>{routeKindForId(relatedId)?.toUpperCase() ?? "REF"}</span>
                <code>{relatedId}</code>
              </span>
            );
          })}
        </div>
      </section>
    </main>
  );
}

function RecordNav({ showMissions = false }: Readonly<{ showMissions?: boolean }>) {
  return (
    <nav className="record-nav" aria-label="Record navigation">
      <Link className="text-link" href="/">Focus</Link>
      <Link className="text-link" href="/ops">Ops</Link>
      {showMissions ? <Link className="text-link" href="/ops/missions">Back to Missions</Link> : null}
    </nav>
  );
}

function scopeClass(scope: RecordScope): string {
  if (scope === "CURRENT MISSION") return "current";
  if (scope === "CURRENT SYSTEM") return "system";
  return "historical";
}

function Field({ label, value }: Readonly<{ label: string; value: string }>) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function unique(values: readonly string[]): readonly string[] {
  return [...new Set(values.filter(Boolean))];
}
