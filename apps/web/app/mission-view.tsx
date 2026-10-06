"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type {
  MissionApproval,
  MissionControlResult,
  MissionEvent,
  MissionStage,
  RecordDetail,
} from "../../../packages/ui/src/index";
import { statusText, toneForStatus } from "./ui-format";

export interface MissionApiResponse {
  readonly status: "ACCEPTED" | "UPDATED";
  readonly contract: MissionControlResult["contract"];
  readonly mission: MissionControlResult["mission"];
  readonly understanding: MissionControlResult["understanding"];
  readonly currentApproval?: MissionApproval;
  readonly stages: readonly MissionStage[];
  readonly events: readonly MissionEvent[];
  readonly records: readonly RecordDetail[];
}

type MissionAction = "APPROVE" | "REJECT" | "CANCEL";

const actionCopy: Readonly<Record<MissionAction, { label: string; busy: string; confirm: string; done: string }>> = {
  APPROVE: {
    label: "Approve & Continue",
    busy: "Approving…",
    confirm: "Grant REVERSIBLE_WRITE on this project only and resume the mission?",
    done: "Approved. BUNTY resumed the mission.",
  },
  REJECT: {
    label: "Reject",
    busy: "Rejecting…",
    confirm: "Reject this approval? The gated code change will not run.",
    done: "Rejected. No code was changed.",
  },
  CANCEL: {
    label: "Cancel Mission",
    busy: "Cancelling…",
    confirm: "Cancel this mission before execution starts?",
    done: "Mission cancelled before execution.",
  },
};

