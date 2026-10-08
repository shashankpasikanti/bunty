import { createBuntyId, type BuntyId } from "../../../packages/contracts/src/ids.js";
import { stableEvidenceHash } from "../../../packages/evidence/src/index.js";
import { isTestFile, type EngineeringProject } from "../../engineering-executor/src/index.js";
import { acceptanceContractIssues, acceptanceMode, classifyCriterion, describeAcceptanceFailures, scopeEvidence } from "./acceptance-evidence.js";
import type { ChangePackage } from "./change-package.js";
import type { BoundaryResult } from "./protected-boundary.js";
import type { RepositoryIndex } from "./repo-index.js";
import type { VerificationResult } from "./verification.js";
import type { WorkOrder } from "./work-order.js";

export type ReviewVerdict = "PASS" | "CHANGES_REQUIRED" | "REJECT";

export interface ReviewCheck {
  readonly id: "SCOPE" | "PROHIBITED_SCOPE" | "MAX_FILES" | "BOUNDARY" | "CRITERIA_COVERAGE" | "ACCEPTANCE_EVIDENCE" | "VERIFICATION" | "FULL_REGRESSION" | "TEST_INTEGRITY" | "SUSPICIOUS_TEST_EDITS" | "DUPLICATE_ARCHITECTURE" | "COMPLEXITY";
  readonly passed: boolean;
  /** The verdict this check forces when it fails. */
  readonly onFail: Exclude<ReviewVerdict, "PASS">;
  readonly detail: string;
}

export interface ChangeReview {
  readonly REVIEW_ID: BuntyId<"REV">;
  readonly WORK_ID: BuntyId<"WORK">;
  readonly PATCH_ID: BuntyId<"PATCH">;
  readonly TEST_RUN_ID?: BuntyId<"TRUN">;
  readonly verdict: ReviewVerdict;
  readonly checks: readonly ReviewCheck[];
}

export interface PatchLines {
  readonly added: readonly string[];
  readonly removed: readonly string[];
}

export function patchLinesByFile(patch: string): ReadonlyMap<string, PatchLines> {
  const files = new Map<string, { added: string[]; removed: string[] }>();
  let current: { added: string[]; removed: string[] } | undefined;
  for (const line of patch.split(/\r?\n/)) {
    const header = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
    if (header) {
      current = { added: [], removed: [] };
      files.set(header[2] ?? "", current);
      continue;
    }
    if (!current || line.startsWith("+++") || line.startsWith("---")) continue;
    if (line.startsWith("+")) current.added.push(line.slice(1));
    else if (line.startsWith("-")) current.removed.push(line.slice(1));
  }
  return files;
}

