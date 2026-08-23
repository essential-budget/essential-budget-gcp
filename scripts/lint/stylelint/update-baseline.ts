/**
 * Regenerates `.stylelint-baseline.json` for eb/font-size-requires-unitless-line-height
 * from the current tree: every block that would fail the rule today, keyed by
 * file and block, so the rule errors only on new ones. Run via
 * `bun run lint:styles:baseline <glob>`; commit the result.
 *
 * Reads the committed `.stylelintrc.json` and lints with the rule's baseline
 * option removed, so the whole current state is captured.
 */
import fs from 'node:fs';
import path from 'node:path';
import stylelint from 'stylelint';
import {
  fileKeyFor,
  ruleName,
} from './font-size-requires-unitless-line-height.mjs';

const CONFIG = path.resolve(process.cwd(), '.stylelintrc.json');
const BASELINE = path.resolve(process.cwd(), '.stylelint-baseline.json');
const files = process.argv.slice(2);
if (files.length === 0) {
  console.error(
    'usage: bun scripts/lint/stylelint/update-baseline.ts "<glob>" [...]',
  );
  process.exit(2);
}

const config = JSON.parse(fs.readFileSync(CONFIG, 'utf8'));
if (!(ruleName in (config.rules ?? {}))) {
  console.error(`${ruleName} is not configured in .stylelintrc.json`);
  process.exit(2);
}
config.rules[ruleName] = true;

const { results } = await stylelint.lint({
  files,
  config,
  configBasedir: path.dirname(CONFIG),
});

const next: Record<string, string[]> = {};
for (const result of results) {
  const blocks = result.warnings
    .filter((w) => w.rule === ruleName)
    .map((w) => /^"(.*)" sets font-size/.exec(w.text)?.[1])
    .filter((b): b is string => typeof b === 'string');
  if (blocks.length === 0) continue;
  next[fileKeyFor(result.source, path.basename(BASELINE))] = [
    ...new Set(blocks),
  ].sort();
}

const previous: Record<string, string[]> = fs.existsSync(BASELINE)
  ? JSON.parse(fs.readFileSync(BASELINE, 'utf8'))
  : {};
const flat = (b: Record<string, string[]>) =>
  new Set(Object.entries(b).flatMap(([f, ks]) => ks.map((k) => `${f}::${k}`)));
const before = flat(previous);
const after = flat(next);
const added = [...after].filter((k) => !before.has(k)).length;
const removed = [...before].filter((k) => !after.has(k)).length;

const sorted = Object.fromEntries(
  Object.keys(next)
    .sort()
    .map((f) => [f, next[f]]),
);
fs.writeFileSync(BASELINE, `${JSON.stringify(sorted, null, 2)}\n`);
console.log(
  `${path.basename(BASELINE)}: ${after.size} baselined blocks in ${Object.keys(sorted).length} files (+${added} / -${removed} vs the previous baseline)`,
);
