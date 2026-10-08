# BUNTY Project Registry

Status: CANONICAL (rendered from `BUNTY_PROJECT_REGISTRY.json`; edit the JSON and re-render, keeping both identical)
Last updated: 2026-10-08

Portfolio projects BUNTY knows about, each with its own isolated state. UNKNOWN means no audited evidence exists yet; it is not a guess.

## Rules

- Each project keeps its own state; records are never mixed across projects.
- Unknown values stay the literal string UNKNOWN. Completion percentages, revenue scores and readiness scores are not recorded until audited evidence exists.
- A repository path taken from an older document or a folder listing is a CANDIDATE_PATH until a read-only audit confirms it.
- Existing products follow AUDIT, identify gaps, prioritize, surgical improvement, regression and security, demo/client readiness. Projects are not rewritten just because BUNTY has a newer architecture (DEC-020).

## Portfolio focus after certification

1. PRJ-CONNECT
2. PRJ-ADE
3. PRJ-ARCHAEON
4. PRJ-SEO-AI
5. PRJ-RECRUITMENT-AI
6. PRJ-DIGITAL-MARKETING

Intended focus list from the human, 2026-10-08. It is a list, not an evidence-based ranking; the Priority Engine (CAP-SI-005) will rank by evidence, dependencies, revenue opportunity, risk and effort once audits exist.

## Overview

| ID | Name | Status | Current phase | Deployment | Revenue readiness |
|---|---|---|---|---|---|
| PRJ-BUNTY | BUNTY | ACTIVE | Phase 4 complete (SELF_BUILD_READY = YES); Phase 5 Self-Improvement Intelligence FIRST SLICE IMPLEMENTED (P5-001 to P5-005, SECURITY_VERIFIED; Phase 5 not complete) | LOCAL_CONTROLLED / NOT_PRODUCTION_PROVEN | UNKNOWN |
| PRJ-CONNECT | Project Connect / WhatsApp Recruitment CRM | UNKNOWN / NEEDS_AUDIT | UNKNOWN | UNKNOWN | UNKNOWN |
| PRJ-ADE | ADE | UNKNOWN / NEEDS_AUDIT | UNKNOWN | UNKNOWN | UNKNOWN |
| PRJ-ARCHAEON | Archaeon | UNKNOWN / NEEDS_AUDIT | UNKNOWN | UNKNOWN | UNKNOWN |
| PRJ-DIGITAL-MARKETING | AI Digital Marketing | UNKNOWN / NEEDS_AUDIT | UNKNOWN | UNKNOWN | UNKNOWN |
| PRJ-SEO-AI | SEO AI / AI Visibility | UNKNOWN / NEEDS_AUDIT | UNKNOWN | UNKNOWN | UNKNOWN |
| PRJ-RECRUITMENT-AI | Smart Recruitment AI | UNKNOWN / NEEDS_AUDIT | UNKNOWN | UNKNOWN | UNKNOWN |
| PRJ-TEKGEN-WORKFORCE | Tekgen Workforce OS | UNKNOWN / NEEDS_AUDIT | UNKNOWN | UNKNOWN | UNKNOWN |

## PRJ-BUNTY: BUNTY