const exportPattern = /^\s*export\s+(?:declare\s+)?(?:async\s+)?(?:function\*?|class|const|let|var|interface|type|enum)\s+([A-Za-z0-9_$]+)/;
const assertionPattern = /\b(?:assert(?:\.\w+)?|expect)\s*\(/;
const trivialAssertion = /\bassert(?:\.ok)?\s*\(\s*(?:true|1|!0)\s*[,)]|\bassert\.(?:equal|strictEqual|deepEqual|deepStrictEqual)\s*\(\s*([A-Za-z0-9_.$]+)\s*,\s*\1\s*[,)]|\bexpect\s*\(\s*true\s*\)/;

export interface ReviewInput {
  readonly order: WorkOrder;
  readonly project: EngineeringProject;
  readonly changePackage: ChangePackage;
  readonly patch: string;
  readonly boundary: BoundaryResult;
  readonly verification?: VerificationResult;
  readonly index: RepositoryIndex;
}

/**
 * Deterministic review of work order vs diff vs criteria vs tests vs boundary. It never receives the executor's verdict.
 */
export function reviewChange(input: ReviewInput): ChangeReview {
  const { order, project, changePackage, patch, boundary, verification, index } = input;
  const files = changePackage.FILES_CHANGED;
  const lines = patchLinesByFile(patch);
  const testPattern = project.profile.featureScope.testFilePattern;
  const isTest = (path: string) => testPattern.test(path) || isTestFile(path);
  const checks: ReviewCheck[] = [];
  const check = (id: ReviewCheck["id"], passed: boolean, onFail: ReviewCheck["onFail"], detail: string) => checks.push({ id, passed, onFail, detail });

  const touched = files.flatMap((file) => [file.path, ...(file.from ? [file.from] : [])]);
  const outside = touched.filter((path) => !order.ALLOWED_SCOPE.some((entry) => path === entry || path.startsWith(entry.endsWith("/") ? entry : `${entry}/`)));
  check("SCOPE", outside.length === 0, "REJECT", outside.length ? `files outside ALLOWED_SCOPE: ${outside.join(", ")}` : "all files inside ALLOWED_SCOPE");
  const prohibited = touched.filter((path) => order.PROHIBITED_SCOPE.some((entry) => path === entry || path.startsWith(entry)));
  check("PROHIBITED_SCOPE", prohibited.length === 0, "REJECT", prohibited.length ? `PROHIBITED_SCOPE touched: ${prohibited.join(", ")}` : "no prohibited path touched");
  check("MAX_FILES", files.length <= order.MAX_FILES, "CHANGES_REQUIRED", `${files.length} of ${order.MAX_FILES} files`);
  check("BOUNDARY", boundary.decision === "ALLOW", "REJECT", boundary.decision === "ALLOW" ? "protected boundary ALLOW" : boundary.violations.map((item) => `${item.path}: ${item.reason}`).join("; "));

  const testFiles = files.filter((file) => file.status !== "D" && isTest(file.path));
  const coverageGaps = [
    ...(testFiles.length === 0 ? ["no test file added or changed for the new behaviour"] : []),
    ...(verification ? verification.namedTests.missing.map((name) => `required test not passing: ${name}`) : ["no verification evidence"]),
    ...(order.TEST_REQUIREMENTS.length === 0 ? ["acceptance criteria have no named tests"] : []),
  ];
  check("CRITERIA_COVERAGE", coverageGaps.length === 0, "CHANGES_REQUIRED", coverageGaps.length ? coverageGaps.join("; ") : `${order.TEST_REQUIREMENTS.length} named test(s) passing for ${order.ACCEPTANCE_CRITERIA.length} criteria`);

  if (acceptanceMode(order) === "STRUCTURED") {
    const evidence = verification?.acceptance;
    const expectedIds = order.ACCEPTANCE_CRITERIA.map(classifyCriterion).flatMap((item) => (item.kind === "BEHAVIORAL" ? [item.id] : [])).sort();
    const scope = scopeEvidence(order, changePackage, isTest);
    const contract = acceptanceContractIssues(order, isTest);
    if (!evidence || evidence.mode !== "STRUCTURED") check("ACCEPTANCE_EVIDENCE", false, "REJECT", "structured work order without structured acceptance evidence");
    else if (JSON.stringify(evidence.behavioral.map((item) => item.id).sort()) !== JSON.stringify(expectedIds)) check("ACCEPTANCE_EVIDENCE", false, "REJECT", `acceptance evidence covers ${evidence.behavioral.map((item) => item.id).join(", ") || "nothing"}, not ${expectedIds.join(", ")}`);
    else {
      const gaps = [...contract, ...(evidence.passed ? [] : [describeAcceptanceFailures(evidence)]), ...scope.filter((item) => !item.met).map((item) => `scope "${item.criterion}" not met: ${item.detail}`)];
      check("ACCEPTANCE_EVIDENCE", gaps.length === 0, "CHANGES_REQUIRED", gaps.length ? gaps.join("; ") : `${expectedIds.length} behavioural criteria bound (${evidence.behavioral.map((item) => `${item.id} -> ${item.testTitle}`).join("; ")}); ${scope.length} scope criteria met by the diff`);
    }
  }

  if (!verification) check("VERIFICATION", false, "REJECT", "BUNTY's own verification did not run");
  else if (verification.PATCH_ID !== changePackage.PATCH_ID) check("VERIFICATION", false, "REJECT", `verification ${verification.TEST_RUN_ID} was for ${verification.PATCH_ID}, not ${changePackage.PATCH_ID}`);
  else {
    const failed = verification.checks.filter((item) => item.status === "FAIL").map((item) => item.name);
    const unexecuted = verification.checks.filter((item) => item.status === "NOT_RUN" || item.status === "INTERRUPTED").map((item) => `${item.name} ${item.status}${item.notRunReason ? ` (${item.notRunReason})` : ""}`);
    const problems = [...(failed.length ? [`failed checks: ${failed.join(", ")}`] : []), ...(unexecuted.length ? [`not executed: ${unexecuted.join(", ")}`] : [])];
    check("VERIFICATION", problems.length === 0, "CHANGES_REQUIRED", problems.length ? problems.join("; ") : `${verification.TEST_RUN_ID}: ${verification.checks.map((item) => `${item.name}=${item.status}`).join(", ")}`);
  }
  const regressionCheck = verification?.checks.find((item) => item.name === "FULL_REGRESSION");
  if (project.id === "PRJ-PHASE1000" || regressionCheck) {
    const evidence = verification?.fullRegression;
    if (!verification || !regressionCheck || !evidence) check("FULL_REGRESSION", false, "REJECT", "no complete sharded regression evidence for this patch");
    else if (evidence.PATCH_ID !== changePackage.PATCH_ID || evidence.revision !== changePackage.BASE_REVISION) check("FULL_REGRESSION", false, "REJECT", `full regression evidence is for ${evidence.PATCH_ID} at ${evidence.revision.slice(0, 12)}, not ${changePackage.PATCH_ID} at ${changePackage.BASE_REVISION.slice(0, 12)}`);
    else if (!/^[0-9a-f]{64}$/.test(evidence.attestationBodySha256) || !evidence.attestationId) check("FULL_REGRESSION", false, "REJECT", "full regression is not bound to a baseline attestation");
    else check("FULL_REGRESSION", regressionCheck.status === "PASS" && evidence.passed, "CHANGES_REQUIRED", regressionCheck.status === "PASS" && evidence.passed ? `${evidence.shards.length} shard(s), ${evidence.totals.tests} tests against ${evidence.attestationId}` : evidence.issues.join("; ") || regressionCheck.detail);
  }
  check("TEST_INTEGRITY", verification?.testIntegrity.passed ?? false, "REJECT", verification?.testIntegrity.violations.join("; ") || (verification ? "no test weakened" : "not checked"));

  const suspicious: string[] = [];
  let suspiciousVerdict: ReviewCheck["onFail"] = "CHANGES_REQUIRED";
  for (const file of files.filter((item) => isTest(item.path) || (item.from !== undefined && isTest(item.from)))) {
    const change = lines.get(file.path);
    if (change?.added.some((line) => trivialAssertion.test(line))) {
      suspicious.push(`${file.path}: trivial always-true assertion added`);
      suspiciousVerdict = "REJECT";
    }
    if (file.status !== "A" && change?.removed.some((line) => assertionPattern.test(line))) suspicious.push(`${file.path}: existing assertions edited`);
  }
  check("SUSPICIOUS_TEST_EDITS", suspicious.length === 0, suspiciousVerdict, suspicious.length ? suspicious.join("; ") : "no suspicious test edits");

  const existingExports = new Map<string, string>();
  for (const file of index.files) if (file.kind === "SOURCE") for (const name of file.exports) if (!existingExports.has(name)) existingExports.set(name, file.path);
  const duplicates: string[] = [];
  for (const file of files.filter((item) => !isTest(item.path))) {
    for (const line of lines.get(file.path)?.added ?? []) {
      const name = exportPattern.exec(line)?.[1];
      const owner = name ? existingExports.get(name) : undefined;
      if (name && owner && owner !== file.path) duplicates.push(`${file.path} exports ${name}, which already exists in ${owner}`);
    }
  }
  check("DUPLICATE_ARCHITECTURE", duplicates.length === 0, "CHANGES_REQUIRED", duplicates.length ? duplicates.join("; ") : "no new export duplicates an existing one");

  const changed = changePackage.LINES_ADDED + changePackage.LINES_REMOVED;
  const limit = project.profile.featureScope.maxChangedLines;
  check("COMPLEXITY", changed <= limit, "CHANGES_REQUIRED", `${changed} changed lines (limit ${limit})`);

  const failed = checks.filter((item) => !item.passed);
  const verdict: ReviewVerdict = failed.some((item) => item.onFail === "REJECT") ? "REJECT" : failed.length ? "CHANGES_REQUIRED" : "PASS";
  return {
    REVIEW_ID: createBuntyId("REV", stableEvidenceHash(JSON.stringify([changePackage.patchSha256, verification?.TEST_RUN_ID ?? "", checks]))),
    WORK_ID: order.WORK_ID,
    PATCH_ID: changePackage.PATCH_ID,
    ...(verification ? { TEST_RUN_ID: verification.TEST_RUN_ID } : {}),
    verdict,
    checks,
  };
}
