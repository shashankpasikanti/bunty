# ID, Reference ID & Lineage Model

## Prefixes
USR-, DEV-, SES-, PRJ-, GOAL-, TASK-, RUN-, AGT-, SKILL-, TOOL-, CONN-, MODEL-, CTX-, MEM-, SRC-, EVD-, FND-, DEC-, APP-, EXP-, TECH-, PROC-, CASE-, EVT-, FILE-, DOC-, ACT-, ERR-, TRACE-

Rules:
1. Immutable internal IDs.
2. Display names may change.
3. External objects preserve source + external_ref_id.
4. Logs include relevant project/run/task/trace IDs.
5. Artifacts include checksum/version.
6. Fuzzy duplicate matches never silently merge.
7. Lineage remains navigable.

Canonical lineage:
`Goal → Run → Task → Tool/Agent → Artifact/Evidence → Decision/Approval → Action → Observation`

Decision Intelligence lineage:

`Run → Task → ContextPackage → DecisionRequest → DecisionProvider/MODEL-ID → DecisionJudgment/DEC-ID → DecisionEvaluation/EXP-ID → BUNTY Policy → Action or fallback`

Stable IDs:
- provider identity uses `MODEL-ID`
- experiment identity uses `EXP-ID`
- judgment/evaluation evidence can use `DEC-ID` and `EVD-ID`
- telemetry uses `EVT-ID`, `TRACE-ID`, `RUN-ID` and `TASK-ID`

No new persistent ID prefix is introduced for Jev EXP-001.
