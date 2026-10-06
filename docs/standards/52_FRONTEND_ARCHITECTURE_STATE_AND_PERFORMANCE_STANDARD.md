# Frontend Architecture, State & Performance Standard

## State categories

Separate:
- server state
- URL/navigation state
- form state
- local UI state
- global application state

Do not put everything into one global store.

## Performance

Track:
- initial load
- route transition
- bundle size
- table virtualization
- image optimization
- unnecessary re-rendering

## UX states

Every data view needs:
- loading
- empty
- partial
- error
- permission denied
- stale
- success

## Data tables

Use virtualization for very large datasets.

Preserve accessible keyboard behavior.
