# Infrastructure, Environment & Configuration Standard

## Environments

At minimum:
- local/dev
- test
- staging where needed
- production

## Config

Configuration is typed/validated at startup.

Do not silently use unsafe production defaults.

## Infrastructure as code

Use when infrastructure complexity justifies it.

## Secrets

Separate secrets from ordinary config.

## Environment parity

Reduce behavior differences between staging and production.
