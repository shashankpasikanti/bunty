# UI/UX & Information Architecture

BUNTY visual identity:
dark graphite/black base; electric blue + warm orange accents; red critical; green verified; restrained cyan optional. Avoid generic purple-AI styling.

## Primary pages
- Command Center
- Projects
- Runs / Task Graph
- Technology Radar
- R&D Lab
- Skills
- Processes
- Memory
- Evidence
- Security
- Approvals
- Devices
- System Health
- Settings

Build only phase-relevant pages.

## Layout
compact header/navigation, clear page title/subtitle, dense working area, optional evidence/detail drawer.

## Tables
Excel/Power BI-like density:
sticky headers, compact rows, search, filters, sort, resize, visibility controls, visible horizontal/vertical scrolling, virtualization for scale, copyable IDs.

## Graph
Graph nodes represent actual agents/tasks/skills/tools/evidence/dependencies. No decorative AI animation without meaning.

## Responsive/accessibility
desktop/tablet/mobile, keyboard, focus, contrast, semantic HTML, reduced motion, no hidden critical actions.
# Phase 2E Update

The first real BUNTY Command Center is implemented in `apps/web/app` and bound to `packages/ui`.

The UI now provides operational pages for Command Center, Runs / Live Graph, Context, Knowledge / RAG, Memory, Evidence, Decision Intelligence, Tools / MCP, Approvals, Backups / Recovery, System Health and Settings.

Technology Radar and Autonomous R&D remain `COMING LATER`.

The prior Phase 1 static view model is no longer the production Command Center source of truth.
