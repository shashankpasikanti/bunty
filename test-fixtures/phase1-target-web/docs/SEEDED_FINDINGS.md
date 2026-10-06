# Phase 1 Target Fixture Seeded Findings

| ID | Type | Description | Targeted by Phase 1B mission |
|---|---|---|---:|
| TEST-FIXTURE-001 / FND-MOBILE-001 | Mobile layout overflow | `.board` has fixed `980px` width and three fixed columns, causing mobile horizontal overflow. | yes |
| TEST-FIXTURE-002 / FND-CONSOLE-001 | Browser console error | `src/main.js` emits a seeded console error for evidence capture. | no |
| TEST-FIXTURE-003 / FND-LINK-001 | Broken navigation | Header includes `#missing-panel` anchor that does not exist. | no |
| TEST-FIXTURE-004 / FND-NETWORK-001 | Failed mock request | `fetch('/api/phase1-missing')` returns 404 and is captured as network evidence. | no |
| TEST-FIXTURE-005 / FND-A11Y-001 | Accessibility issue | Hero image intentionally omits an `alt` attribute. | no |

The Phase 1B golden mission repairs only `FND-MOBILE-001` and verifies no desktop/tablet regression.
