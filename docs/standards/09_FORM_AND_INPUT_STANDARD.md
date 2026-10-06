# Form & Input Standard

## Every form must define

- form ID
- purpose
- user role
- field list
- required/optional
- validation
- default
- permissions
- success state
- error state

## Field rules

Use:
- labels
- helper text where needed
- clear required markers
- inline validation
- sensible defaults
- correct input types

Avoid:
- placeholder-only labels
- ambiguous date formats
- unclear required fields
- overly long forms on one page

## Long forms

Split into logical sections or steps.

## Validation

Validate:
- client side
- server side

Client-side validation is UX.
Server-side validation is authoritative.

## Submission

Prevent duplicate submissions.

Use:
- loading state
- disabled repeat submit
- idempotency where appropriate
