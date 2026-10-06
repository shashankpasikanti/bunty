# Database Schema, Migration & Transaction Standard

## Design

Prefer:
- normalized relational core
- explicit foreign keys
- unique constraints
- CHECK constraints
- indexes based on query needs

## IDs

Internal immutable ID is authoritative.

## Migrations

- version controlled
- reviewed
- reversible where practical
- tested on realistic data
- compatible rollout plan

## Transactions

Use transactions for invariants.

## Concurrency

Define:
- optimistic/pessimistic strategy
- idempotency
- duplicate prevention
- race-condition tests

## RLS

Use PostgreSQL RLS where tenant/data boundaries materially benefit, but do not treat it as the sole authz layer.