export function ApprovalActionCard({
  approval,
  projectName,
  onUpdated,
}: Readonly<{
  approval: MissionApproval;
  projectName: string;
  onUpdated?: (response: MissionApiResponse) => void;
}>) {
  const router = useRouter();
  const [pending, setPending] = useState<MissionAction | "">("");
  const [submitting, setSubmitting] = useState<MissionAction | "">("");
  const [feedback, setFeedback] = useState<{ tone: "success" | "failure"; text: string } | undefined>();
  const approvable = approval.policyDecision === "REQUIRES_HUMAN_APPROVAL";
  const decided = approval.state !== "REQUESTED";
  const actions: readonly MissionAction[] = approvable ? ["APPROVE", "REJECT", "CANCEL"] : ["REJECT", "CANCEL"];
  const heading = decidedHeading(approval.state) ?? (approvable ? "BUNTY has not changed any code yet." : "BUNTY cannot continue this request.");

  async function submit(action: MissionAction) {
    if (submitting) return;
    setSubmitting(action);
    setFeedback(undefined);
    try {
      const response = await fetch(`/api/missions/${encodeURIComponent(approval.runId)}/actions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, approvalId: approval.id, projectId: approval.projectId }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.reason ?? `Action failed with HTTP ${response.status}.`);
      setFeedback({ tone: "success", text: actionCopy[action].done });
      onUpdated?.(payload as MissionApiResponse);
      router.refresh();
    } catch (caught) {
      setFeedback({ tone: "failure", text: `Action not applied: ${caught instanceof Error ? caught.message : String(caught)}` });
    } finally {
      setSubmitting("");
      setPending("");
    }
  }

  return (
    <section className={`approval-card ${decided ? "decided" : ""}`} id="approval-card" aria-labelledby="approval-title" data-approval-id={approval.id} data-approval-state={approval.state}>
      <div className="approval-head">
        <p className="ops-kicker">{decided ? "Approval decision" : approvable ? "Approval required" : "Capability not supported"}</p>
        <h3 id="approval-title">{heading}</h3>
      </div>
      <dl className="approval-fields">
        <FieldLine label="Requested action" value={approval.requestedAction} />
        <FieldLine label="Capability" value={approval.actionClass === "REVERSIBLE_WRITE" ? "Reversible code change (REVERSIBLE_WRITE)" : approval.capability} />
        <FieldLine label="Scope" value={projectName} />
        <FieldLine label="Reason" value={approval.reason} />
        <FieldLine label="Status" value={approval.state === "REQUESTED" ? "PENDING" : approval.state} />
        {decided ? <FieldLine label="Decided" value={`${approval.decidedBy ?? "UNKNOWN"} at ${approval.decidedAt ?? "UNKNOWN"}`} /> : null}
      </dl>
      <div className="approval-restrictions">
        <span>Explicit restrictions</span>
        <ul>
          {approval.restrictions.map((item) => <li key={item}>{item}</li>)}
        </ul>
      </div>
      <details className="technical-details">
        <summary>Technical details</summary>
        <dl>
          <FieldLine label="APP-ID" value={approval.id} mono />
          <FieldLine label="RUN-ID" value={approval.runId} mono />
          <FieldLine label="TRACE-ID" value={approval.traceId} mono />
          <FieldLine label="Policy decision" value={approval.policyDecision} mono />
        </dl>
      </details>
      {decided ? null : pending ? (
        <div className="approval-confirm" role="group" aria-label="Confirm action">
          <p>{actionCopy[pending].confirm}</p>
          <div className="approval-actions">
            <button type="button" className={pending === "APPROVE" ? "primary" : "danger"} disabled={Boolean(submitting)} onClick={() => submit(pending)}>
              {submitting === pending ? actionCopy[pending].busy : `Confirm ${actionCopy[pending].label}`}
            </button>
            <button type="button" disabled={Boolean(submitting)} onClick={() => setPending("")}>Keep reviewing</button>
          </div>
        </div>
      ) : (
        <div className="approval-actions">
          {actions.map((action) => (
            <button key={action} type="button" className={action === "APPROVE" ? "primary" : action === "REJECT" ? "danger" : ""} disabled={Boolean(submitting)} onClick={() => setPending(action)}>
              {actionCopy[action].label}
            </button>
          ))}
        </div>
      )}
      {!approvable && !decided ? <p className="approval-note">Approve is not offered: the current runtime only supports REVERSIBLE_WRITE on the selected project.</p> : null}
      <p className={`action-feedback ${feedback?.tone ?? ""}`} role="status" aria-live="polite">{feedback?.text ?? ""}</p>
    </section>
  );
}

export function MissionSummary({
  mission,
  understanding,
  contract,
  approval,
  headingLevel = 2,
}: Readonly<{
  mission: MissionControlResult["mission"];
  understanding: MissionControlResult["understanding"];
  contract: MissionControlResult["contract"];
  approval?: MissionApproval;
  headingLevel?: 1 | 2;
}>) {
  const Heading = headingLevel === 1 ? "h1" : "h2";
  const status = primaryStatus(mission.status, approval);
  return (
    <div className="mission-summary">
      <p className="ops-kicker">Current mission</p>
      <Heading className="mission-title">{understanding.title}</Heading>
      <div className={`mission-primary-status ${status.tone}`} role="status">
        <strong>{statusText(mission.status)}</strong>
        <span>{status.headline}</span>
        {status.next ? <small>Next action: {status.next}</small> : null}
      </div>
      <dl className="mission-facts">
        <FieldLine label="Project" value={understanding.project.name} />
        <FieldLine label="Mode" value={contract.resolvedMode} />
        <FieldLine label="Risk" value={`${understanding.risk} · ${understanding.riskCategory}`} />
      </dl>
      <p className="mission-risk-reason">{understanding.riskReason}</p>
      <details className="raw-request">
        <summary>View original request</summary>
        <p>{contract.commandText}</p>
      </details>
    </div>
  );
}

export function MissionTimeline({ stages }: Readonly<{ stages: readonly MissionStage[] }>) {
  return (
    <ol className="mission-timeline" aria-label="Mission progress">
      {stages.map((stage) => (
        <li key={stage.label}>
          <details className="timeline-step" open={stage.state === "WAITING_FOR_APPROVAL"}>
            <summary>
              <span className={`timeline-mark ${toneForStatus(stage.state)}`} aria-hidden="true">{stageSymbol(stage.state)}</span>
              <strong>{stage.label}</strong>
              <small>{stageText(stage.state)}</small>
            </summary>
            <p>{stage.summary}</p>
          </details>
        </li>
      ))}
    </ol>
  );
}

export function FinalResultPanel({ records, mission }: Readonly<{ records: readonly RecordDetail[]; mission: MissionControlResult["mission"] }>) {
  const evidence = records.filter((record) => record.type === "EVIDENCE" && record.runId === mission.runId);
  const field = (record: RecordDetail | undefined, label: string) => record?.fields.find((item) => item.label === label)?.value;
  const byType = (type: string) => evidence.find((record) => field(record, "Type") === type);
  const codeChange = byType("CODE_CHANGE");
  const buildTest = byType("BUILD_TEST");
  const changedRefs = (field(codeChange, "Refs") ?? "").split(",").map((item) => item.trim()).filter((item) => item.startsWith("FILE-"));
  const testRefs = (field(buildTest, "Refs") ?? "").split(",").map((item) => item.trim()).filter(Boolean);
  return (
    <section className="final-result" aria-label="Final result">
      <p className="ops-kicker">Final result</p>
      <strong className={mission.status === "VERIFIED" ? "green" : "red"}>{statusText(mission.status)}</strong>
      <dl>
        <FieldLine label="Problem found" value="NOT_REPORTED — the Phase 1 runtime does not report a diagnosed defect" />
        <FieldLine label="Files changed" value={changedRefs.length > 0 ? `${changedRefs.length} artifact ref (${changedRefs.join(", ")})` : "NOT_REPORTED"} />
        <FieldLine label="Tests" value={testRefs.length > 0 ? `${testRefs.join(", ")} — pass/fail counts NOT_MEASURED` : "NOT_REPORTED"} />
        <FieldLine label="Verification" value={mission.verifierResult} />
        <FieldLine label="Remaining risk" value="Production readiness is NOT_PROVEN." />
      </dl>
      <div className="mission-actions">
        {codeChange ? <Link href={`/evidence/${encodeURIComponent(codeChange.id)}`}>View Changes</Link> : null}
        <Link href="/ops/evidence">Evidence</Link>
        <Link href="/ops">Open Ops</Link>
      </div>
    </section>
  );
}

export function MissionIndicator({
  mission,
  approval,
  reviewHref = "#approval-card",
}: Readonly<{ mission: MissionControlResult["mission"]; approval?: MissionApproval; reviewHref?: string }>) {
  const needsReview = approval?.state === "REQUESTED";
  return (
    <div className={`mission-indicator ${needsReview ? "attention" : ""}`} role="status">
      <span className="mission-indicator-label">Mission:</span>
      <strong>{statusText(mission.status)}</strong>
      {needsReview ? (
        reviewHref.startsWith("#") ? <a href={reviewHref}>Review</a> : <Link href={reviewHref}>Review</Link>
      ) : (
        <Link href={`/runs/${encodeURIComponent(mission.runId)}`}>Open Mission</Link>
      )}
    </div>
  );
}

export function FieldLine({ label, value, mono = false }: Readonly<{ label: string; value: string; mono?: boolean }>) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{mono ? <code>{value}</code> : value}</dd>
    </div>
  );
}

function decidedHeading(state: MissionApproval["state"]): string | undefined {
  if (state === "GRANTED") return "Approved — BUNTY resumed the mission.";
  if (state === "DENIED") return "Rejected — no code was changed.";
  if (state === "CANCELLED") return "Mission cancelled — no code was changed.";
  if (state === "EXPIRED") return "Approval expired — no code was changed.";
  return undefined;
}

function primaryStatus(status: MissionControlResult["mission"]["status"], approval?: MissionApproval): { headline: string; next?: string; tone: string } {
  if (status === "WAITING_FOR_APPROVAL" && approval?.policyDecision === "BLOCKED_UNSUPPORTED_CAPABILITY") {
    return { headline: `No code has been changed. ${approval.capability} is not supported by this runtime.`, next: "Reject or cancel this mission.", tone: "orange" };
  }
  if (status === "WAITING_FOR_APPROVAL") {
    return { headline: "No code has been changed yet.", next: "Review and approve the requested local code modification.", tone: "orange" };
  }
  if (status === "VERIFIED") return { headline: "Mission executed after approval and passed verification.", tone: "green" };
  if (status === "CANCELLED" && approval?.state === "DENIED") return { headline: "Approval rejected. No code was changed.", tone: "red" };
  if (status === "CANCELLED") return { headline: "Mission cancelled before execution. No code was changed.", tone: "red" };
  if (status === "FAILED") return { headline: "Mission failed verification.", next: "Open Ops to inspect evidence.", tone: "red" };
  return { headline: "Mission is in progress.", tone: "blue" };
}

function stageSymbol(state: MissionStage["state"]): string {
  if (state === "PASSED") return "✓";
  if (state === "WAITING_FOR_APPROVAL" || state === "RUNNING") return "●";
  if (state === "FAILED") return "✕";
  return "○";
}

function stageText(state: MissionStage["state"]): string {
  if (state === "PASSED") return "Passed";
  if (state === "WAITING_FOR_APPROVAL") return "Waiting for you";
  if (state === "RUNNING") return "Running";
  if (state === "FAILED") return "Stopped";
  return "Not started";
}
