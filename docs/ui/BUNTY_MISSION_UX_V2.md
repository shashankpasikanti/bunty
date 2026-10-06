# BUNTY Mission UX V2

Date: 2026-10-06
Status: IMPLEMENTED_LOCAL_CONTROLLED
Phase 3: NOT_STARTED

## Purpose

Mission UX V2 makes Focus Mode the normal BUNTY interaction surface and keeps Ops Mode for engineering diagnostics, evidence and record inspection.

The UI now separates:

- OBSERVE: read-only state and evidence inspection.
- ASK: answer/explain style command mode.
- INSPECT: diagnose or compare without changing files.
- PLAN: produce a proposed plan only.
- EXECUTE: run the existing authorized local Phase 1 engineering mission path.
- APPROVAL REQUIRED: high-risk or unsupported external/destructive work waits and does not pretend to execute.
- VERIFIED: verifier evidence is present.

## What BUNTY Can Execute Now

BUNTY can accept a command through the Focus composer, create a server-side command contract, authenticate using the H1-A local development principal, resolve an authorized registered project, run the existing Phase 1 mission foundation, expose GOAL/RUN/TASK/TRACE/EVIDENCE records and display a verified local result.

Current execution target is the authorized BUNTY local workspace only:

- project: `PRJ-PHASE1000`
- workspace: `C:\New AI OS system\New Projects\Bunty AI`
- allowed: read repository files, plan local work, run local tests, execute scoped reversible code changes through Phase 1 controls
- restricted: external communication, desktop mouse control, browser computer-use automation, production deployment and destructive filesystem changes

## What Remains Read-Only

Ops tables for RAG, memory, evidence, decisions, MCP, backups and health remain inspection surfaces unless a backed mission action exists. Card click selects the right-side inspector. Explicit `Open` links navigate to full backed records.

## Approval Boundary

High-risk or unsupported commands involving send/email/WhatsApp/live publishing/deploy/delete/destructive/camera/voice/media actions enter `WAITING_FOR_APPROVAL` or `NOT_STARTED` stages. No fake external action is executed.

## Routes and Lookup

The UI provides exact-ID lookup and backed detail routes for:

- `/runs/{RUN-ID}`
- `/tasks/{TASK-ID}`
- `/traces/{TRACE-ID}`
- `/goals/{GOAL-ID}`
- `/context/{CTX-ID}`
- `/memory/{MEM-ID}`
- `/evidence/{EVD-ID}`
- `/sources/{SRC-ID}`
- `/documents/{DOC-ID}`
- `/chunks/{CHUNK-ID}`
- `/tools/{TOOL-ID}`
- `/mcp/{MCP-ID}`
- `/approvals/{APP-ID}`
- `/backups/{BKP-ID}`

Unsupported or unavailable IDs are shown as not available rather than fabricated.

## Backend/API

Browser command submission calls `POST /api/commands`. The Nest API also exposes `POST /missions/commands`. Both reuse `packages/ui/src/mission-control.ts`, which in turn reuses BUNTY Phase 1 runtime, authorization, Tool Gateway, approvals, evidence and verifier contracts.

Live mission updates use the replaceable SSE endpoint `/api/missions/{RUN-ID}/events`. Events carry stable `EVT-ID`, `RUN-ID`, `TASK-ID` when present, `TRACE-ID`, timestamp, event type and state.

## Validation Evidence

Validated at 100% browser zoom:

- 1920x1080
- 1536x864
- 1440x900
- 1366x768
- tablet 900x1100
- mobile 390x900

Evidence:

- `artifacts/phase2e/ui/phase2e-ui-validation.json`
- `artifacts/phase2e/ui/*-focus.png`
- `artifacts/phase2e/ui/*-ops.png`

## Not Implemented

Mission UX V2 does not implement Phase 3, Technology Radar, Autonomous R&D, voice, wake word, camera, WhatsApp, email, media control, Office/productivity generation, desktop mouse automation, browser computer-use automation or Jev authority.

Jev remains `SHADOW_ONLY / NONE`.