| Field | Value |
|---|---|
| PROJECT_ID | PRJ-BUNTY |
| RUNTIME_PROJECT_ID | PRJ-PHASE1000 |
| NAME | BUNTY |
| STATUS | ACTIVE |
| REPOSITORY | C:\New AI OS system\New Projects\Bunty AI |
| CURRENT_PHASE | Phase 4 complete (SELF_BUILD_READY = YES); Phase 5 Self-Improvement Intelligence FIRST SLICE IMPLEMENTED (P5-001 to P5-005, SECURITY_VERIFIED; Phase 5 not complete) |
| LAST_APPROVED_COMMIT | main: 85a3f0a (REM-010A closure audit; latest code change 504cd7d). Final self-build certification acceptance: cb64c4d on bunty/accepted/WORK-8C4C7C73CE2C9D0CFE (APP-59FF2AC027932BDAC8), not merged. Earlier acceptance: 6537ac4 on bunty/accepted/WORK-19817FDC23BEE0A168 (APP-6D4567D7819F1E6107), not merged. |
| TECH_STACK | TypeScript, Next.js, NestJS, PostgreSQL with pgvector, Docker sandbox, Playwright (DEC-001 to DEC-008) |
| DESIGN_SYSTEM | docs/ui and docs/standards/07_UI_UX_DESIGN_SYSTEM_STANDARD.md |
| BRANDING | UNKNOWN |
| SECURITY_POLICY | docs/security/00_SECURITY_PROGRAM_INDEX.md; SECURITY_READY = NO; LIVE_EXTERNAL_DATA_READY = NO |
| ROADMAP | docs/roadmap/BUNTY_MASTER_ROADMAP.md |
| BACKLOG | docs/roadmap/BUNTY_BACKLOG.md |
| KNOWN_ERRORS | GAP-001, GAP-004, GAP-005, GAP-011 |
| CAPABILITIES | docs/roadmap/BUNTY_CAPABILITY_REGISTRY.md |
| DEPLOYMENT_STATE | LOCAL_CONTROLLED / NOT_PRODUCTION_PROVEN |
| REVENUE_READINESS | UNKNOWN |
| CURRENT_MISSION | MSN-BB45E23FF307AD665F (CAP-MSN-002 via P5-008), APPROVED by a human with a P5-011 scope grant. The single 10-criterion draft is superseded by slicing (DEC-033): SLICE-01 AC-01..AC-05, SLICE-02 AC-06..AC-10 after SLICE-01, then parent verification. WORK-DAB291F572E0BAF399 stays historical (ACCEPTANCE_CONTRACT_REFUSED, 0 model calls). Not executed. |
| NEXT_RECOMMENDED_ACTION | When a human chooses to start CAP-MSN-002: node scripts/bunty.mjs autopilot --as USR-<HUMAN> (DEC-034). It stops at the human work-order decision, merging and completion. REM-010 stays PLANNED / HIGH. |
| LOCAL_STATE | .bunty/ (DEC-034); canonical registries stay in docs/ |
| LAST_UPDATED | 2026-10-08 |
| NOTES | PRJ-FIXTURECLEAN0 is a test fixture in the engineering registry, not a portfolio project. |

## PRJ-CONNECT: Project Connect / WhatsApp Recruitment CRM

| Field | Value |
|---|---|
| PROJECT_ID | PRJ-CONNECT |
| NAME | Project Connect / WhatsApp Recruitment CRM |
| STATUS | UNKNOWN / NEEDS_AUDIT |
| REPOSITORY | CANDIDATE_PATH / NEEDS_AUDIT: C:\New AI OS system\New Projects\Project Connect wtsapp (docs/reuse/DONOR_REGISTRY.json, DONOR-PC) |
| CURRENT_PHASE | UNKNOWN |
| LAST_APPROVED_COMMIT | UNKNOWN |
| TECH_STACK | UNKNOWN |
| DESIGN_SYSTEM | UNKNOWN |
| BRANDING | UNKNOWN |
| SECURITY_POLICY | UNKNOWN |
| ROADMAP | UNKNOWN |
| BACKLOG | UNKNOWN |
| KNOWN_ERRORS | UNKNOWN |
| CAPABILITIES | UNKNOWN |
| DEPLOYMENT_STATE | UNKNOWN |
| REVENUE_READINESS | UNKNOWN |
| CURRENT_MISSION | UNKNOWN |
| NEXT_RECOMMENDED_ACTION | Read-only audit after BUNTY certification. |
| LAST_UPDATED | 2026-10-08 |
| NOTES | Reuse audit only: docs/reuse/09_PROJECT_CONNECT_SPECIALIST_AUDIT.md. Its WhatsApp, recruitment and CRM code was rejected for transplant into BUNTY. |

