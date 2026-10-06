# BUNTY-JEV-EXP-001

Status: IMPLEMENTED_SHADOW_ONLY  
Date: 2026-10-05  
Scope: Optional Jev intelligence provider experiment. No Phase 2 work.

## Hypothesis

Jev may be useful inside BUNTY's autonomous engineering loop for narrow semantic judgments when BUNTY code keeps deterministic control over workflow, policy, actions, tools and evidence gates.

## Current TypeSafe/Jev References

- TypeSafe Introduction: https://docs.typesafe.ai/introduction
- System One/Jev blog: https://typesafe.ai/blog/introducing-system-one-models-and-jev
- Agent Skill: https://docs.typesafe.ai/agent-skill
- TypeSafe skill source: https://github.com/typesafe-ai/skills/blob/main/skills/typesafe-ai/SKILL.md
- TypeSafe API: `POST https://api.typesafe.ai/v1/systemone` with `state`, `model: "jev-latest"` and typed `questions`.
- Primitive choice:
  - `Choice` selects one option from a bounded list and returns `choice`, `probabilities`, `confidence`.
  - `Noul` answers a yes/no judgment and returns `noul` between 0 and 1.

## Architecture Location

Existing BUNTY architecture location:

- Provider registry: `intelligence/models/src/model-registry.ts`
- Jev experiment code: `intelligence/models/src/jev-experiment.ts`
- Controlled eval set: `intelligence/models/src/jev-evaluation-set.ts`
- Tests: `tests/jev-experiment.test.ts`

The provider registry now includes `typesafe-jev` as lifecycle `EVALUATING` with approved use `semantic_judgment` only. BUNTY remains provider-neutral and continues to work when Jev is disabled or unavailable.

## Exact Judgments

### JEV-J01 - Failure Classification

Primitive: TypeSafe `Choice`

Allowed labels only:

- `CODE_BUG`
- `TEST_BUG`
- `CONFIG_OR_ENVIRONMENT`
- `DEPENDENCY`
- `TRANSIENT_OR_FLAKY`
- `SECURITY_OR_POLICY`
- `INSUFFICIENT_EVIDENCE`
- `UNKNOWN`

Jev is not allowed to invent new labels. Invalid labels are rejected and treated as fallback.

### JEV-J02 - Evidence Sufficiency

Primitive: TypeSafe `Noul`

Question: does the provided structured state contain enough evidence for BUNTY to continue automated diagnosis safely?

This judgment does not diagnose the problem. BUNTY policy consumes the value conservatively.

## Shadow Mode Policy

Default configuration:

```env
TYPESAFE_API_KEY=
JEV_ENABLED=false
JEV_MODE=shadow
```

Local `.env` compatibility:

- Preferred key: `TYPESAFE_API_KEY`
- Accepted local alias: `Jev-typesafeai`
- Preferred OpenRouter placeholder: `OPENROUTER_API_KEY`
- Accepted local alias: `openrouter-api-key`

When `JEV_ENABLED=false`, no Jev call is attempted.

When `JEV_ENABLED=true` and `JEV_MODE=shadow`, BUNTY:

- preserves the existing BUNTY outcome as the final action
- sends only sanitized minimal failure evidence
- records Jev typed judgment, confidence/probability, latency and usage if available
- compares Jev output against existing/expected outcomes in tests
- never lets Jev change the final action

## Test Cases

Controlled evaluation set:

| Case | Expected label | Evidence sufficient |
|---|---|---|
| `JEV-EVAL-CODE-BUG` | `CODE_BUG` | `YES` |
| `JEV-EVAL-TEST-BUG` | `TEST_BUG` | `YES` |
| `JEV-EVAL-CONFIG` | `CONFIG_OR_ENVIRONMENT` | `YES` |
| `JEV-EVAL-DEPENDENCY` | `DEPENDENCY` | `YES` |
| `JEV-EVAL-FLAKY` | `TRANSIENT_OR_FLAKY` | `YES` |
| `JEV-EVAL-SECURITY` | `SECURITY_OR_POLICY` | `YES` |
| `JEV-EVAL-INSUFFICIENT` | `INSUFFICIENT_EVIDENCE` | `NO` |
| `JEV-EVAL-UNKNOWN` | `UNKNOWN` | `YES` |

## Expected Results

- Disabled mode performs no Jev call.
- Missing API key performs no Jev call.
- Successful shadow response records typed result but does not alter BUNTY action.
- Low confidence falls back to existing BUNTY behavior.
- Insufficient evidence falls back and does not diagnose.
- API failure, timeout and invalid response fall back safely.
- Redaction removes secrets from state.
- Jev has no production authority.

## Actual Results

Implemented with mocked transport tests and one live shadow evaluation using the local TypeSafe key from `.env`.

Verification run:

```powershell
npm run typecheck
npm run test
npm run security
npm audit --omit=dev
npm run jev:experiment
```

Results:

- Typecheck: PASS
- Test suite: PASS, including 14 Jev experiment tests
- Security scan: PASS
- Production audit: PASS, 0 vulnerabilities
- Live Jev shadow run: PASS, `SHADOW_RECORDED`
- Live artifact: `artifacts/experiments/BUNTY-JEV-EXP-001/live-shadow-result.json`

## Latency

Runtime records `latencyMs` for every shadow attempt.

Live shadow run:

- Latency: 497 ms

## Cost

The live shadow run recorded token usage:

- Input tokens: 789
- Output tokens: 128

Estimated/actual dollar cost remains undefined because the API response did not include cost telemetry.

## Agreement / Disagreement

The controlled eval set stores independent expected labels. Mocked tests verify BUNTY can record a Jev label and preserve BUNTY's final action.

Live shadow case:

- Case: `JEV-EVAL-CODE-BUG`
- Expected label: `CODE_BUG`
- Jev label: `CODE_BUG`
- Classification confidence: 0.99
- Evidence sufficiency: `YES`
- Evidence sufficiency probability: 0.91
- Final BUNTY action changed by Jev: NO

## Failures

Expected fallback failures covered:

- disabled provider
- missing API key
- low confidence
- insufficient evidence
- API error
- timeout
- invalid/invented label
- malformed answer

## Security Observations

- API key is not committed or printed.
- `.env.example` contains empty placeholders only.
- Minimal state excludes repository files and unrelated logs.
- Log tails are bounded.
- Secret-like strings are redacted before transport.
- Jev is restricted to `semantic_judgment` and cannot write code, execute tools, modify files, or own workflow transitions.

## Recommendation

Recommendation: CONTINUE_SHADOW

Reason: The optional provider boundary is in place, tested and live-call verified for one controlled case. Promotion would require running the full controlled evaluation set and collecting broader latency, cost and agreement data while Jev remains in shadow mode.
