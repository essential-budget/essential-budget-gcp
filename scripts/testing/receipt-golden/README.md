# Receipt parse fidelity evaluation

This suite runs the PRODUCTION receipt parse against real optical inputs: it
imports the production prompt, schema, reasoning level, temperature, thinking
budget, and the one normalization seam a real parse goes through, so what it
scores is what a user would have received.

| Corpus                                                                                                                                                                  | Measures                                                                                                                            | CI                    | Release role                                |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | --------------------- | ------------------------------------------- |
| 13 MIT image cases (12 original receipt photos plus one segmented derivative), 3 MIT PDFs, 1 reconstructed grocery receipt, plus optional private `golden-local/` files | Exact receipt fields, line items, confidence floor, long-capture merging, and PRODUCT IDENTITY accuracy against real optical inputs | Live run is forbidden | Regression evidence for the existing parser |

Real photographs catch camera, thermal-paper and document-rendering failures
that generated documents cannot reproduce, which is why this corpus is
photographs first. The one exception is documented under "Product identity
accuracy" below: an in-store grocery receipt cannot be committed as a photo
because a real one carries the shopper's PII, so that case is a reconstruction
(`golden/ATTRIBUTION.md`).

The same fixtures are also replayed by the AI model benchmark
(`apps/backend/src/benchmarks/ai-models/receipt-parse.ts`), which reads the
same `<name>.expected.json` files against a pinned case list. Editing an
expectation file therefore changes both, and only the fixtures listed in
`test-data/ai-model-benchmarks/receipts-shopping/receipt-parse.v1.json` are in
the benchmark.

## Product identity accuracy

Everything above measures whether the parse read the receipt's MONEY and
metadata correctly. It says nothing about whether the parser worked out WHAT
each line is, which is the half of a grocery parse that reaches the user's
budget as a product name and reaches the community price rollups as
`product_canonical`. A confidently wrong product name reconciles perfectly.

Four fields answer that question, and a fixture can assert them in an
`identity` block in its `<name>.expected.json`:

| Field              | Asserted as                                                          |
| ------------------ | -------------------------------------------------------------------- |
| `upc`              | the exact digits printed on the line, or `null`                      |
| `name`             | `nameAllOf` terms present, `nameNoneOf` absent                       |
| `canonicalProduct` | one of `canonicalAnyOf`, after the taxonomy clamp production applies |
| `quantity`         | the physical count, or `null` when none can be read                  |

**`canonicalAnyOf` may never accept `other`, and the runner rejects a fixture
that tries.** The scored value is the CLAMPED one, and
`normalizeCanonicalProduct` funnels every string the taxonomy does not contain
into `other`. An expectation that accepts `other` is therefore satisfied by any
non-null answer, right or wrong: a tub of Sabra hummus read as "Sweet Baby
Ray's Barbecue Sauce" (D-073) would score as a correct canonical product, and
the fixture would report 100% on the very line it exists to police. So a
product the taxonomy has no bucket for asserts NO canonical at all, and its
identity is policed by `nameAllOf` / `nameNoneOf` instead. For the same reason
every accepted key must be spelled exactly as the taxonomy spells it: a key the
clamp cannot produce would score a permanent zero.

They are reported as accuracy RATES, not as exact assertions, because a single
exact assertion per line would only ever say "failed" and could never show
movement. Each fixture records the FLOOR its rates must hold
(`identity.thresholds`) plus the run that floor came from
(`identity.measured`, `measuredAt`, `measuredModel`). A rate below its floor
fails that fixture as `identity_threshold`.

An expectation names the line by an `anchor`, a substring of the line exactly
as printed, not by `lineNo`: a weighed item prints over two lines and a
merchant can print the same item twice, so an index would score the wrong line
whenever the model numbers those differently. Repeated anchors are consumed in
printed order, so a merged duplicate is scored as the dropped line it is.

**A line the parse never produced is wrong on every field it asserts.** No
comparison is run against an absent line, so an assertion whose value IS `null`
(no printed code, or a quantity that must not be invented) is never satisfied
by the line simply being missing. Without that rule a parse returning NOTHING
would score those assertions as correct, and a model that dropped or merged a
line away would out-score one that merely misread it.

### Per-line taxability is an EXACT assertion, not a rate (D-072)

`isTaxable` is asserted per line in `lineItems`, alongside the money, and any
miss fails the fixture. It is not part of the identity block and gets no floor:
unlike a product name, taxability is printed on the line, so a parse that reads
the right column has no reason to be wrong about it. The grocery fixture is the
case that matters, because its lines carry TWO marks - a food / SNAP flag
before the price and the tax code after it - and reading the first one is the
defect. Its expectation is checked from two independent directions by the unit
suite: against the tax codes in `grocery-abbreviated-upc.printed.txt`, and
against the printed money (the lines it calls taxable, at the printed rate,
must produce the printed tax amount).

### Does the parse contradict ITSELF about a brand? (`brandConsistent`, S4)

