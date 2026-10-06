# BUNTY Security Program Index

Status: IMPLEMENTED_BASELINE  
Date: 2026-10-05  
Source standard: `00_MASTER_CYBERSECURITY_STANDARD.md`

## Classification

BUNTY is classified as `TIER_3` because it includes agentic execution boundaries, tool/MCP access, RAG, memory, model routing, evidence bundles and future autonomous workflows.

## Security Pack

| File | Purpose |
|---|---|
| `01_ATTACK_SURFACE_THREAT_MODEL.md` | Assets, trust boundaries, attack surface and Tier 3 threat model. |
| `02_VPS_ENDPOINT_MALWARE_HARDENING.md` | Workstation, server, upload and malware hardening baseline. |
| `03_AI_AGENT_MCP_RAG_SECURITY.md` | Agent, Jev, MCP, RAG, memory and model security boundaries. |
| `04_SECURITY_TESTING_INCIDENT_RESPONSE.md` | Security gates, test commands, dependency advisory handling and incident response. |
| `05_SECURITY_CONTROL_REGISTER.md` | BUNTY control register mapped to the master standard domains. |

## Current Security-Ready Decision

BUNTY is not `SECURITY_READY` yet.

Reason: the local controls are implemented or designed, but supply-chain advisories are open in `npm audit --omit=dev`, and several controls require live deployment evidence, real identity provider integration, central logging and broader red-team coverage.

