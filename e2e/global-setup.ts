/**
 * Global setup: on a capture run (CAPTURE_SCREENSHOTS set), wipe the
 * auto-capture folder of every project this invocation runs, so
 * `e2e/screenshots/<project>/` always mirrors exactly the specs that just
 * ran. Without this, capture runs only add and overwrite: deleted or renamed
 * specs leave orphaned screenshots behind forever (the "Receipt Builder"
 * confusion of 2026-08-07, where July captures of a deleted surface were
 * mistaken for the live app).
 *
 * Scope rules:
 * - Only the SELECTED projects' folders are wiped (the docs pipeline runs
 *   its four projects as sequential invocations; wiping everything would
 *   delete the previous project's fresh captures mid-pipeline).
 * - The shared `screenshots/docs/` pool is NEVER wiped: captureDocShot's
 *   apply-cache accumulates across sessions by design (captures from many
 *   specs compose the full documentation set). Project names never collide
 *   with it, so wiping only project folders cannot touch it.
 *
 * This runs once, in the Playwright CLI process, where process.argv still
 * carries the real `--project` selection (worker processes do not).
 */

import { existsSync, rmSync } from 'fs';
import { join } from 'path';
import type { FullConfig } from '@playwright/test';
import { screenshotRoot, screenshotSlug } from './utils/screenshots';

/** The `--project a --project=b` selection; empty means "all projects". */
export function selectedProjectNames(
  argv: readonly string[],
  allNames: readonly string[],
): string[] {
  const picked: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--project' && argv[i + 1]) {
      picked.push(argv[i + 1]);
    } else if (arg.startsWith('--project=')) {
      picked.push(arg.slice('--project='.length));
    }
  }
  return picked.length > 0 ? picked : [...allNames];
}

/**
 * True when the invocation narrows the run to particular specs, e.g.
 * `playwright test --project=chromium e2e/tests/user-flows/billing.spec.ts`.
 *
 * Playwright's spec filters are POSITIONAL: anything after `test` that is not
 * a flag and is not a flag's value. This deliberately only has to be right
 * about "is there a filter at all", never about what the filter matches.
 */
export function hasSpecFilter(argv: readonly string[]): boolean {
  const takesValue = new Set([
    '--project',
    '--config',
    '-c',
    '--grep',
    '-g',
    '--grep-invert',
    '--reporter',
    '--workers',
    '-j',
    '--retries',
    '--repeat-each',
    '--shard',
    '--timeout',
    '--output',
    '--max-failures',
    '--global-timeout',
  ]);
  const start = argv.indexOf('test');
  if (start === -1) return false;
  for (let i = start + 1; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('-')) {
      if (takesValue.has(arg)) i++;
      continue;
    }
    return true;
  }
  return false;
}

export default function globalSetup(config: FullConfig): void {
  if (!process.env.CAPTURE_SCREENSHOTS) return;

  // A FILTERED capture must not wipe. The folder's contract is that it
  // mirrors exactly the specs that just ran, and wiping is what keeps a
  // deleted or renamed spec from leaving an orphan behind forever. But a run
  // narrowed to one spec does not represent the project: wiping then refilling
  // only the filtered specs DESTROYS the rest of the set.
  //
  // This is not hypothetical. On 2026-08-22 a single
  // `CAPTURE_SCREENSHOTS=1 playwright test --project=chromium billing.spec.ts`
  // took the chromium folder from 186 captures to 3, silently, and the loss
  // was only noticed because someone tried to open one of the other 183.
  if (hasSpecFilter(process.argv)) {
    console.log(
      'capture run: spec filter present, NOT wiping any project folder.\n' +
        '  A filtered run does not mirror the project, so wiping would delete\n' +
        '  captures the run cannot replace. New captures overwrite in place;\n' +
        '  re-run without a filter to get a folder that mirrors the suite.',
    );
    return;
  }

  const allNames = config.projects.map((p) => p.name);
  for (const name of selectedProjectNames(process.argv, allNames)) {
    const dir = join(screenshotRoot, screenshotSlug(name));
    if (existsSync(dir)) {
      rmSync(dir, { recursive: true, force: true });
      console.log(`capture run: wiped stale ${dir}`);
    }
  }
}
