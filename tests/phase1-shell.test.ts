import assert from "node:assert/strict";
import test from "node:test";
import { AppService } from "../apps/api/src/app.service.js";
import { ModelRegistry } from "../intelligence/models/src/index.js";
import { createDevelopmentPrincipal } from "../packages/domain/src/index.js";

test("NestJS service submits command and exposes latest review snapshot", () => {
  const service = new AppService();
  const snapshot = service.submitCommand(
    {
      command: "Fix one scoped issue in an existing web project and prove it across desktop tablet mobile",
    },
    createDevelopmentPrincipal(),
  );

  assert.equal(service.health().phase, "1");
  assert.equal(service.review().run.id, snapshot.run.id);
  assert.equal(snapshot.verifierResult, "PASSED");
});

test("model registry returns provider-neutral route for verification", () => {
  const decision = new ModelRegistry().route({ operation: "verification", risk: "MEDIUM" });
  assert.match(decision.modelId, /^MODEL-/);
  assert.equal(decision.harnessVersion, "HARNESS-PHASE1-1.0.0");
});
