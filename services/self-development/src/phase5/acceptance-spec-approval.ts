import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { BuntyId } from "../../../../packages/contracts/src/ids.js";
import { writeFileAtomicSync } from "../atomic-file.js";
import { ACCEPTANCE_SPECS_PATH, acceptanceReadinessForSpec, proposeAcceptanceSpecDraft, type AcceptanceSpec } from "./acceptance-spec-readiness.js";
import { CANONICAL_REGISTRY_PATHS, loadCanonicalRegistries, missionFromCandidate, selectNextMission } from "./continue-controller.js";
import { humanCommand } from "./human-actions.js";
import { phase5Dir } from "./incident-registry.js";

export interface AcceptanceSpecDraftFile {
  readonly SCHEMA: 1;
  readonly KIND: "ACCEPTANCE_SPEC_DRAFT_PROPOSAL";
  readonly STATUS: "DRAFT_HUMAN_REVIEW_REQUIRED";
  readonly CAPABILITY_ID: string;
  readonly BACKLOG_ID: string;
  readonly MISSION_ID: string;
  readonly TARGET: typeof ACCEPTANCE_SPECS_PATH;
  readonly HUMAN_DECISION: { readonly APPROVE: string; readonly REJECT: string };
  readonly MODEL_CALLS: 0;
  readonly SOURCES: readonly string[];
  readonly SPEC: AcceptanceSpec;
  readonly VALIDATION?: { readonly specSha256?: string | null };
}

export type AcceptanceSpecApplyResult =
  | { readonly status: "APPLIED"; readonly capabilityId: string; readonly specCount: number; readonly auditPath: string }
  | { readonly status: "REJECTED"; readonly capabilityId: string; readonly auditPath: string }
  | { readonly status: "REFUSED"; readonly code: "PROPOSAL_INVALID" | "PROPOSAL_STALE" | "SPEC_ALREADY_EXISTS" | "REGISTRY_REFUSED"; readonly issues: readonly string[] };

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function decisionAuditPath(root: string, projectId: BuntyId<"PRJ">): string {
  return join(phase5Dir(root, projectId), "acceptance-spec-decisions.jsonl");
}

function appendDecision(root: string, projectId: BuntyId<"PRJ">, record: unknown): string {
  const path = decisionAuditPath(root, projectId);
  mkdirSync(phase5Dir(root, projectId), { recursive: true });
  appendFileSync(path, `${JSON.stringify(record)}\n`);
  return path;
}

function readProposal(path: string): AcceptanceSpecDraftFile {
  return JSON.parse(readFileSync(path, "utf8")) as AcceptanceSpecDraftFile;
}

function validateProposal(proposal: AcceptanceSpecDraftFile): string[] {
  const issues: string[] = [];
  if (proposal.SCHEMA !== 1) issues.push("SCHEMA must be 1.");
  if (proposal.KIND !== "ACCEPTANCE_SPEC_DRAFT_PROPOSAL") issues.push("KIND must be ACCEPTANCE_SPEC_DRAFT_PROPOSAL.");
  if (proposal.STATUS !== "DRAFT_HUMAN_REVIEW_REQUIRED") issues.push("STATUS must be DRAFT_HUMAN_REVIEW_REQUIRED.");
  if (proposal.TARGET !== ACCEPTANCE_SPECS_PATH) issues.push(`TARGET must be ${ACCEPTANCE_SPECS_PATH}.`);
  if (proposal.MODEL_CALLS !== 0) issues.push("MODEL_CALLS must be 0.");
  if (proposal.SPEC?.CAPABILITY_ID !== proposal.CAPABILITY_ID) issues.push(`SPEC.CAPABILITY_ID ${proposal.SPEC?.CAPABILITY_ID ?? "(missing)"} does not match proposal ${proposal.CAPABILITY_ID}.`);
  if (proposal.SPEC?.BACKLOG_ID !== proposal.BACKLOG_ID) issues.push(`SPEC.BACKLOG_ID ${proposal.SPEC?.BACKLOG_ID ?? "(missing)"} does not match proposal ${proposal.BACKLOG_ID}.`);
  if (!Array.isArray(proposal.SPEC?.CRITERIA) || proposal.SPEC.CRITERIA.length === 0) issues.push("SPEC.CRITERIA must be non-empty.");
  return issues;
}

