# Transfer BUNTY To A New Machine

Status: Phase 2D baseline

## Steps

1. Copy or clone the BUNTY repository.
2. Install Node.js 22+ and Docker with Compose.
3. Run `npm ci`.
4. Create environment configuration from `.env.example`.
5. Restore secrets from the approved external secret source.
6. Start PostgreSQL + pgvector with Docker Compose or provision an equivalent managed database.
7. Restore the latest verified database backup if moving existing state.
8. Restore selected artifact backups if audit/evidence continuity is required.
9. Reconnect MCP providers using portable registry metadata and external credentials.
10. Run validation.

## Validation Commands

- `npm run portability:check`
- `npm run deployment:check`
- `npm run backup:verify`
- `npm run restore:verify`
- `npm run typecheck`
- `npm run test`
- `npm run security`
- `npm audit --omit=dev`

## Expected Outcome

BUNTY should build, test, restore data, verify health and operate without requiring donor repositories or machine-specific absolute paths.
