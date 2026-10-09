"use client";

import { useState } from "react";
import type { SelfDevStatus } from "./api/self-dev-status";
import { statusText, toneForStatus } from "./ui-format";

/** Read-only self-development surface (DEC-041). Every action stays a CLI command run by a human USR identity. */
export function SelfDevPanel({ status }: Readonly<{ status: SelfDevStatus }>) {
  const plane = status.controlPlane;
  const v2 = status.certifications.find((item) => item.tag === "bunty-autopilot-v2-stable");
  const awaitingGate = v2?.state !== "CERTIFIED_AT_HEAD";
  const gateCommand = status.commands[0];
  return (
    <section className="selfdev" id="self-dev" aria-label="Self-development">
      <div className={`selfdev-banner ${awaitingGate ? "orange" : "green"}`} role="status">
        <div>
          <span className="selfdev-kicker">{plane?.decision ?? "DEC-041"} · Autopilot V2</span>
          <strong>{awaitingGate ? "Control plane built and fully tested — waiting for your certification run" : "Autopilot V2 is certified at this exact HEAD"}</strong>
          <p>{awaitingGate ? "Nothing self-develops until the exact-HEAD gate passes. Run it from PowerShell with Cursor closed so Docker has at least 2 GB free." : "The certification covers only this commit. Any new commit is uncertified until a new decision and a new gate run."}</p>
        </div>
        {awaitingGate && gateCommand ? <CommandLine command={gateCommand.command} /> : null}
      </div>

      <div className="selfdev-tiles">
        <Tile label="Control plane" value={plane?.status ?? "UNKNOWN"} />
        <Tile label="Verification" value={plane?.verification ?? "UNKNOWN"} />
        <Tile label="Autopilot V2 stable" value={plane?.autopilotV2Stable ?? "NO"} tone={plane?.autopilotV2Stable === "YES" ? "green" : "orange"} />
        <Tile label="Docker attestation" value={plane?.dockerAttestation ?? "UNKNOWN"} />
        <Tile label="Self-dev operational" value={plane?.operational ?? "NO"} tone={plane?.operational === "YES" ? "green" : "orange"} />
        <Tile label="Auto-merge" value={plane?.autoMerge ? "ON" : "OFF — human merges"} tone={plane?.autoMerge ? "red" : "green"} />
        <Tile label="External project writes" value={plane?.externalWrites ? "ENABLED" : "DISABLED"} tone={plane?.externalWrites ? "red" : "green"} />
        <Tile label="Human gates" value="PRESERVED" tone="green" />
      </div>

      <div className="selfdev-grid">
        <article className="selfdev-card">
          <CardTitle title="Certification" meta={status.head ? `HEAD ${status.head.slice(0, 7)}` : "HEAD unknown"} />
          <ul className="selfdev-list">
            {status.certifications.map((item) => (
              <li key={item.tag}>
                <div>
                  <strong>{item.name}</strong>
                  <code>{item.tag}</code>
                  <small>{item.detail}</small>
                </div>
                <span className={`badge ${item.state === "CERTIFIED_AT_HEAD" ? "green" : item.state === "CERTIFIED_ELSEWHERE" ? "blue" : "orange"}`}>{statusText(item.state)}</span>
              </li>
            ))}
          </ul>
          <dl className="selfdev-facts">
            <div><dt>Frozen core files</dt><dd>{status.frozenFiles}</dd></div>
            <div><dt>Crash kill points certified</dt><dd>{status.killPoints.length}</dd></div>
          </dl>
          {status.killPoints.length > 0 ? (
            <div className="selfdev-chips" aria-label="Kill points">
              {status.killPoints.map((point) => <span key={point}>{statusText(point).toLowerCase()}</span>)}
            </div>
          ) : null}
        </article>

        <article className="selfdev-card">
          <CardTitle title="Current mission" meta={status.mission ? `${status.mission.capability} · ${status.mission.backlog}` : "none"} />
          {status.mission ? (
            <>
              <div className="selfdev-mission-head">
                <code>{status.mission.id}</code>
                <span className={`badge ${toneForStatus(status.mission.status)}`}>{statusText(status.mission.status)}</span>
              </div>
              <p className="selfdev-goal">{status.mission.goal}</p>
              <ol className="selfdev-slices">
                {status.mission.slices.map((slice) => (
                  <li key={slice.id}>
                    <span>SLICE-{String(slice.index).padStart(2, "0")}</span>
                    <code>{slice.workId ?? "no work order yet"}</code>
                    <span className={`badge ${toneForStatus(slice.workStatus)}`}>{statusText(slice.workStatus)}</span>
                  </li>
                ))}
              </ol>
              <dl className="selfdev-facts">
                <div><dt>Incidents</dt><dd>{status.mission.incidents}</dd></div>
                <div><dt>Superseded work orders</dt><dd>{status.mission.superseded}</dd></div>
              </dl>
              <div className="selfdev-next">
                <span>What the mission needs</span>
                <p>{status.mission.nextAction}</p>
              </div>
            </>
          ) : (
            <p className="selfdev-empty">No current mission.</p>
          )}
        </article>

        <article className="selfdev-card">
          <CardTitle title="Autopilot checkpoint" meta={status.autopilot?.updatedAt ? new Date(status.autopilot.updatedAt).toLocaleString() : "no checkpoint"} />
          {status.autopilot ? (
            <dl className="selfdev-facts stacked">
              <div><dt>Stage</dt><dd><span className={`badge ${toneForStatus(status.autopilot.stage)}`}>{statusText(status.autopilot.stage)}</span></dd></div>
              <div><dt>Work order</dt><dd><code>{status.autopilot.workId ?? "—"}</code></dd></div>
              <div><dt>Waiting on</dt><dd>{status.autopilot.gate ? statusText(status.autopilot.gate) : "nothing"}</dd></div>
            </dl>
          ) : (
            <p className="selfdev-empty">The autopilot has not run for this project.</p>
          )}
          <CardTitle title="Accepted, waiting for a human merge" meta={`${status.acceptedBranches.length}`} />
          {status.acceptedBranches.length > 0 ? (
            <ul className="selfdev-branches">{status.acceptedBranches.map((branch) => <li key={branch}><code>{branch}</code></li>)}</ul>
          ) : (
            <p className="selfdev-empty">None.</p>
          )}
        </article>

        <article className="selfdev-card">
          <CardTitle title="Work orders" meta={`${status.workOrders.length} linked`} />
          {status.workOrders.length > 0 ? (
            <ul className="selfdev-list">
              {status.workOrders.map((order) => (
                <li key={order.id}>
                  <div>
                    <code>{order.id}</code>
                    <small>{order.slice} · {order.role}</small>
                  </div>
                  <span className={`badge ${toneForStatus(order.status)}`}>{statusText(order.status)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="selfdev-empty">No work orders yet.</p>
          )}
        </article>

        <article className="selfdev-card wide">
          <CardTitle title="Human commands" meta="run in PowerShell · BUNTY never runs these itself" />
          <ul className="selfdev-commands">
            {status.commands.map((item) => (
              <li key={item.command}>
                <span>{item.label}</span>
                <CommandLine command={item.command} />
              </li>
            ))}
          </ul>
        </article>

        <article className="selfdev-card wide">
          <CardTitle title="Recent decisions" meta="docs/roadmap/BUNTY_DECISION_LOG.md" />
          <ul className="selfdev-decisions">
            {status.decisions.map((decision) => (
              <li key={decision.id}>
                <code>{decision.id}</code>
                <span>{decision.title}</span>
              </li>
            ))}
          </ul>
        </article>
      </div>
    </section>
  );
}

function Tile({ label, value, tone }: Readonly<{ label: string; value: string; tone?: string }>) {
  return (
    <div className={`status-tile ${tone ?? toneForStatus(value)}`}>
      <span>{label}</span>
      <strong>{statusText(value)}</strong>
    </div>
  );
}

function CardTitle({ title, meta }: Readonly<{ title: string; meta: string }>) {
  return (
    <div className="section-title">
      <h2>{title}</h2>
      <span>{meta}</span>
    </div>
  );
}

function CommandLine({ command }: Readonly<{ command: string }>) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className="selfdev-command">
      <code>{command}</code>
      <button type="button" onClick={copy} aria-label={`Copy: ${command}`}>{copied ? "Copied" : "Copy"}</button>
    </div>
  );
}
