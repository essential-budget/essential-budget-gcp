#!/bin/bash
# wave-status.sh - the developer-facing view of a run: a progress bar over
# accepted slices, then one line each. Format: the installed
# .claude/skills/build-parallel/files/status-format.md
#
# Usage: scripts/dev/wave-status.sh <plan.md>
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
PLAN="${1:?usage: wave-status.sh <plan.md>}"
node - "$ROOT/$PLAN" <<'JS'
import { readFileSync } from "node:fs";
const plan = readFileSync(process.argv[2], "utf8");
const block = plan.match(/```json plan-graph\n([\s\S]*?)```/);
if (!block) { console.error("no plan-graph in that plan"); process.exit(2); }
const slices = JSON.parse(block[1]).slices ?? [];
// A slice is accepted when the plan's own list marks it DONE. The graph knows
// the total, so the percentage is derived and cannot drift from the plan.
const done = new Set(
  [...plan.matchAll(/^\*\*([A-Z0-9.-]+)[^*]*\*\*[^\n]*- (DONE|ACCEPTED)/gim)].map((m) => m[1]),
);
const counted = slices.filter((s) => s.gate !== "done");
const accepted = slices.filter((s) => s.gate === "done" || done.has(s.id));
const pct = Math.round((accepted.length / slices.length) * 100);
const filled = Math.round((accepted.length / slices.length) * 20);
const waves = [...new Set(slices.map((s) => s.wave))].sort((a, b) => a - b);
const current = waves.find((w) => slices.some((s) => s.wave === w && !(s.gate === "done" || done.has(s.id))));
console.log("");
console.log(
  `[${"█".repeat(filled)}${"░".repeat(20 - filled)}]  ${accepted.length}/${slices.length} slices · ${pct}%   ` +
    `wave ${current ?? waves.at(-1)} of ${waves.at(-1)}`,
);
console.log("");
JS
