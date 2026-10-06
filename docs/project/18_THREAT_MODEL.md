# BUNTY Threat Model

Key threats:
- direct/indirect prompt injection
- malicious webpages/docs/emails
- RAG poisoning
- memory poisoning
- cross-project leakage
- agent goal hijacking
- unsafe delegation
- tool description/output manipulation
- privilege escalation
- credential theft
- shell/sandbox escape
- SSRF/network pivot
- supply-chain compromise
- model/vendor compromise
- excessive agency
- cost/token exhaustion
- infinite loops
- audit tampering
- device/session hijack
- ambient camera/mic privacy breach
- future physical safety risk

Security boundary:
Agent → Policy Gate → Tool Gateway → Scoped Identity → Sandbox/Connector → Output Validator → Audit → Approval.

Critical security failures never auto-bypass.
