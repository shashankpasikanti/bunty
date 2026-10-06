import { createBuntyId, type BuntyId } from "../../../packages/contracts/src/index.js";

export type ModelLifecycleState = "DISCOVERED" | "EVALUATING" | "APPROVED" | "LIMITED" | "PRODUCTION" | "DEPRECATED" | "RETIRED";

export interface ModelRegistryEntry {
  readonly modelId: BuntyId<"MODEL">;
  readonly provider: string;
  readonly version: string;
  readonly approvedUses: readonly string[];
  readonly restrictedUses: readonly string[];
  readonly lifecycle: ModelLifecycleState;
  readonly dataPolicy: "NO_TRAINING_BY_CONTRACT" | "DEVELOPMENT_ONLY" | "NOT_APPROVED_FOR_SENSITIVE_DATA";
}

export interface ModelRouteRequest {
  readonly operation: "goal_compile" | "planning" | "code_change" | "qa" | "verification" | "semantic_judgment";
  readonly risk: "LOW" | "MEDIUM" | "HIGH";
}

export interface ModelRouteDecision {
  readonly modelId: BuntyId<"MODEL">;
  readonly promptPolicyVersion: string;
  readonly harnessVersion: string;
  readonly reason: string;
}

export class ModelRegistry {
  private readonly models: readonly ModelRegistryEntry[] = [
    {
      modelId: createBuntyId("MODEL", "provider neutral phase one"),
      provider: "provider-neutral-adapter",
      version: "phase-1",
      approvedUses: ["goal_compile", "planning", "code_change", "qa", "verification"],
      restrictedUses: ["production_credentials", "unapproved_external_action"],
      lifecycle: "APPROVED",
      dataPolicy: "DEVELOPMENT_ONLY",
    },
    {
      modelId: createBuntyId("MODEL", "openrouter coding"),
      provider: "openrouter",
      version: "configurable:BUNTY_CODING_MODEL",
      approvedUses: ["planning", "code_change"],
      restrictedUses: ["production_credentials", "unapproved_external_action", "tool_execution", "workflow_authority", "verification"],
      lifecycle: "LIMITED",
      dataPolicy: "DEVELOPMENT_ONLY",
    },
    {
      modelId: createBuntyId("MODEL", "typesafe jev experiment 001"),
      provider: "typesafe-jev",
      version: "jev-latest",
      approvedUses: ["semantic_judgment"],
      restrictedUses: ["code_change", "tool_execution", "workflow_authority", "sensitive_data"],
      lifecycle: "EVALUATING",
      dataPolicy: "NOT_APPROVED_FOR_SENSITIVE_DATA",
    },
  ];

  entries(): readonly ModelRegistryEntry[] {
    return this.models;
  }

  codingEntry(): ModelRegistryEntry | undefined {
    return this.models.find((entry) => entry.provider === "openrouter" && entry.approvedUses.includes("code_change"));
  }

  experimentalJevEntry(): ModelRegistryEntry | undefined {
    return this.models.find((entry) => entry.provider === "typesafe-jev" && entry.lifecycle === "EVALUATING");
  }

  route(request: ModelRouteRequest): ModelRouteDecision {
    const model = this.models.find(
      (entry) => entry.lifecycle === "APPROVED" && entry.approvedUses.includes(request.operation),
    );
    if (!model) {
      throw new Error(`No approved model route for ${request.operation}`);
    }

    return {
      modelId: model.modelId,
      promptPolicyVersion: "PROMPT-PHASE1-1.0.0",
      harnessVersion: "HARNESS-PHASE1-1.0.0",
      reason: `Phase 1 ${request.operation} uses provider-neutral adapter with ${request.risk} risk policy.`,
    };
  }
}
