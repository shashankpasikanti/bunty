# BUNTY Canonicalization Manifest

Date: 2026-10-06
Branch: `reconcile/canonical-bunty`
Pre-migration H1-A checkpoint: `99e1e63d7dbb2b3d1d6ad3884d144e6d61615adc`
Pre-migration tag: `bunty-pre-canonicalization-h1a`

## Trees

| Tree | Path | Classification | Role |
|---|---|---|---|
| Current Git root | `C:\New AI OS system\New Projects\Bunty AI` | AUTHORITATIVE_CURRENT | Canonical Phase 1-2E implementation with reconciled H1-A foundation |
| Engineering pack root | `SRPAILABS_BUNTY_ENGINEERING_PACK_v0.4_FINAL_DEEP\SRPAILABS_BUNTY_ENGINEERING_PACK_v0.4_FINAL_DEEP` | SOURCE_MIXED_WITH_ARTIFACTS | Fuller validated Phase 1-2E implementation and evidence |
| Phase 1B real mission source repo | `...\artifacts\phase1b\real-mission\source-repo` | FIXTURE / TEST_REPOSITORY | Nested target repository, not canonical BUNTY source |
| Phase 1B real mission worktree | `...\artifacts\phase1b\real-mission\worktree` | FIXTURE / TEST_REPOSITORY | Nested target worktree, not canonical BUNTY source |
| Phase 2D backup files | `...\artifacts\phase2d\backups\...\files` | BACKUP | Historical backup payload, not canonical source |
| Test fixture target web | `...\test-fixtures\phase1-target-web` | FIXTURE | Golden mission target fixture |

## Import Policy

Import as canonical:
- `apps/api`, `apps/web` as SOURCE / CONFIG.
- `intelligence/models` as SOURCE for Jev shadow-mode model registry.
- `packages/*` source packages for contracts, domain, security, database, context, evidence, rag, memory, language, operations, ui, tool-gateway, verifier, observability, errors, golden-mission.
- `tests/*.test.ts` as TEST.
- `scripts/*.mjs` as SCRIPT, excluding generated/runtime-only outputs.
- `docs/status`, `docs/security`, `docs/operations`, `docs/ui`, `docs/audit`, `docs/adr`, `docs/standards` as DOC / STATUS.
- Root config files: `package.json`, `package-lock.json`, `tsconfig*.json`, `next-env.d.ts`, `Dockerfile`, `.dockerignore`, `docker-compose.yml`, `.env.example`, `README.md`, `MANIFEST.json`.
- Database migrations with deterministic renumbering.

Do not import as canonical:
- `node_modules`, `dist`, `.next`, coverage, caches.
- `.env` or local credentials.
- Runtime database volumes.
- Backup payload contents as active source.
- Nested `.git` repositories and generated fixture worktrees.
- `artifacts` as active source. Evidence references are preserved in docs; selected evidence files may be kept only under explicit evidence policy.

## Overlap Reconciliation

| Area | Current root | Engineering pack | Reconciliation |
|---|---|---|---|
| `packages/contracts` | H1-A auth contracts and scoped Phase 1 records | Fuller ID prefixes and Phase 1-2E contracts | Preserve fuller prefixes and add H1-A auth exports/types |
| `packages/domain` | H1-A authenticated `BuntyCore` | Phase 1 core used by UI/read-model | Preserve H1-A authenticated boundary and keep compatibility helper |
| `packages/security` | H1-A auth engine and authenticated Tool Gateway | Adversarial controls, executor, HTTP/security standard validators | Merge H1-A auth into fuller security package |
| `packages/database` | `0001`, `0002_h1a_auth_rbac` | `0001`, `0002_phase2b`, `0003_phase2c` | Use `0001`, `0002_phase2b`, `0003_phase2c`, `0004_h1a_auth_rbac` |
| `tests` | H1-A negative tests in `phase1-core.test.ts` | Phase 1-2E test suite | Preserve all Phase 1-2E tests and add H1-A negative test file |
| `scripts` | H1-A validation wrappers | Phase 1-2E integration scripts | Preserve Phase 1-2E scripts and keep H1-A-compatible validation behavior |
| `docs/status` | H1-A current state | Fuller Phase 1-2E current state | Keep current state authoritative but reconcile with restored capabilities |
