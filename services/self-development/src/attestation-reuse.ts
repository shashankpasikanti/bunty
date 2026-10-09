import type { AttestationCheck } from "./baseline-attestation.js";

/**
 * Exact-HEAD attestation reuse for a certification gate (DEC-043, V3 baseline revision 2). An attestation produced before
 * the gate started is reused only when verifyAttestation found no issue (body hash, ledger entry, revision, tree, test
 * manifest, package files, Docker image and Node version) and it passed every shard of exactly the certified commit.
 * Anything else is a fresh attestation; a missing, invalid, stale, partial or failed attestation is never a pass.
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

export function attestationReuseDecision(check: AttestationCheck, options: { readonly revision: string; readonly gateStartedAt: string; readonly now: string }): AttestationReuseDecision {
  const fresh = (reason: string): AttestationReuseDecision => ({ reuse: false, reason });
  const attestation = check.attestation;
  if (!attestation) return fresh(check.issues[0]?.detail ?? "no attestation exists for this revision");
  if (!check.valid || check.issues.length > 0) return fresh(`the existing attestation failed verification: ${check.issues.map((issue) => issue.code).join(", ") || "invalid"}`);
  if (!/^[0-9a-f]{40}$/.test(options.revision) || attestation.revision !== options.revision) return fresh(`the existing attestation is for ${attestation.revision}, not ${options.revision}`);
  if (attestation.status !== "PASS" || attestation.failures.length > 0) return fresh(`the existing attestation did not pass (${attestation.status})`);
  if (attestation.totals.fail !== 0 || attestation.totals.tests <= 0 || attestation.totals.shards !== attestation.shards.length) return fresh("the existing attestation totals are incomplete or record failures");
  const finished = Date.parse(attestation.finishedAt);
  const started = Date.parse(options.gateStartedAt);
  const now = Date.parse(options.now);
  if (!Number.isFinite(finished) || !Number.isFinite(started) || !Number.isFinite(now) || finished >= started || finished > now) return fresh("the existing attestation did not finish before this gate started");
  return {
    reuse: true,
    attestationId: attestation.attestationId,
    revision: attestation.revision,
    integrity: `VERIFIED: body sha256 ${attestation.bodySha256}, ATTESTED ledger entry, tree ${attestation.treeSha}, manifest, package files, ${attestation.sandbox.isolation} image ${attestation.sandbox.imageId ?? "unknown"}, node ${attestation.sandbox.nodeVersion}`,
    ageMs: now - finished,
    reason: `A valid exact-HEAD Docker attestation already exists for ${options.revision} (${attestation.totals.shards} shards, ${attestation.totals.tests} tests, 0 failing); its evidence is reused instead of attesting again.`,
  };
}
