# Receipt evaluation suites

The repository keeps two complementary receipt evaluations. They share the
same import-safe live parser and import the production prompt, schema,
reasoning level, temperature, and thinking budget.

| Suite                     | Corpus                                                                                                                                 | Measures                                                                                                              | CI                                 | Release role                                |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ---------------------------------- | ------------------------------------------- |
| Receipt parse fidelity    | 13 MIT image cases (12 original receipt photos plus one segmented derivative), 3 MIT PDFs, plus optional private `golden-local/` files | Exact receipt fields, line items, confidence floor, and long-capture merging against real optical inputs              | Live run is forbidden              | Regression evidence for the existing parser |
| Receipt Builder readiness | 104 generated synthetic documents, 100 of them scoreable                                                                               | Builder facts, purposes, arithmetic, duplicate and occurrence/refund relations, confidence, latency, tokens, and cost | Deterministic evaluator tests only | Receipt-Based Budgeting threshold gate      |

The real corpus is intentionally not folded into the synthetic Builder
denominator. It catches camera, thermal-paper, and document-rendering failures
that generated documents cannot reproduce. The synthetic corpus covers the
broader bill, income, confirmation, refund, and planning-purpose contracts.

## Privacy contract

Both live commands print aggregate JSON only. They never print fixture names,
paths, expected or actual values, model completions, or provider errors. The
optional `golden-local/` directory remains gitignored because personal receipts
can contain addresses, account numbers, card digits, and email addresses.

## Paid live commands

Live evaluation requires two deliberate signals: the `--live` argument in the
package command and a separate environment opt-in supplied by the operator.
The package scripts do not set the opt-in variables. Both commands also require
`GEMINI_API_KEY` and reject CI, GitHub Actions, AI mocks, and parse stubs. Do not
persist either opt-in variable in an `.env` file; set it for one intentional
command.

From `apps/backend`, run the real parse-fidelity suite with one paid call per
matching fixture:

```bash
RECEIPT_PARSE_LIVE_PROVIDER=1 bun run evaluate:receipt-parse:live
```

Narrow a diagnostic run with an environment filter, which keeps the private
value out of Bun's echoed package command:

```bash
RECEIPT_PARSE_FILTER=diner RECEIPT_PARSE_LIVE_PROVIDER=1 bun run evaluate:receipt-parse:live
```

The same guarded runner accepts one exact pinned benchmark model. Moving
aliases and unregistered model IDs are rejected before the provider loads:

```bash
RECEIPT_PARSE_LIVE_PROVIDER=1 bun run evaluate:receipt-parse:live --model=gemini-3.6-flash
```

The model override changes only provider request construction. It does not add
retry behavior, and each matching fixture still permits exactly one provider
submission.

The live harness intentionally does not reproduce the production worker's
outer retry for zero-cost infrastructure failures. A transient failure remains
visible in the aggregate diagnostic instead of being hidden by the harness.

The full Builder live evaluation makes 104 paid provider calls. Run it only
when that cost is intentional:

```bash
RECEIPT_BUILDER_LIVE_PROVIDER=1 bun run evaluate:receipt-builder:live
```

The deterministic Builder evaluator makes no provider calls:

```bash
bun run evaluate:receipt-builder
```

A deterministic `thresholdsPassed: true` result proves only that the corpus,
evaluator, and threshold wiring agree. It says nothing about model quality or
rollout readiness. Only a guarded live report can provide rollout evidence.
