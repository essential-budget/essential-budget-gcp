# AI model benchmark developer guide

The benchmark suite compares the exact stable Gemini model IDs recorded in the
approved plan. Core tests use a fake Gemini transport, while still invoking the
production provider request builder, product-clarification prompt, structured
output schema, parser, pricing table, and telemetry shapes. They never make a
paid provider call.

## Run the deterministic core

From `apps/backend`:

```bash
bun test --preload ./test-preload.ts src/scripts/__tests__/ai-model-benchmark-core.test.ts src/lib/ai-providers/__tests__/gemini.provider.test.ts src/lib/__tests__/ai-pricing-token-limit.test.ts
```

The tracked core fixture is synthetic and public-safe. Its provenance,
versioned expected facts, and invariants are validated before execution. The
result contract emits one run row per model, case, and repetition plus
long-form metric rows. Run rows contain settings, measurements, finish status,
and safe error classes, but never prompts, attachments, completion text,
secrets, or local paths.

## Live-execution safety contract

The complete runner must pass the shared guard with all of these controls:

- an explicit `--live` opt-in;
- a valid `GEMINI_API_KEY`;
- a positive `--max-cost-usd` converted to integer micro-USD before scheduling;
- bounded concurrency and an explicit bounded repetition count; and
- a non-CI, non-test, non-mock, non-stub runtime.

The cost reservation rejects the next call before it would exceed the declared
cap. Provider failures remain represented as failed run and metric rows, and
paid requests have transient retry disabled.

Private responses and diagnostic records remain under ignored
`artifacts/ai-model-benchmarks/<run-id>/`. Do not add customer data, private
receipt fixtures, raw responses, API keys, or absolute local paths to tracked
fixtures or public datasets.

### Estimate before a live run

From `apps/backend`, use the minimum repetition count declared by
`selection-policy.v1.json`:

```bash
bun run benchmark:ai-models --dry-run --repetitions=1 --concurrency=2
```

The output reports paid call count, deterministic case count, registered
features, and the calculated scheduling estimate in integer micro-USD. Dry-run
mode does not load or require a credential and never constructs a provider.

### Run or resume the guarded matrix

Choose the smallest positive cent-denominated cap that covers the dry-run
estimate. The cap may never exceed USD 11.34 and concurrency may never exceed
two:

```bash
bun run benchmark:ai-models --live --run-id=ai-models-YYYYMMDD --repetitions=1 --concurrency=2 --max-cost-usd=<estimated-cap>
```

The command respects an existing `GEMINI_API_KEY` in its environment and then
uses the repository's `apps/backend/.env.local` credential loading behavior as
a fallback. Do not put the key value in the command text. Each paid request
explicitly disables transient retry. Before a request starts, its checkpoint
state is persisted. A resumed run replays an already-audited response for
scoring and never resubmits a completed or ambiguously interrupted paid call:

```bash
bun run benchmark:ai-models --live --resume --run-id=ai-models-YYYYMMDD --repetitions=1 --concurrency=2 --max-cost-usd=<same-cap>
```

Do not use `--resume` after a completed run. Filters use comma-separated exact
IDs: `--model=`, `--feature=`, and `--case=`. An unfiltered acceptance run is
required before routing or publication.

### Combine completed runs offline

For a new main-native benchmark cycle, create and review a manifest for the
active workload set, then run from `apps/backend`:

```bash
bun run benchmark:ai-models:combine --manifest=<reviewed-manifest>
```

This command does not load a credential, construct a provider, or make a
network or paid call. It validates each private JSON schema, RFC 4180 CSV copy,
checkpoint, response-audit key, complete paid-call set, private summary, and
selection before combining anything. It also requires unique source run IDs
and compatible model, SDK, request-setting, suite, dataset, fixture,
provenance, prompt-contract, schema, and metric contracts.

Source repetitions are mapped in manifest order to collision-free canonical
repetitions. The command then reruns the locked selector from the combined
rows, enforces the manifest's exact counts, cost, invalid-row retention, and
expected active selections, and writes the strict-allowlist public JSON and
CSV files. Repeating the command with unchanged inputs reproduces the same
files and digest. Never edit the completed private run directories or stage
anything under `artifacts/ai-model-benchmarks/`.

