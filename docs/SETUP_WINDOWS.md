# BUNTY — Windows setup

## Clone
```powershell
gh auth login --web
git clone https://github.com/shashankpasikanti/bunty.git
cd bunty
git checkout bunty/command-center-v0.1
```

## Environment
```powershell
Copy-Item .env.example .env
# Fill secrets locally. Never commit .env or *.zip archives.
```

## Docker Postgres
```powershell
docker compose -f docker-compose.local.yml up -d
```
Host port default: **55440** (127.0.0.1). Volume data is not in Git.

## Dependencies / run
```powershell
npm install
npm run build
npm test
npm run web:dev
```

MIG-ID: MIG-002. Restore DB from encrypted SSD backup separately.