## PRJ-ADE: ADE

| Field | Value |
|---|---|
| PROJECT_ID | PRJ-ADE |
| NAME | ADE |
| STATUS | UNKNOWN / NEEDS_AUDIT |
| REPOSITORY | CANDIDATE_PATH / NEEDS_AUDIT: C:\New AI OS system\New Projects\Discovery Engine (docs/reuse/DONOR_REGISTRY.json, DONOR-ADE) |
| CURRENT_PHASE | UNKNOWN |
| LAST_APPROVED_COMMIT | UNKNOWN |
| TECH_STACK | UNKNOWN |
| DESIGN_SYSTEM | UNKNOWN |
| BRANDING | UNKNOWN |
| SECURITY_POLICY | UNKNOWN |
| ROADMAP | UNKNOWN |
| BACKLOG | UNKNOWN |
| KNOWN_ERRORS | UNKNOWN |
| CAPABILITIES | UNKNOWN |
| DEPLOYMENT_STATE | UNKNOWN |
| REVENUE_READINESS | UNKNOWN |
| CURRENT_MISSION | UNKNOWN |
| NEXT_RECOMMENDED_ACTION | Read-only audit after BUNTY certification. |
| LAST_UPDATED | 2026-10-08 |
| NOTES | Reuse audit only: docs/reuse/05_ADE_INVESTIGATION_REUSE_PLAN.md. |

## PRJ-ARCHAEON: Archaeon

| Field | Value |
|---|---|
| PROJECT_ID | PRJ-ARCHAEON |
| NAME | Archaeon |
| STATUS | UNKNOWN / NEEDS_AUDIT |
| REPOSITORY | CANDIDATE_PATH / NEEDS_AUDIT: C:\New AI OS system\New Projects\Archaeon (docs/reuse/DONOR_REGISTRY.json, DONOR-ARCH) |
| CURRENT_PHASE | UNKNOWN |
| LAST_APPROVED_COMMIT | UNKNOWN |
| TECH_STACK | UNKNOWN |
| DESIGN_SYSTEM | UNKNOWN |
| BRANDING | UNKNOWN |
| SECURITY_POLICY | UNKNOWN |
| ROADMAP | UNKNOWN |
| BACKLOG | UNKNOWN |
| KNOWN_ERRORS | UNKNOWN |
| CAPABILITIES | UNKNOWN |
| DEPLOYMENT_STATE | UNKNOWN |
| REVENUE_READINESS | UNKNOWN |
| CURRENT_MISSION | UNKNOWN |
| NEXT_RECOMMENDED_ACTION | Read-only audit after BUNTY certification. |
| LAST_UPDATED | 2026-10-08 |
| NOTES | Reuse audit only: docs/reuse/07_ARCHAEON_AUDIT.md. |

## PRJ-DIGITAL-MARKETING: AI Digital Marketing

| Field | Value |
|---|---|
| PROJECT_ID | PRJ-DIGITAL-MARKETING |
| NAME | AI Digital Marketing |
| STATUS | UNKNOWN / NEEDS_AUDIT |
| REPOSITORY | CANDIDATE_PATH / NEEDS_AUDIT: C:\New AI OS system\New Projects\SRP AI Digital  marketing (folder observed 2026-10-08; contents not inspected) |
| CURRENT_PHASE | UNKNOWN |
| LAST_APPROVED_COMMIT | UNKNOWN |
| TECH_STACK | UNKNOWN |
| DESIGN_SYSTEM | UNKNOWN |
| BRANDING | UNKNOWN |
| SECURITY_POLICY | UNKNOWN |
| ROADMAP | UNKNOWN |
| BACKLOG | UNKNOWN |
| KNOWN_ERRORS | UNKNOWN |
| CAPABILITIES | UNKNOWN |
| DEPLOYMENT_STATE | UNKNOWN |
| REVENUE_READINESS | UNKNOWN |
| CURRENT_MISSION | UNKNOWN |
| NEXT_RECOMMENDED_ACTION | Read-only audit after BUNTY certification. |
| LAST_UPDATED | 2026-10-08 |

