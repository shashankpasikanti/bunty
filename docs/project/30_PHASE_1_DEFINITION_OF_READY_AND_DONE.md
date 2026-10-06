# Phase 1 Definition of Ready / Done

## Definition of Ready
PASS only when:
- project classification approved
- requirements/acceptance criteria exist
- architecture and module boundaries documented
- IDs/states/semantics documented
- DB schema plan reviewed
- threat model reviewed
- Tool Gateway permissions defined
- sandbox design defined
- test/eval plan defined
- UI Phase-1 screen map defined
- tooling justified
- repo structure approved

## Definition of Done
Phase 1 is complete only if:
1. command creates GOAL-ID
2. context creates CTX-ID
3. planner creates TASK graph
4. isolated worktree/sandbox is created
5. scoped code change is made
6. build/test runs
7. Playwright tests desktop/tablet/mobile
8. console/network failures captured
9. bounded repair works
10. Verifier independently checks evidence
11. RUN/TASK/TRACE/EVT records exist
12. security permissions prevent out-of-scope actions
13. evidence bundle exists
14. user receives clear review UI
15. no critical security defect
16. rollback/cleanup is proven
