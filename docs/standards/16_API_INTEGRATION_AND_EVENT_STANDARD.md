# API, Integration & Event Standard

## API requirements

Every API should define:
- endpoint
- method
- auth
- input schema
- output schema
- errors
- permissions
- idempotency if needed

## Naming

Use consistent resource names.

## External integrations

Store:
- integration ID
- provider
- external reference
- status
- last sync
- failure state

## Events

Events should use clear names.

Example:
`project.created`
`candidate.updated`
`deployment.failed`

Events must include stable IDs.
