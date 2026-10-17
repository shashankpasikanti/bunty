"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type {
  MissionApproval,
  MissionControlResult,
  MissionEvent,
  MissionStage,
  RecordDetail,
} from "../../../packages/ui/src/index";
import { isTerminalStatus, statusText, toneForStatus } from "./ui-format";

export interface MissionApiResponse {
  readonly status: "ACCEPTED" | "UPDATED";
  readonly contract: MissionControlResult["contract"];
  readonly mission: MissionControlResult["mission"];
  readonly understanding: MissionControlResult["understanding"];
  readonly currentApproval?: MissionApproval;
  readonly stages: readonly MissionStage[];
  readonly events: readonly MissionEvent[];
  readonly records: readonly RecordDetail[];
  readonly execution?: MissionControlResult["execution"];
}

export function MissionLiveUpdates({ runId, status }: Readonly<{ runId: string; status: string }>) {
  const router = useRouter();
  const [stage, setStage] = useState("");
  const lastCount = useRef(-1);
  useEffect(() => {
    if (status !== "EXECUTING") return undefined;
    const source = new EventSource(`/api/missions/${encodeURIComponent(runId)}/events`);
    source.addEventListener("MISSION_STATUS", (message) => {
      const payload = JSON.parse((message as MessageEvent<string>).data) as { status: string; currentStage: string; eventCount: number; terminal: boolean };
      setStage(payload.currentStage);
      if (payload.eventCount !== lastCount.current || payload.terminal) {
        lastCount.current = payload.eventCount;
        router.refresh();
      }
      if (payload.terminal) source.close();
    });
    source.onerror = () => source.close();
    return () => source.close();
  }, [runId, status, router]);
  if (status !== "EXECUTING") return null;
  return (
    <p className="stream-note live" role="status" aria-live="polite">
      <span className="status-dot blue" aria-hidden="true" /> Live: {stage || "Starting executor"} — updates stream from the BUNTY runtime.
    </p>
  );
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
  const status = primaryStatus(mission.status, approval, understanding.missionFlow);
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
        <FieldLine label="Run" value={mission.runId} mono />
        <FieldLine label="Project" value={understanding.project.name} />
        <FieldLine label="Mode" value={contract.resolvedMode} />
        {understanding.missionType ? <FieldLine label="Mission type" value={understanding.missionType.replaceAll("_", " ")} /> : null}
        <FieldLine label="Risk" value={`${understanding.risk} · ${understanding.riskCategory}`} />
      </dl>
      <p className="mission-risk-reason">{understanding.riskReason}</p>
      {understanding.clarification ? <p className="mission-risk-reason">Needs clarification: {understanding.clarification}</p> : null}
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
          <details className="timeline-step" open={stage.state === "WAITING_FOR_APPROVAL" || stage.state === "RUNNING"}>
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

export function FinalResultPanel({ mission, execution }: Readonly<{ records?: readonly RecordDetail[]; mission: MissionControlResult["mission"]; execution?: MissionControlResult["execution"] }>) {
  const result = execution?.result;
  if (!result) {
    return (
      <section className="final-result" aria-label="Final result" data-outcome={mission.status}>
        <p className="ops-kicker">Final result</p>
        <strong className={toneForStatus(mission.status)}>{statusText(mission.status)}</strong>
        <dl>
          <FieldLine label="Problem found" value={mission.status === "NEEDS_CLARIFICATION" ? "No code was changed — clarification is required before approval." : execution?.recovery ? "NOT_DETERMINED — the run was interrupted" : "NOT_REPORTED — real code execution is not implemented for this project"} />
          <FieldLine label="Files changed" value="None — no code was changed" />
          <FieldLine label="Tests" value="NOT_RUN" />
          <FieldLine label="Verification" value={`${mission.verifierResult} · mission outcome verified: ${mission.missionOutcomeVerified ? "YES" : "NO"}`} />
          <FieldLine label="Remaining risk" value={execution?.recovery ?? "The requested defect fix was not attempted."} />
        </dl>
        <div className="mission-actions">
          <Link href="/ops/evidence">Evidence</Link>
          <Link href="/ops">Open Ops</Link>
        </div>
      </section>
    );
  }
  const patch = result.evidence.find((item) => item.type === "CODE_CHANGE");
  const tokens = result.budget.inputTokens !== undefined || result.budget.outputTokens !== undefined ? `${result.budget.inputTokens ?? "?"} in / ${result.budget.outputTokens ?? "?"} out tokens` : "tokens NOT_REPORTED";
  return (
    <section className="final-result" aria-label="Final result" data-outcome={mission.status}>
      <p className="ops-kicker">Final result</p>
      <strong className={toneForStatus(mission.status)}>{statusText(mission.status)}</strong>
      <dl>
        <FieldLine label="Mission outcome verified" value={mission.missionOutcomeVerified ? `YES — independent verifier confirmed the ${result.verifier?.claim === "FEATURE_IMPLEMENTED" ? "change" : "fix"}` : "NO"} />
        {result.classification ? <FieldLine label="Mission type" value={`${result.classification.type.replaceAll("_", " ")} · confidence ${result.classification.confidence.toFixed(2)}`} /> : null}
        {result.history && result.history.relation !== "NEW" ? <FieldLine label="Related mission" value={`${result.history.relation}${result.history.priorRunId ? ` of ${result.history.priorRunId}` : ""} — ${result.history.explanation}`} /> : null}
        <FieldLine label={result.classification?.flow === "BOUNDED_CHANGE" ? "Change summary" : "Problem found"} value={result.plan?.summary ?? result.problemFound} />
        {result.classification?.flow === "BOUNDED_CHANGE" ? null : (
          <FieldLine label="Root cause" value={result.rootCause ? `${result.rootCause.summary} (${result.rootCause.status.replaceAll("_", " ").toLowerCase()}, confidence ${result.rootCause.confidence.toFixed(2)})` : "None — no root-cause analysis was needed or reached"} />
        )}
        {result.acceptanceCriteria && result.acceptanceCriteria.length > 0 ? (
          <div>
            <dt>Acceptance criteria</dt>
            <dd>
              <ul className="result-list">
                {result.acceptanceCriteria.map((criterion) => (
                  <li key={criterion.id}><code>{criterion.id}</code> {criterion.status.replaceAll("_", " ")} — {criterion.description}{criterion.evidence ? ` (${criterion.evidence})` : ""}</li>
                ))}
              </ul>
            </dd>
          </div>
        ) : null}
        {result.tasks && result.tasks.length > 0 ? (
          <div>
            <dt>Tasks</dt>
            <dd>
              <ul className="result-list">
                {result.tasks.map((task) => (
                  <li key={task.id}>{task.title}: {task.status.replaceAll("_", " ")}</li>
                ))}
              </ul>
            </dd>
          </div>
        ) : null}
        {result.changeBudget ? (
          <FieldLine
            label="Change budget"
            value={`${result.changeBudget.actualFiles} of ${result.changeBudget.maxFiles} files, ${result.changeBudget.actualChangedLines} of ${result.changeBudget.maxChangedLines} lines · ${result.changeBudget.repairAttempts} repair attempt(s) · ${result.changeBudget.rejectedCandidates} rejected candidate(s)${result.changeBudget.stopReason ? ` · stopped: ${result.changeBudget.stopReason}` : ""}`}
          />
        ) : null}
        {result.errors && result.errors.length > 0 ? (
          <div>
            <dt>Errors tracked</dt>
            <dd>
              <ul className="result-list">
                {result.errors.map((error) => (
                  <li key={error.id}><code>{error.id}</code> {error.status.replaceAll("_", " ")} — {error.symptom}{error.introducedByCurrentPatch ? " (introduced by this patch)" : ""}{error.duplicateOf ? ` · seen before as ${error.duplicateOf}` : ""}</li>
                ))}
              </ul>
            </dd>
          </div>
        ) : null}
        <div>
          <dt>Files changed</dt>
          <dd>
            {result.filesChanged.length === 0 ? "None — no code was changed" : (
              <ul className="result-list">
                {result.filesChanged.map((file) => (
                  <li key={file.fileId}><Link href={`/files/${encodeURIComponent(file.fileId)}`}><code>{file.path}</code></Link> +{file.additions}/−{file.deletions}</li>
                ))}
              </ul>
            )}
          </dd>
        </div>
        <div>
          <dt>Tests</dt>
          <dd>
            {result.testsRun.length === 0 && !result.reproduction ? "NOT_RUN" : (
              <ul className="result-list">
                {[...(result.reproduction ? [result.reproduction] : []), ...result.testsRun].map((test) => (
                  <li key={test.testId}>
                    <Link href={`/evidence/${encodeURIComponent(test.testId)}`}>{test.label}</Link>: exit {test.exitCode ?? "none"}{test.timedOut ? " (timed out)" : ""} · {test.tests ?? "?"} tests, {test.pass ?? "?"} pass, {test.fail ?? "?"} fail · {test.durationMs} ms
                  </li>
                ))}
              </ul>
            )}
          </dd>
        </div>
        <div>
          <dt>Verification</dt>
          <dd>
            {result.verifier ? <><Link href={`/evidence/${encodeURIComponent(result.verifier.evidenceId)}`}>{result.verifier.verdict}</Link> ({result.verifier.claim.replaceAll("_", " ").toLowerCase()})</> : "NOT_RUN"}
          </dd>
        </div>
        <div>
          <dt>Remaining risk</dt>
          <dd>
            <ul className="result-list">{result.remainingRisk.map((risk) => <li key={risk}>{risk}</li>)}</ul>
          </dd>
        </div>
        <FieldLine label="Model & budget" value={`${result.model ? `${result.model.provider}/${result.model.model}` : "no model call"} · ${result.budget.modelCalls} call(s) · ${tokens} · cost ${result.budget.costUsd === undefined ? "NOT_REPORTED" : `$${result.budget.costUsd.toFixed(4)}`}`} />
        {result.workspace ? <FieldLine label="Isolated branch" value={result.workspace.branch} /> : null}
        {result.error ? <FieldLine label="Stopped because" value={result.error} /> : null}
      </dl>
      <div className="mission-actions">
        {patch ? <Link href={`/evidence/${encodeURIComponent(patch.id)}`}>View Changes</Link> : null}
        <Link href="/ops/evidence">Evidence</Link>
        <Link href="/ops">Open Ops</Link>
      </div>
    </section>
  );
}

export function isMissionFinished(status: string): boolean {
  return isTerminalStatus(status);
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

function primaryStatus(status: MissionControlResult["mission"]["status"], approval?: MissionApproval, flow?: MissionControlResult["understanding"]["missionFlow"]): { headline: string; next?: string; tone: string } {
  const bounded = flow === "BOUNDED_CHANGE";
  if (status === "VERIFIED" && bounded) return { headline: "Change implemented in an isolated worktree; every acceptance criterion was independently verified.", next: "Review the change before merging it.", tone: "green" };
  if (status === "PARTIAL" && bounded) return { headline: "The change works, but the full regression was not clean.", next: "Review the worktree and evidence.", tone: "orange" };
  if (status === "FAILED" && bounded) return { headline: "Mission failed; the change was not verified and was reverted where possible.", next: "Open Ops to inspect evidence.", tone: "red" };
  if (status === "NEEDS_CLARIFICATION") return { headline: "The request is too vague to change code safely. No code was changed.", next: "Resubmit with one concrete target and the result you expect.", tone: "orange" };
  if (status === "DUPLICATE") return { headline: "This exact change was already verified on the same code. Nothing was redone.", next: "Open the prior mission, or ask for a correction or reopen.", tone: "blue" };
  if (status === "WAITING_FOR_APPROVAL" && approval?.policyDecision === "BLOCKED_UNSUPPORTED_CAPABILITY") {
    return { headline: `No code has been changed. ${approval.capability} is not supported by this runtime.`, next: "Reject or cancel this mission.", tone: "orange" };
  }
  if (status === "WAITING_FOR_APPROVAL") {
    return { headline: "No code has been changed yet.", next: "Review and approve the requested local code modification.", tone: "orange" };
  }
  if (status === "VERIFIED") return { headline: "Defect fixed in an isolated worktree and independently verified.", next: "Review the change before merging it.", tone: "green" };
  if (status === "EXECUTING") return { headline: "BUNTY is working in an isolated Git worktree. Your project's main branch is untouched.", tone: "blue" };
  if (status === "NO_DEFECT_FOUND") return { headline: "No reproducible defect found. No code was changed.", tone: "green" };
  if (status === "PARTIAL") return { headline: "The original failure is fixed, but the full regression did not pass.", next: "Review the worktree and evidence.", tone: "orange" };
  if (status === "BUDGET_EXHAUSTED") return { headline: "Stopped safely at the mission budget. Evidence is preserved.", next: "Review the evidence or resubmit.", tone: "orange" };
  if (status === "REQUIRES_REVIEW") return { headline: "The result could not be verified automatically.", next: "Review the worktree and evidence.", tone: "orange" };
  if (status === "INTERRUPTED") return { headline: "The run was interrupted before any code was changed.", next: "Resubmit the mission.", tone: "orange" };
  if (status === "EXECUTION_NOT_IMPLEMENTED") return { headline: "Approved, but real code execution is not implemented for this project. No code was changed.", tone: "orange" };
  if (status === "CANCELLED" && approval?.state === "DENIED") return { headline: "Approval rejected. No code was changed.", tone: "red" };
  if (status === "CANCELLED") return { headline: "Mission cancelled before execution. No code was changed.", tone: "red" };
  if (status === "FAILED") return { headline: "Mission failed; the fix was not verified.", next: "Open Ops to inspect evidence.", tone: "red" };
  return { headline: "Mission is in progress.", tone: "blue" };
}

function stageSymbol(state: MissionStage["state"]): string {
  if (state === "PASSED") return "✓";
  if (state === "WAITING_FOR_APPROVAL" || state === "RUNNING") return "●";
  if (state === "FAILED") return "✕";
  if (state === "SKIPPED") return "–";
  return "○";
}

function stageText(state: MissionStage["state"]): string {
  if (state === "PASSED") return "Passed";
  if (state === "WAITING_FOR_APPROVAL") return "Waiting for you";
  if (state === "RUNNING") return "Running";
  if (state === "FAILED") return "Stopped";
  if (state === "SKIPPED") return "Skipped";
  return "Not started";
}