The checked-in `canonical-three-run.v1.json` and sanitized artifact preserve
the historical source-branch run. They include a `receipt-budget-facts`
experiment that does not exist on main, so that manifest is retained as
provenance and must not be treated as the active main-native selection policy.
The artifact remains byte-for-byte unchanged at digest
`bcc0743c009447ec12c4a635dd881ef14c583c5ebd22633e5a51ef3259daacfb`
with live application commit
`287c526648bf60d0831d304e03c1b8b2bc7804fd`; no call was rerun.

### Inspect and publish

Private `responses.jsonl`, checkpoints, and private JSON/CSV tables stay below
the ignored run directory. The sanitized, strict-allowlist handoff is written
to `docs/benchmarks/ai-models/` as `latest.json`, run/metric/summary CSV files,
and a reproducible SHA-256 content digest. For repeated evidence, run the
offline combination command above before validating the digest and selections
from `latest.json` and syncing the companion site:

```bash
cd ../eb-app
node scripts/sync-ai-benchmarks.mjs
```

The website sync is build-time only. It must never read the private artifact
directory. Production routing is updated separately by reviewing the accepted
`selection.json` and sanitized digest, then implementing the tested policy in
the routing slice. A published result never changes routing automatically.

## Extending the core

Add a versioned public-safe fixture with explicit expected facts and invariants,
then call the production prompt/schema/parser or deterministic transformation
from a workload adapter. Do not copy production prompts into benchmark code.
Add schema, provenance, prompt-drift, metric, failure-row, and fake-provider
coverage before enabling the workload in any live matrix.

## Run the receipt and shopping benchmarks

From `apps/backend`:

```bash
bun test --preload ./test-preload.ts src/scripts/__tests__/ai-model-benchmark-receipts.test.ts src/scripts/__tests__/receipt-golden-runner.test.ts
```

This deterministic test set makes no provider calls. It covers the 16 tracked
MIT-attributed receipt and invoice cases, synthetic product clarification and
product-to-Flow mapping cases, and deterministically rendered recipe image/PDF
cases. The adapters call main's production prompt builders, structured-output
schemas, parsers, receipt golden comparator, and a benchmark-local synthetic
document renderer.

Each tracked case locks its production prompt and schema hash. Recipe sources
also lock their rendered content digest. Update a hash only after reviewing the
corresponding production contract change and its expected benchmark impact.

The receipt parse adapter emits long-form objective metrics for the existing
golden fields and line items. Product clarification uses exact canonical
matching; Flow mapping enforces candidate-only, confidence, transfer, and
abstention invariants; recipe scanning measures recipe decision, field facts,
ingredient precision/recall, and no-recipe abstention.

The existing guarded receipt fidelity command can select one exact pinned
benchmark model for a deliberate paid diagnostic. See
`scripts/testing/receipt-golden/README.md`. That command retains the existing
two-signal live guard and one-call-per-fixture behavior. The deterministic
command above does not need an API key and must be used for routine validation.

## Re-measuring one feature (feature splice)

When a single feature's prompt, schema, or metric set changes, re-running the
whole matrix pays to regenerate rows for eight unchanged features. Splicing
replaces just the changed features and carries the rest forward from the
accepted artifact.

Run only the changed features, at the same repetition depth as the accepted
evidence:

```bash
bun run benchmark:ai-models --feature=theme-colors,budget-create --repetitions=3
```

Then splice the result into the accepted artifact with a manifest:

```json
{
  "version": 1,
  "replaced_feature_ids": ["theme-colors", "budget-create"],
  "carry_unregistered_feature_ids": ["receipt-budget-facts"],
  "replacement": { "run_id": "<run id>", "application_commit": "<40 hex>" },
  "output": {
    "run_id": "<new run id>",
    "application_commit": "<40 hex>",
    "generated_at": "<ISO 8601>"
  }
}
```

```bash
bun run benchmark:ai-models:splice --manifest=<path>
```

The splice is offline: it reads the published artifact and a completed private
run directory, and never loads a credential or makes a paid call. It re-derives
the summary, selections, and digest, so the new artifact stands on its own.

**Every carried row is re-validated against the contract the current code
produces.** If a feature's prompt or schema changed since it was measured, the
splice refuses and names it; that feature has to be re-run too. Retired
features that the registry no longer builds cannot be validated at all, so
carrying them requires listing them explicitly in
`carry_unregistered_feature_ids`. Both rules exist so a spliced artifact can
never quietly republish evidence for a contract that no longer exists.

Provenance in the output records which features were carried and which were
replaced, and from which run.
