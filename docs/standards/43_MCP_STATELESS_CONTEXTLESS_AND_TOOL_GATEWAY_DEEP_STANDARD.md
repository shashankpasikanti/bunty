# MCP, Stateless/Contextless Protocol & Tool Gateway — Deep Standard

## 1. Principle

MCP is an interoperability protocol for exposing tools/resources/prompts.

MCP is **not** the application's durable memory, authorization architecture or process engine.

The application's Context Engine/Harness owns:
- user identity
- project state
- durable memory
- policy
- task graph
- approvals
- long-term process state

---

## 2. Modern stateless MCP model

Design new MCP integrations assuming the current protocol core may be stateless.

Do not depend on hidden connection-local state.

If state across calls is required:
- use explicit application state IDs
- server-minted handles where appropriate
- durable app storage
- task/run IDs

---

## 3. MCP primitives

### Tools
Actions/calculations/data retrieval.

### Resources
Application-managed context/data.

### Prompts
Reusable interaction templates where appropriate.

Keep control semantics explicit.

---

## 4. Tool Gateway

All MCP and non-MCP tools should pass through a common policy gateway.

Gateway responsibilities:
- identity
- authorization
- scope
- tool allowlist
- argument validation
- rate limits
- spend limits
- approval
- audit
- timeout
- response validation
- secret isolation

---

## 5. Stateless security benefit

Stateless requests simplify:
- horizontal scaling
- WAF/routing
- rate limiting
- request auditing
- failure recovery

But application state must still be modeled explicitly.

---

## 6. Authorization

Support:
- OAuth/OIDC where appropriate
- per-server and/or per-tool authorization
- least-privilege scopes
- scope step-up
- credential isolation
- short-lived tokens

Never forward credentials to unrelated tools.

---

## 7. Caching

Tool/resource/prompt list caching may be used where protocol metadata supports it.

Never cache personalized sensitive content without explicit cache policy.

---

## 8. Trace propagation

Propagate trace context through MCP/tool calls where supported.

Connect:
`user request → agent run → MCP request → downstream service`

---

## 9. Connector classification

Each connector:
- CONNECTOR_ID
- provider
- read/write
- sensitive-data classes
- permissions
- owner
- auth mechanism
- risk class
- audit requirements

---

## 10. Malicious MCP/tool server defense

Treat external MCP servers as third-party code/services.

Threats:
- manipulated tool descriptions
- malicious responses
- data exfiltration
- excessive permission requests
- dependency compromise

Require allowlisting/review for privileged servers.
