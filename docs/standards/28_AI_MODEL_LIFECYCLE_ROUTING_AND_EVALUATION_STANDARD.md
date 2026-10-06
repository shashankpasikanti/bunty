# AI Model Lifecycle, Routing & Evaluation Standard

## Model registry

Track:
- model ID
- provider
- version
- modality
- context limit
- cost
- latency
- data policy
- approved uses
- restricted uses
- eval results

## Promotion lifecycle

`DISCOVERED → EVALUATING → APPROVED → LIMITED → PRODUCTION → DEPRECATED → RETIRED`

## Routing

Routing policy may use:
- task type
- complexity
- language
- context length
- tool use
- privacy
- cost
- latency
- reliability

## Evaluation dimensions

- correctness
- factuality
- groundedness
- instruction following
- structured output
- tool use
- safety
- multilingual quality
- latency
- cost

## Regression

Never change a production model without running regression against the approved eval suite.