A fixture can also assert that the parse is internally consistent, with a
top-level boolean:

```json
"brandConsistent": true
```

One printed code read as two brands is impossible, and two lines whose codes
share a GS1 company prefix were sold by the same brand owner, so a brand
supported by one line's printed text disagrees with a sibling the model only
guessed at (`receipt-product-identity.ts`, and the feature README for the full
rule). A mismatch fails the fixture as `brand_conflict`.

**This assertion counts BOTH tiers, while a real scan blocks on only the first.**
The company-prefix tier is advisory in production precisely because a
multi-brand owner (`BOUNTY` beside `CHRMN`) produces the same shape while both
lines are correct. A fixture is the one place its correct reading is KNOWN, so
this suite is where that tier's false-positive rate gets measured - and where a
decision to promote it to a blocking check would come from.

This is an EQUALITY, not "no conflicts found": `brandConsistent: false` asserts
a disagreement IS detected, so a fixture built to contain one fails if the
check silently stops firing. It is not part of the identity block and gets no
floor, because a receipt either contradicts itself or it does not.

### Recording the baseline (one paid run, once per change to the parse path)

Floors are RECORDED from a measured run, never guessed. This requires
`GEMINI_API_KEY`, which is not kept in the repository, so it is an operator
step:

```bash
RECEIPT_PARSE_FILTER=grocery RECEIPT_PARSE_LIVE_PROVIDER=1 \
  bun ../../scripts/testing/receipt-golden/run-golden-receipts.ts --live --record-baseline
```

That writes each matching fixture's measured accuracy into its expectation
file and sets the floor at the measured value rounded DOWN to the nearest 0.05
(one sample of a non-deterministic model must not become a floor it fails half
the time). The recording run is not judged against the floor it writes; every
later run is. Commit the updated expectation file: that diff IS the evidence
that a parse change moved identity accuracy.

A floor therefore moves ONLY on a re-record run. A prompt change aimed at one of
the scored fields (S5 classification, S6 quantity) lands with its floor
unchanged and its improvement unmeasured until an operator spends that one call;
the expectation schema refuses a threshold above the accuracy recorded beside
it, so raising one by hand means deleting the measurement it contradicts, which
is visible in the diff. Re-record to
raise a floor after a genuine improvement, never to lower one so a change
passes.

## Privacy contract

The live command prints aggregate JSON only. It never prints fixture names,
paths, expected or actual values, model completions, or provider errors, and
the identity report is counts and rates for the same reason. The optional
`golden-local/` directory remains gitignored because personal receipts can
contain addresses, account numbers, card digits, and email addresses.

## Paid live commands

Live evaluation requires two deliberate signals: the `--live` argument and a
separate environment opt-in supplied by the operator. It also requires
`GEMINI_API_KEY` (kept in Secret Manager, never in the repository) and rejects
CI, GitHub Actions, AI mocks, and parse stubs. Do not persist the opt-in
variable in an `.env` file; set it for one intentional command.

From `apps/backend`, with one paid call per matching fixture:

```bash
RECEIPT_PARSE_LIVE_PROVIDER=1 bun ../../scripts/testing/receipt-golden/run-golden-receipts.ts --live
```

Narrow a diagnostic run with an environment filter, which keeps the private
value out of the echoed command:

```bash
RECEIPT_PARSE_FILTER=diner RECEIPT_PARSE_LIVE_PROVIDER=1 bun ../../scripts/testing/receipt-golden/run-golden-receipts.ts --live
```

The same guarded runner accepts one exact pinned benchmark model. Moving
aliases and unregistered model IDs are rejected before the provider loads:

```bash
RECEIPT_PARSE_LIVE_PROVIDER=1 bun ../../scripts/testing/receipt-golden/run-golden-receipts.ts --live --model=gemini-3.6-flash
```

The model override changes only provider request construction. It does not add
retry behavior, and each matching fixture still permits exactly one provider
submission.

The live harness intentionally does not reproduce the production worker's
outer retry for zero-cost infrastructure failures. A transient failure remains
visible in the aggregate diagnostic instead of being hidden by the harness.

## How this suite is tested without spending a call

Every path that turns a measured rate into a pass or a fail is a paid call
away in production, so the run is driven through two seams instead:
`run-golden-receipts.ts` takes the corpus directories and the parser factory
as options (`ReceiptGoldenRunOptions`), and the command line lives in an
exported `runReceiptGoldenCli` rather than in the `import.meta.main` block,
which no test can enter. `apps/backend/src/scripts/__tests__/` drives both
over a throwaway corpus with a fake parser
(`helpers/fake-receipt-parser.ts`): corpus scanning, per-fixture outcomes,
their aggregation into the reported number, the recorded floor, and every
exit code. The defaults are the real corpus and the real guarded provider
runner, so the shipped command is unchanged by any of it.

`build-reconstructed-fixture.ts` takes the corpus directory the same way, so
its tests render into a temporary directory instead of overwriting the
committed fixture.
