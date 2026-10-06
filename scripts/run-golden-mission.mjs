import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { BuntyCore, createDevelopmentPrincipal } from "../dist/packages/domain/src/index.js";
import { SandboxAdapter } from "../dist/services/sandbox/src/sandbox-adapter.js";
import { ModelRegistry } from "../dist/intelligence/models/src/index.js";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const artifactRoot = join(root, "artifacts");
const evidenceDir = join(artifactRoot, "evidence");
const sandboxRoot = join(artifactRoot, "sandboxes");
mkdirSync(evidenceDir, { recursive: true });
mkdirSync(sandboxRoot, { recursive: true });

const principal = createDevelopmentPrincipal();
const snapshot = new BuntyCore().submitCommand({
  command: "Fix one scoped issue in an existing web project and prove it across desktop tablet mobile",
  principal,
  requestedProjectId: "PRJ-PHASE1000",
});
const sandbox = new SandboxAdapter(sandboxRoot).createWorkspace(snapshot.run.id);
const modelRoute = new ModelRegistry().route({ operation: "planning", risk: "LOW" });

const evidence = {
  generatedAt: new Date().toISOString(),
  snapshot,
  sandbox,
  modelRoute,
  acceptance: {
    commandCreatesGoal: snapshot.goal.id.startsWith("GOAL-"),
    contextCreatesCtx: snapshot.context.id.startsWith("CTX-"),
    plannerCreatesTaskGraph: snapshot.tasks.length >= 6,
    runTaskTraceEventsExist:
      snapshot.run.id.startsWith("RUN-") &&
      snapshot.run.traceId.startsWith("TRACE-") &&
      snapshot.processEvents.every((event) => event.id.startsWith("EVT-")),
    evidenceBundleExists: snapshot.evidence.length >= 9,
    noCriticalSecurityDefect: snapshot.securityFindings.length === 0,
    verifierPassed: snapshot.verifierResult === "PASSED",
    rollbackCleanupRecorded: snapshot.evidence.some((item) => item.type === "ROLLBACK"),
  },
};

const path = join(evidenceDir, "phase-1-golden-mission.json");
writeFileSync(path, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");
console.log(`Golden mission evidence written to ${path}`);
