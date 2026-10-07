# BSD-011 Model Tiering: Design

Status: DESIGN ONLY (approved for design 2026-10-07). No routing code has changed.
Scope: how BUNTY should choose the level of model intelligence for a self-development task.

Principle: use the level of intelligence appropriate to task complexity, risk and evidence requirements. Correctness and capability come first; cost only decides between models that are equally capable for the task.

## Current state (assessed 2026-10-07)

- `services/self-development/src/model-router.ts` has three tiers: `DETERMINISTIC`, `CHEAP` and `STRONG`.
  - Index, search, context, boundary, review and verification are `DETERMINISTIC`.
  - Planning and patching are always `STRONG`.
- `CHEAP` is opt-in and returns `UNAVAILABLE` unless a cheap model is flagged as configured. Even then it returns a placeholder with no adapter.
- Routing is advisory. `routeTask` decisions are ledgered, but the executor always uses `createCodingModelAdapter(env)`: one OpenRouter adapter with `BUNTY_CODING_MODEL`, defaulting to `anthropic/claude-sonnet-5.5`.
- `ModelRegistry` has a single coding entry, `openrouter configurable:BUNTY_CODING_MODEL`. There is no local (Ollama) adapter.
- The model the provider reports is recorded but not compared with the requested model.

## Tiers

| Tier | Executes as | Appropriate work | Not allowed |
|---|---|---|---|
| `DETERMINISTIC` | Code, no model | Index, search, context, boundary, path enforcement, review rules, verification, test selection, attestation | Anything needing judgement |
| `LOCAL` | Self-hosted model (for example Ollama) | Low-risk, small-context, secret-free work whose output deterministic checks fully verify (log summaries, classification, test-name drafts), and only for task classes where the model has a passing capability evaluation | Security-sensitive work, multi-file changes, anything without a deterministic check |
| `LOW` | Configurable economical cloud model | Well-specified, single-module, low-risk changes with clear acceptance tests | Security-sensitive or architecture work |
| `MEDIUM` | Configurable capable cloud model | Multi-file features, evidence-led debugging, moderate reasoning, large context | Work requiring the strongest reasoning or security review |
| `HIGH` | Configurable strongest available model | Architecture, security-sensitive work, complex debugging, research, escalation after evidence of failure at a lower tier | Nothing by capability; bounded by budget and human approval |

No model is universally required. GPT-4.1 mini, Claude, Grok or any other model is only a possible entry in a tier.

## Task profile (selection inputs)

```text
TaskProfile {
  taskClass              PLANNING | PATCHING | DEBUGGING | RESEARCH | SUMMARY | CLASSIFICATION
  risk                   work-order RISK_LEVEL, raised by proximity to protected or Phase 3 code
  complexity             files, changed lines, reverse-import closure size, new vs modified code
  reasoningRequired      LOW | MEDIUM | HIGH (from task class and acceptance criteria)
  securitySensitivity    NONE | ADJACENT | SENSITIVE
  priorEvidence          failed attempts, failure signatures, rejection codes, previous tier
  contextTokens          estimated prompt size
  latencyBudgetMs
  costBudgetUsd
}
```

## Selection rule

1. Compute a floor from each input and take `tier = max(floors)`. Example floors:
   - complexity above one module: `MEDIUM`;
   - security sensitivity `SENSITIVE`: at least `MEDIUM`, and `HIGH` for design or debugging;
   - architecture or research task classes: `HIGH`.
2. Cap the tier at the work order's `MAX_TIER`. If the required floor is above the cap, stop with `HUMAN_REVIEW_REQUIRED`; never run a less capable model than the task needs.
3. `LOCAL` is eligible only when the model has a passing, dated evaluation for that task class, the context fits its window, and the task has no secrets.
4. Within the chosen tier, choose the most capable configured model that satisfies the context window and data policy. Cost only breaks ties between equally capable models.
5. If no model is configured for the tier, return `UNAVAILABLE` and ask a human. Never fall back silently to another tier.
6. Protected changes stay denied by the protected boundary whatever the tier; tiering never grants authority.

## Configuration

- The tier-to-model mapping comes from configuration, not code: for example `BUNTY_MODEL_LOCAL`, `BUNTY_MODEL_LOW`, `BUNTY_MODEL_MEDIUM` and `BUNTY_MODEL_HIGH`, plus a capability registry.
- Each registry entry records:
  - provider, model ID and declared aliases;
  - context window;
  - evaluations per task class, each with score and date;
  - pricing, data policy and lifecycle.
- Unset tiers are `UNAVAILABLE`.

## Evidence-driven escalation

- Escalation is allowed only after a recorded failed attempt whose evidence suggests a capability limit:
  - failures that changed but remain unresolved;
  - malformed or unparseable proposals;
  - an unknown gap;
  - repeated scope-declaration errors.
- It moves up exactly one tier per attempt, stays within the work order's model and cost budget, and is ledgered with the evidence IDs that justified it.
- Escalation to `HIGH` for security-sensitive work requires human approval.
- No escalation happens on protected-boundary or approved-path denials; those stop or repair under the existing rules.
- Anti-thrashing still stops identical failures and near-identical patches. Escalation is not a way around it.
- No model switching happens in the middle of an attempt.

## Model identity verification

- Every call records:
  - `MODEL_REQUESTED`;
  - `MODEL_REPORTED`, the provider response `model` field;
  - provider and generation ID.
- The two are compared after normalization, which accepts only aliases declared in the registry (for example a dated snapshot of the requested model).
- On mismatch:
  - the result is `MODEL_MISMATCH`;
  - the completion is discarded;
  - the call counts against the budget;
  - the attempt fails closed and is ledgered.
- Provider-side fallback routing is disabled in the request (for example OpenRouter `allow_fallbacks: false`).
- The check is a wrapper adapter in the same style as `PathEnforcingModelAdapter`, so it applies to every route.

## Budgets

Budgets apply per tier and per work order, covering calls, input and output tokens, and cost. Exceeding any budget sets `HUMAN_REVIEW_REQUIRED`.

## Jev

Jev remains `SHADOW_ONLY` with authority `NONE`. It is excluded from every tier.

## Future implementation (not approved)

1. Tier taxonomy and `TaskProfile` in `model-router.ts`.
2. Capability registry in `intelligence/models` (protected).
3. A local adapter (Ollama) behind the same `ModelAdapter` interface.
4. Enforced routing: the orchestrator passes the routed adapter as `executorDeps.model`.
5. The identity wrapper adapter and the escalation policy.
6. Tests for each tier rule, escalation, `UNAVAILABLE`, and `MODEL_MISMATCH`.

The frozen executor scripts call `createCodingModelAdapter(env)`, so that function must remain compatible.
