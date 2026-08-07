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

export default function globalSetup(config: FullConfig): void {
  if (!process.env.CAPTURE_SCREENSHOTS) return;
  const allNames = config.projects.map((p) => p.name);
  for (const name of selectedProjectNames(process.argv, allNames)) {
    const dir = join(screenshotRoot, screenshotSlug(name));
    if (existsSync(dir)) {
      rmSync(dir, { recursive: true, force: true });
      console.log(`capture run: wiped stale ${dir}`);
    }
  }
}
