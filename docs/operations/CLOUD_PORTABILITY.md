# BUNTY Cloud Portability

Status: Phase 2D baseline

## Target Flow

Repository copy or clone -> environment configuration -> PostgreSQL + pgvector provisioning -> migrations or restore -> containers/services start -> health check -> BUNTY operational.

## Supported Targets

- Windows laptop
- Linux workstation
- AWS
- Azure
- Hetzner
- Hostinger
- VPS/cloud provider
- Future container platform

## Container Baseline

Files:

- `Dockerfile`
- `docker-compose.yml`
- `.dockerignore`
- `.env.example`

Compose includes:

- PostgreSQL + pgvector dependency.
- persistent PostgreSQL volume.
- health check and startup ordering.
- restart behavior.
- internal network boundary.
- stdout/stderr logging strategy through container runtime.

## Provider Neutrality

BUNTY core uses environment and adapter contracts. It must not directly depend on AWS, Azure, Hetzner, Hostinger or one local machine path.

Cloud-specific work belongs in deployment adapters, infrastructure configuration or external secret/storage providers.

## Validation

Run:

- `npm run portability:check`
- `npm run deployment:check`
- `npm run restore:verify`

These checks prove repository portability, deployment configuration readiness and PostgreSQL backup/restore behavior without performing a paid cloud deployment.
