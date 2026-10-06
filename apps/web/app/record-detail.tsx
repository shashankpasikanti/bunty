import Link from "next/link";
import { buildCommandCenterModel, recordPath, routeKindForId, type RecordRouteKind } from "../../../packages/ui/src/index";

export function RecordDetailPage({ id, routeKind }: Readonly<{ id: string; routeKind: RecordRouteKind }>) {
  const model = buildCommandCenterModel();
  const record = model.records.find((item) => item.id === id && item.routeKind === routeKind);

  if (!record) {
    return (
      <main className="record-page">
        <Link className="text-link" href="/">Back to BUNTY</Link>
        <section className="record-panel">
          <p className="ops-kicker">Record lookup</p>
          <h1>Record not available</h1>
          <p className="record-summary">No authorized canonical record backs `{id}` in the current local BUNTY model.</p>
        </section>
      </main>
    );
  }

  const related = unique([...record.parentIds, ...record.childIds, ...record.relatedIds]).filter((relatedId) => relatedId !== record.id);

  return (
    <main className="record-page">
      <Link className="text-link" href="/">Back to BUNTY</Link>
      <section className="record-panel">
        <div className="record-head">
          <div>
            <p className="ops-kicker">Full record</p>
            <h1>{record.type}</h1>
            <code>{record.id}</code>
          </div>
          <span className={`badge ${toneForStatus(record.status)}`}>{record.status}</span>
        </div>
        <p className="record-summary">{record.summary}</p>
        <dl className="record-grid">
          <Field label="Authorization" value={record.authorization} />
          <Field label="Project" value={record.projectId ?? "NOT_AVAILABLE"} />
          <Field label="Run" value={record.runId ?? "NOT_AVAILABLE"} />
          <Field label="Trace" value={record.traceId ?? "NOT_AVAILABLE"} />
          {record.fields.map((field) => <Field key={field.label} label={field.label} value={field.value} />)}
        </dl>
      </section>

      <section className="record-panel">
        <div className="section-title">
          <h2>Related records</h2>
          <span>{related.length} links</span>
        </div>
        <div className="related-list">
          {related.length === 0 ? <span className="neutral">No related records.</span> : null}
          {related.map((relatedId) => {
            const href = recordPath(relatedId);
            return href ? (
              <Link className="related-link" href={href} key={relatedId}>
                <span>{routeKindForId(relatedId)?.toUpperCase()}</span>
                <code>{relatedId}</code>
              </Link>
            ) : (
              <span className="related-link disabled" key={relatedId}>
                <span>REF</span>
                <code>{relatedId}</code>
              </span>
            );
          })}
        </div>
      </section>
    </main>
  );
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

function toneForStatus(status: string): string {
  if (/PASS|PASSED|HEALTHY|VERIFIED|ADMITTED|GRANTED|RECORDED|WRITTEN|ACTIVE|AUTHORIZED|ALLOWED/i.test(status)) return "green";
  if (/FAIL|FAILED|CORRUPT|DENIED|ERROR|CRITICAL|REVOKED/i.test(status)) return "red";
  if (/DEGRADED|SHADOW|PENDING|CREATED|NOT_STARTED|WAITING/i.test(status)) return "orange";
  if (/DISABLED|NONE|EMPTY|NOT_CONFIGURED|NOT_AVAILABLE|UNAVAILABLE/i.test(status)) return "neutral";
  return "blue";
}
