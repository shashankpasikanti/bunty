import { ATTESTATION_SCHEMA, type AttestationCheck, type SandboxIdentity } from "./baseline-attestation.js";

/**
 * Exact-HEAD attestation reuse for a certification gate (DEC-043, V3 baseline revision 2). Reuse is a fallback only: the gate
 * attests fresh first, and only a resource block of that fresh attestation may fall back to an existing one. An existing
 * attestation is reused only when every piece of compatibility evidence is present and matches; anything missing or
 * different means no reuse. A missing, invalid, stale, partial or failed attestation is never a pass.
 */
export type AttestationReuseDecision =
  | {
      readonly reuse: true;
      readonly attestationId: string;
      readonly revision: string;
      readonly integrity: string;
      readonly ageMs: number;
      readonly reason: string;
    }
  | { readonly reuse: false; readonly reason: string };

export interface AttestationReuseContext {
  /** The resolved commit S the gate certifies. */
  readonly revision: string;
  /** `git rev-parse S^{tree}` read by the gate itself; it covers the test manifest and the baseline (policy) files. */
  readonly treeSha: string;
  /** Tests counted by this gate run's own full regression of S. */
  readonly expectedTests: number;
  /** The Docker sandbox identity the gate would attest with now. */
  readonly identity: SandboxIdentity;
  readonly gateStartedAt: string;
  readonly now: string;
}

export function attestationReuseDecision(check: AttestationCheck, context: AttestationReuseContext): AttestationReuseDecision {
  const fresh = (reason: string): AttestationReuseDecision => ({ reuse: false, reason });
  const unavailable = (what: string) => fresh(`compatibility evidence unavailable: ${what}`);
  const attestation = check.attestation;
  if (!attestation) return fresh(check.issues[0]?.detail ?? "no attestation exists for this revision");
  if (!check.valid || check.issues.length > 0) return fresh(`the existing attestation failed verification: ${check.issues.map((issue) => issue.code).join(", ") || "invalid"}`);
  if (!/^[0-9a-f]{40}$/.test(context.revision)) return unavailable("the certified revision is not a resolved commit");
  if (attestation.revision !== context.revision) return fresh(`the existing attestation is for ${attestation.revision}, not ${context.revision}`);
  if (!check.facts) return unavailable("revision facts");
  if (attestation.schema !== ATTESTATION_SCHEMA) return fresh(`attestation schema ${String(attestation.schema)} is not ${ATTESTATION_SCHEMA}`);
  if (!/^[0-9a-f]{40}$/.test(context.treeSha)) return unavailable("the tree of the certified revision");
  if (attestation.treeSha !== context.treeSha || check.facts.treeSha !== context.treeSha) return fresh(`the attested tree ${attestation.treeSha} is not the tree ${context.treeSha} of ${context.revision}`);
  if (!/^[0-9a-f]{64}$/.test(attestation.manifestSha256 ?? "")) return unavailable("the attested test manifest hash");
  if (attestation.packageJsonSha256 !== check.facts.packageJsonSha256 || attestation.packageLockSha256 !== check.facts.packageLockSha256) return fresh("the attested package files differ");
  if (attestation.status !== "PASS" || attestation.failures.length > 0) return fresh(`the existing attestation did not pass (${attestation.status})`);
  if (attestation.totals.fail !== 0 || attestation.totals.tests <= 0 || attestation.totals.shards !== attestation.shards.length) return fresh("the existing attestation totals are incomplete or record failures");
  if (!Number.isInteger(context.expectedTests) || context.expectedTests <= 0) return unavailable("the expected test count");
  if (attestation.totals.tests !== context.expectedTests) return fresh(`the attestation ran ${attestation.totals.tests} tests, this gate counted ${context.expectedTests}`);
  const sandbox = attestation.sandbox;
  if (!sandbox.imageId?.startsWith("sha256:") || !context.identity.imageId) return unavailable("the Docker image digest");
  if (sandbox.isolation !== "DOCKER_SANDBOX" || sandbox.isolation !== context.identity.isolation || sandbox.imageId !== context.identity.imageId || sandbox.nodeVersion !== context.identity.nodeVersion) return fresh("the attested Docker sandbox differs from the current one");
  if (!attestation.preflight) return unavailable("the attestation resource preflight");
  if (attestation.preflight.status !== "OK") return fresh("the existing attestation ran without a passing resource preflight");
  const finished = Date.parse(attestation.finishedAt);
  const started = Date.parse(context.gateStartedAt);
  const now = Date.parse(context.now);
  if (!Number.isFinite(finished) || !Number.isFinite(started) || !Number.isFinite(now)) return unavailable("the attestation or gate time");
  if (finished >= started || finished > now) return fresh("the existing attestation did not finish before this gate started");
  return {
    reuse: true,
    attestationId: attestation.attestationId,
    revision: attestation.revision,
    integrity: `VERIFIED: body sha256 ${attestation.bodySha256}, ATTESTED ledger entry, schema ${attestation.schema}, tree ${attestation.treeSha}, manifest ${attestation.manifestSha256}, package files, ${attestation.totals.tests} tests in ${attestation.totals.shards} shards, ${sandbox.isolation} image ${sandbox.imageId}, node ${sandbox.nodeVersion}, preflight OK`,
    ageMs: now - finished,
    reason: `The fresh attestation was resource-blocked and a verified exact-HEAD Docker attestation of ${context.revision} exists with matching compatibility evidence (${attestation.totals.shards} shards, ${attestation.totals.tests} tests, 0 failing).`,
  };
}

export type AttestationResult = "PASS" | "PASS_REUSED" | "FAIL";

export interface AttestationOutcome {
  readonly result: AttestationResult;
  readonly mode: "FRESH" | "REUSED_EXACT_HEAD";
  readonly safeReuseAllowed: boolean;
  readonly reason: string;
}

/**
 * The gate's attestation result. FRESH comes first; reuse is reachable only when the fresh attestation was refused for
 * resources (a blocked preflight, or attest exit 3 meaning it never started). A fresh attestation that ran and failed or
 * produced invalid evidence is FAIL and is never replaced by an older attestation.
 */
export function attestationOutcome(input: {
  readonly preflightStatus: "OK" | "ENVIRONMENT_RESOURCE_BLOCKED";
  readonly freshExit?: number | null;
  readonly freshValid?: boolean;
  readonly reuse?: AttestationReuseDecision;
}): AttestationOutcome {
  const resourceBlocked = input.preflightStatus !== "OK" || input.freshExit === 3;
  if (!resourceBlocked) {
    const passed = input.freshExit === 0 && input.freshValid === true;
    return { result: passed ? "PASS" : "FAIL", mode: "FRESH", safeReuseAllowed: false, reason: passed ? "fresh attestation passed" : `fresh attestation ran and did not pass (exit ${String(input.freshExit)}, valid ${String(input.freshValid)})` };
  }
  if (input.reuse?.reuse === true) return { result: "PASS_REUSED", mode: "REUSED_EXACT_HEAD", safeReuseAllowed: true, reason: input.reuse.reason };
  return { result: "FAIL", mode: "FRESH", safeReuseAllowed: false, reason: `fresh attestation resource-blocked; reuse refused: ${input.reuse?.reason ?? "not evaluated"}` };
}
