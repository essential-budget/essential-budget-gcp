#!/usr/bin/env bun
/**
 * Renders a RECONSTRUCTED receipt fixture image from its printed-text source.
 *
 * Most of the golden corpus is real photographs (see golden/ATTRIBUTION.md).
 * A reconstruction exists for one case the photo corpus cannot cover: an
 * in-store grocery receipt, where every line is a 10-14 character abbreviation
 * printed next to an exact product code. Real receipts of that kind carry the
 * shopper's PII (card digits, store/register/transaction numbers, sometimes an
 * address), so they belong in the gitignored `golden-local/` and can never be
 * committed. The reconstruction prints the abbreviations, product codes and
 * per-line marks recorded in the defect log, and nothing identifying.
 *
 * `<name>.printed.txt` IS the ground truth: it is rendered verbatim, so the
 * expected values can be read off a text file in review instead of squinting
 * at a JPEG. The rendering reuses the benchmark corpus renderer, so the fixture
 * is produced by the same code path as every other generated document.
 *
 * Rasterization is fontconfig-dependent, so re-rendering on another machine
 * does not reproduce the committed bytes; the committed JPEG is the fixture,
 * this script is how it was made and how to change it.
 *
 * Usage from the repository root:
 *   bun scripts/testing/receipt-golden/build-reconstructed-fixture.ts grocery-abbreviated-upc
 */

import { readFile, writeFile } from 'fs/promises';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { renderSyntheticImage } from '../../../apps/backend/src/benchmarks/ai-models/synthetic-document-renderer';

const GOLDEN_DIR = join(dirname(fileURLToPath(import.meta.url)), 'golden');

/** Fixture names are file stems; nothing path-like may reach the join. */
const FIXTURE_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * The printed lines of a reconstructed fixture, exactly as they are rendered.
 * Trailing blank lines are dropped so the image has no empty tail; every other
 * line (including the blank separators a receipt prints) survives verbatim.
 */
export function readPrintedFixtureLines(source: string): string[] {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  while (lines.length > 0 && lines[lines.length - 1]!.trim() === '') {
    lines.pop();
  }
  if (lines.length === 0) {
    throw new Error('A reconstructed fixture must print at least one line.');
  }
  return lines;
}

/**
 * The corpus directory is a parameter so a test can build into a throwaway
 * directory: the alternative is a test that overwrites the committed fixture.
 */
export function printedFixturePath(
  name: string,
  goldenDir: string = GOLDEN_DIR,
): string {
  if (!FIXTURE_NAME.test(name)) {
    throw new Error('Unknown reconstructed fixture name.');
  }
  return join(goldenDir, `${name}.printed.txt`);
}

export async function buildReconstructedFixture(
  name: string,
  goldenDir: string = GOLDEN_DIR,
): Promise<string> {
  const lines = readPrintedFixtureLines(
    await readFile(printedFixturePath(name, goldenDir), 'utf8'),
  );
  const rendered = await renderSyntheticImage([lines]);
  const target = join(goldenDir, `${name}.jpg`);
  await writeFile(target, Buffer.from(rendered.imageBase64, 'base64'));
  return target;
}

/** Where the command line reports to, so a test can read what it printed. */
export type ReconstructedFixtureIo = {
  writeOut: (text: string) => unknown;
  writeError: (text: string) => unknown;
};

const PROCESS_IO: ReconstructedFixtureIo = {
  writeOut: process.stdout.write.bind(process.stdout),
  writeError: process.stderr.write.bind(process.stderr),
};

/**
 * The whole command line, including its exit codes: 2 for a missing argument,
 * 1 for an unknown name or an unreadable source, 0 with the written path.
 *
 * Exported because a test can never enter the `import.meta.main` block below
 * (`import.meta.main` is false for an imported module), so that block forwards
 * to here and holds no logic of its own.
 */
export async function runReconstructedFixtureCli(
  argv: string[] = process.argv.slice(2),
  io: ReconstructedFixtureIo = PROCESS_IO,
  goldenDir: string = GOLDEN_DIR,
): Promise<number> {
  const name = argv[0];
  if (!name) {
    io.writeError('Usage: bun build-reconstructed-fixture.ts <fixture-name>\n');
    return 2;
  }
  try {
    io.writeOut(`${await buildReconstructedFixture(name, goldenDir)}\n`);
    return 0;
  } catch (error: unknown) {
    io.writeError(`${String(error)}\n`);
    return 1;
  }
}

if (import.meta.main) process.exitCode = await runReconstructedFixtureCli();
