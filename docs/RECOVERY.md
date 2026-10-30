# BUNTY recovery
1. Clone private `bunty`.
2. Recreate `.env` from `.env.example`.
3. Start `docker-compose.local.yml`.
4. Restore Postgres from authorized encrypted backup if needed.
5. `npm install` → `npm test`.
Do not commit `New Projects.zip`, Donors zips, artifacts, or `.env`.
