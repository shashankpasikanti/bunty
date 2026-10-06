# Prompt, System Instruction & Policy Standard

## Version control

Prompts are code-like assets.

Track:
- prompt ID
- version
- owner
- purpose
- model compatibility
- change reason
- eval result

## Structure

Separate:
- system policy
- developer instructions
- task instructions
- context
- untrusted evidence
- output schema

## Do not

- embed secrets
- mix retrieved documents into trusted instruction channel
- use one giant prompt for multiple unrelated responsibilities

## Testing

Prompt changes require evals.

## Rollback

Prompts must be rollbackable.
