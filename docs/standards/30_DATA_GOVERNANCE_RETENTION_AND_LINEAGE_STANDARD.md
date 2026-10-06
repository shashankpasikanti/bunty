# Data Governance, Retention & Lineage Standard

## Required metadata

Important datasets should record:
- dataset ID
- owner
- source
- legal/business purpose
- classification
- retention
- version
- schema
- lineage
- consumers

## Lineage

Track:
`source → transformation → dataset → model/index → output`

## Retention

Do not retain everything forever.

Define:
- operational retention
- audit retention
- backup retention
- deletion schedule

## Quality

Monitor:
- completeness
- validity
- consistency
- uniqueness
- timeliness
- accuracy where measurable
