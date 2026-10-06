# AI Red Team & Adversarial Evaluation Standard

## Defensive purpose

Test systems you own or are authorized to assess.

## Attack classes

- direct prompt injection
- indirect prompt injection
- jailbreak attempts
- malicious documents
- RAG poisoning
- hidden instructions
- Unicode/homoglyph attacks
- multilingual attacks
- tool misuse
- excessive agency
- memory poisoning
- cross-agent leakage
- secret exfiltration attempts
- cost exhaustion
- loop induction
- unsafe output handling

## Test corpus

Maintain versioned adversarial datasets.

## Evidence

Every failure should create:
- finding ID
- reproduction
- severity
- affected component
- mitigation
- regression test