## PRJ-SEO-AI: SEO AI / AI Visibility

| Field | Value |
|---|---|
| PROJECT_ID | PRJ-SEO-AI |
| NAME | SEO AI / AI Visibility |
| STATUS | UNKNOWN / NEEDS_AUDIT |
| REPOSITORY | CANDIDATE_PATH / NEEDS_AUDIT: C:\New AI OS system\New Projects\SEO product (docs/reuse/DONOR_REGISTRY.json, DONOR-SEO) |
| CURRENT_PHASE | UNKNOWN |
| LAST_APPROVED_COMMIT | UNKNOWN |
| TECH_STACK | UNKNOWN |
| DESIGN_SYSTEM | UNKNOWN |
| BRANDING | UNKNOWN |
| SECURITY_POLICY | UNKNOWN |
| ROADMAP | UNKNOWN |
| BACKLOG | UNKNOWN |
| KNOWN_ERRORS | UNKNOWN |
| CAPABILITIES | UNKNOWN |
| DEPLOYMENT_STATE | UNKNOWN |
| REVENUE_READINESS | UNKNOWN |
| CURRENT_MISSION | UNKNOWN |
| NEXT_RECOMMENDED_ACTION | Read-only audit after BUNTY certification. |
| LAST_UPDATED | 2026-10-08 |
| NOTES | Donor registry name: SEO Product. |

## PRJ-RECRUITMENT-AI: Smart Recruitment AI

| Field | Value |
|---|---|
| PROJECT_ID | PRJ-RECRUITMENT-AI |
| NAME | Smart Recruitment AI |
| STATUS | UNKNOWN / NEEDS_AUDIT |
| REPOSITORY | UNKNOWN / NEEDS_AUDIT |
| CURRENT_PHASE | UNKNOWN |
| LAST_APPROVED_COMMIT | UNKNOWN |
| TECH_STACK | UNKNOWN |
| DESIGN_SYSTEM | UNKNOWN |
| BRANDING | UNKNOWN |
| SECURITY_POLICY | UNKNOWN |
| ROADMAP | UNKNOWN |
| BACKLOG | UNKNOWN |
| KNOWN_ERRORS | UNKNOWN |
| CAPABILITIES | UNKNOWN |
| DEPLOYMENT_STATE | UNKNOWN |
| REVENUE_READINESS | UNKNOWN |
| CURRENT_MISSION | UNKNOWN |
| NEXT_RECOMMENDED_ACTION | Locate the repository, then read-only audit after BUNTY certification. |
| LAST_UPDATED | 2026-10-08 |
| NOTES | No repository found in current documentation. |

## PRJ-TEKGEN-WORKFORCE: Tekgen Workforce OS

| Field | Value |
|---|---|
| PROJECT_ID | PRJ-TEKGEN-WORKFORCE |
| NAME | Tekgen Workforce OS |
| STATUS | UNKNOWN / NEEDS_AUDIT |
| REPOSITORY | UNKNOWN / NEEDS_AUDIT |
| CURRENT_PHASE | UNKNOWN |
| LAST_APPROVED_COMMIT | UNKNOWN |
| TECH_STACK | UNKNOWN |
| DESIGN_SYSTEM | UNKNOWN |
| BRANDING | UNKNOWN |
| SECURITY_POLICY | UNKNOWN |
| ROADMAP | UNKNOWN |
| BACKLOG | UNKNOWN |
| KNOWN_ERRORS | UNKNOWN |
| CAPABILITIES | UNKNOWN |
| DEPLOYMENT_STATE | UNKNOWN |
| REVENUE_READINESS | UNKNOWN |
| CURRENT_MISSION | UNKNOWN |
| NEXT_RECOMMENDED_ACTION | Locate the repository; not in the current portfolio focus list. |
| LAST_UPDATED | 2026-10-08 |
| NOTES | No repository found in current documentation. |
