#!/usr/bin/env bash
#
# Runs the backend unit suite over an explicit, byte-sorted file list instead
# of handing bun test the directories. bun walks directories in filesystem
# order, which differs between machines (macOS locally, Linux in CI) and even
# between installs, and the suite's one remaining hazard class is order
# sensitivity: bun's module registry can deadlock when route modules and
# process-global mock.module calls interleave in an untested order (D-034,
# D-035). The first CI run of this suite hung in exactly that way under an
# order no local run had ever produced. Pinning the order with LC_ALL=C sort
# makes every machine run the SAME sequence, so the order verified green
# locally is the order CI runs.
#
# The directory set must stay in lockstep with what the old "test" script
# globbed; tests outside it silently never run (see docs: the webhook suite
# was once missed exactly this way).

set -euo pipefail
cd "$(dirname "$0")"

DIRS=(
  src/benchmarks/ai-models
  src/db/__tests__
  src/middleware/__tests__
  src/jobs/__tests__
  src/lib/__tests__
  src/lib/ai-providers/__tests__
  src/lib/services/__tests__
  src/repositories/__tests__
  src/routes/__tests__
  src/routes/webhooks/__tests__
  src/scripts/__tests__
  src/server/__tests__
  src/services/__tests__
  src/services/shopping/__tests__
  src/utils
)

FILES=$(find "${DIRS[@]}" \( -name '*.test.ts' -o -name '*.spec.ts' \) | LC_ALL=C sort)

if [ -z "$FILES" ]; then
  echo "run-unit-tests.sh: no test files found; directory set is wrong" >&2
  exit 1
fi

# PER_FILE_PROCESSES=1 runs every test file in its own bun process. The
# default single process is the stronger contract (it is what catches
# cross-file mock pollution, D-035) and stays the local gate's mode. CI sets
# the flag: on GitHub's runners, and nowhere else reproducible, bun's
# concurrent file preloading races its own test execution and freezes the
# process. The race is probabilistic in the number of files sharing a
# process (full runs froze five times at the same boundary; every subset,
# pair, and staged-import probe passed), so the fix is structural: with one
# file per process there is nothing to preload concurrently and the race
# cannot occur. Proven on the runner by the ci-hang-lab branch: 200 files,
# zero failures, 112 seconds end to end. Each file gets a hard timeout so
# any regression names its file instead of eating the job budget.
if [ "${PER_FILE_PROCESSES:-0}" = "1" ]; then
  # GNU timeout exists on the CI runners; stock macOS lacks it, so fall back
  # to running bare (the per-file hard cap only matters where the race lives).
  if command -v timeout > /dev/null 2>&1; then
    RUN_BOUNDED=(timeout -k 5 120)
  else
    RUN_BOUNDED=()
  fi
  status=0
  for f in $FILES; do
    echo "▶ $f"
    if ! "${RUN_BOUNDED[@]}" bun test --preload ./test-preload.ts "$@" "$f"; then
      status=1
      echo "FILE FAILED: $f"
    fi
  done
  exit "$status"
fi

# Forward caller flags to bun test. The loop gate's diff-coverage leg invokes
# `bun run test -- --coverage --coverage-reporter=lcov --coverage-dir=coverage`;
# before this forwarding existed the flags were silently dropped, no fresh
# lcov was written, and the coverage checker judged diffs against whatever
# stale coverage/lcov.info was lying around (wrong line numbers both ways:
# false reds on moved lines AND false greens on genuinely untested code).
# diff-coverage.sh now also fails hard if the lcov is not fresher than the
# run, so a regression here turns the gate red instead of silently lying.
# shellcheck disable=SC2086
exec bun test --preload ./test-preload.ts "$@" $FILES