export function applyAcceptanceSpecProposal(input: { readonly root: string; readonly projectId: BuntyId<"PRJ">; readonly proposalPath: string; readonly decision: "APPROVE" | "REJECT"; readonly actor: string; readonly reason?: string; readonly now?: () => string }): AcceptanceSpecApplyResult {
  if (!/^USR-[A-Z0-9]{10,}$/.test(input.actor)) return { status: "REFUSED", code: "PROPOSAL_INVALID", issues: ["A human USR identity is required."] };
  let proposal: AcceptanceSpecDraftFile;
  try {
    proposal = readProposal(input.proposalPath);
  } catch (error) {
    return { status: "REFUSED", code: "PROPOSAL_INVALID", issues: [`Proposal cannot be read as JSON: ${(error as Error).message}`] };
  }
  const proposalIssues = validateProposal(proposal);
  if (proposalIssues.length > 0) return { status: "REFUSED", code: "PROPOSAL_INVALID", issues: proposalIssues };
  const at = input.now?.() ?? new Date().toISOString();
  const audit = (record: Record<string, unknown>) => appendDecision(input.root, input.projectId, { SCHEMA: 1, KIND: "ACCEPTANCE_SPEC_DECISION", AT: at, ACTOR: input.actor, PROPOSAL: input.proposalPath, CAPABILITY_ID: proposal.CAPABILITY_ID, DECISION: input.decision, ...record });
  if (input.decision === "REJECT") return { status: "REJECTED", capabilityId: proposal.CAPABILITY_ID, auditPath: audit({ REASON: input.reason ?? "" }) };

  let registries;
  try {
    registries = loadCanonicalRegistries(input.root);
  } catch (error) {
    return { status: "REFUSED", code: "REGISTRY_REFUSED", issues: [(error as Error).message] };
  }
  const selection = selectNextMission(registries, { root: input.root, projectId: input.projectId });
  if (selection.kind !== "SELECTED" || selection.candidate.capability.CAPABILITY_ID !== proposal.CAPABILITY_ID || selection.candidate.backlog.ID !== proposal.BACKLOG_ID) {
    return { status: "REFUSED", code: "PROPOSAL_STALE", issues: [`Current strategic selection is ${selection.kind === "SELECTED" ? `${selection.candidate.capability.CAPABILITY_ID}/${selection.candidate.backlog.ID}` : selection.kind}, not ${proposal.CAPABILITY_ID}/${proposal.BACKLOG_ID}.`] };
  }
  const mission = missionFromCandidate(selection.candidate, selection.whySelected, registries, at);
  if (mission.MISSION_ID !== proposal.MISSION_ID) return { status: "REFUSED", code: "PROPOSAL_STALE", issues: [`Mission identity changed: ${proposal.MISSION_ID} -> ${mission.MISSION_ID}.`] };
  const redrafted = proposeAcceptanceSpecDraft(input.root, mission, registries, { canonicalRegistryPaths: Object.values(CANONICAL_REGISTRY_PATHS) });
  if (redrafted.kind !== "DRAFT") return { status: "REFUSED", code: "PROPOSAL_STALE", issues: redrafted.missing };
  if (!same(redrafted.spec, proposal.SPEC)) return { status: "REFUSED", code: "PROPOSAL_STALE", issues: ["Canonical sources now produce a different acceptance SPEC than the reviewed proposal."] };
  const readiness = acceptanceReadinessForSpec(input.root, mission, registries, { canonicalRegistryPaths: Object.values(CANONICAL_REGISTRY_PATHS) }, proposal.SPEC);
  if (!readiness.ready) return { status: "REFUSED", code: "PROPOSAL_INVALID", issues: readiness.missing };

  const path = join(input.root, ACCEPTANCE_SPECS_PATH);
  const document = JSON.parse(readFileSync(path, "utf8")) as { specs?: AcceptanceSpec[] };
  const specs = Array.isArray(document.specs) ? document.specs : [];
  if (specs.some((spec) => spec.CAPABILITY_ID === proposal.CAPABILITY_ID)) return { status: "REFUSED", code: "SPEC_ALREADY_EXISTS", issues: [`${proposal.CAPABILITY_ID} already has a committed acceptance spec; apply never overwrites it.`] };
  const next = { ...document, specs: [...specs, proposal.SPEC] };
  writeFileAtomicSync(path, `${JSON.stringify(next, null, 2)}\n`);
  const auditPath = audit({ RESULT: "APPLIED", SPEC: proposal.SPEC, NEXT_ACTION: humanCommand("CONTINUE") });
  return { status: "APPLIED", capabilityId: proposal.CAPABILITY_ID, specCount: next.specs.length, auditPath };
}
