# BUNTY Command Center

Status: Phase 2E V1

## Purpose

The Command Center is BUNTY's operational control surface. It shows real runtime and evidence state, not decorative AI activity.

## Surfaces

- Focus Mode: assistant-facing home surface with BUNTY identity, current mission, runtime stages and compact evidence metrics.
- Ops Mode: dense operator surface for graph inspection, tables, activity, backups, health and phase-boundary review.

## Ops Mode Pages

- Command Center
- Runs / Live Graph
- Context
- Knowledge / RAG
- Memory
- Evidence
- Decision Intelligence
- Tools / MCP
- Approvals
- Backups / Recovery
- System Health
- Settings

Technology Radar and Autonomous R&D are marked `COMING LATER`.

## Design Direction

The interface uses a graphite and charcoal base, electric blue for intelligence links, warm orange for transitions, green only for verified/success and red only for critical/error/security.

Focus Mode uses the same colors with a BUNTY presence visual and larger mission controls for laptop and mobile use. Ops Mode uses reduced-density sizing at normal browser zoom so the dashboard fits without relying on browser zoom controls. Tables are compact with sticky headers and internal scroll containers.

## Data Rules

- Render only nodes that exist in the read model.
- Use `EMPTY`, `NOT_STARTED`, `NOT_AVAILABLE`, `NOT_CONFIGURED` or `DISABLED` when there is no runtime evidence.
- Keep Jev authority visibly `NONE`.
- Keep future voice/camera/ambient controls disabled or absent.

## Operator Surfaces

The UI includes search/filter controls and bounded table rendering. It does not expose destructive restore-over-production actions or credential values.

## Validation

Responsive evidence is maintained under `artifacts/phase2e/ui` for desktop, tablet and mobile Focus/Ops screenshots. The validation script checks for page overflow and visible control/content overflow.
