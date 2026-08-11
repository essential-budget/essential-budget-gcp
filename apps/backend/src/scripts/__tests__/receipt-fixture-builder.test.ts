/**
 * The tool that renders a reconstructed receipt fixture from its printed-text
 * source. It writes into the committed corpus, so its name guard is the thing
 * that keeps a caller from writing anywhere else, and every test here builds
 * into a throwaway directory instead of the real one.
 */
import { describe, expect, it } from 'bun:test';
import { mkdtemp, readFile, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  buildReconstructedFixture,
  printedFixturePath,
  runReconstructedFixtureCli,
  type ReconstructedFixtureIo,
} from '../../../../../scripts/testing/receipt-golden/build-reconstructed-fixture';

const PROBE = 'probe-fixture';
const PROBE_SOURCE = 'WALMART SUPERCENTER\nSBR 8OZ PN 040822346130 F 2.97 N\n';

/** Every JPEG starts with the same three bytes, whatever rendered it. */
const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff]);

async function withPrintedSource(
  run: (dir: string) => Promise<void>,
  source: string = PROBE_SOURCE,
): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'receipt-fixture-'));
  try {
    await writeFile(join(dir, `${PROBE}.printed.txt`), source);
    await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function captureIo(): {
  io: ReconstructedFixtureIo;
  out: string[];
  errors: string[];
} {
  const out: string[] = [];
  const errors: string[] = [];
  return {
    io: {
      writeOut: (text) => out.push(text),
      writeError: (text) => errors.push(text),
    },
    out,
    errors,
  };
}

describe('reconstructed fixture builder', () => {
  it('refuses any name that is not a plain fixture stem', () => {
    // The name is joined onto a directory path, so anything path-like has to
    // be refused before the join, not sanitized after it.
    for (const name of [
      '../grocery',
      'golden/../../grocery',
      'a/b',
      '/etc/passwd',
      'Grocery',
      'grocery_abbreviated',
      'grocery-',
      '',
    ]) {
      expect(() => printedFixturePath(name)).toThrow(
        'Unknown reconstructed fixture name',
      );
    }
  });

  it('resolves a valid name inside the committed corpus', async () => {
    const path = printedFixturePath('grocery-abbreviated-upc');

    expect(path).toEndWith(
      '/scripts/testing/receipt-golden/golden/grocery-abbreviated-upc.printed.txt',
    );
    // The default really is the corpus the suite reads, not a path that
    // merely looks like it.
    expect((await readFile(path, 'utf8')).length).toBeGreaterThan(0);
  });

  it('renders the printed source into a JPEG beside it', async () => {
    await withPrintedSource(async (dir) => {
      const target = await buildReconstructedFixture(PROBE, dir);

      expect(target).toBe(join(dir, `${PROBE}.jpg`));
      const rendered = await readFile(target);
      expect(rendered.subarray(0, 3)).toEqual(JPEG_MAGIC);
      expect(rendered.byteLength).toBeGreaterThan(1_000);
    });
  });

  it('reports the written path and exits 0', async () => {
    await withPrintedSource(async (dir) => {
      const { io, out, errors } = captureIo();

      expect(await runReconstructedFixtureCli([PROBE], io, dir)).toBe(0);
      expect(out).toEqual([`${join(dir, `${PROBE}.jpg`)}\n`]);
      expect(errors).toEqual([]);
    });
  });

  it('exits 2 on a missing name and 1 on a name it cannot build', async () => {
    await withPrintedSource(async (dir) => {
      const missing = captureIo();
      expect(await runReconstructedFixtureCli([], missing.io, dir)).toBe(2);
      expect(missing.errors[0]).toContain(
        'Usage: bun build-reconstructed-fixture.ts <fixture-name>',
      );
      expect(missing.out).toEqual([]);

      const traversal = captureIo();
      expect(
        await runReconstructedFixtureCli(['../grocery'], traversal.io, dir),
      ).toBe(1);
      expect(traversal.errors[0]).toContain(
        'Unknown reconstructed fixture name',
      );

      const absent = captureIo();
      expect(
        await runReconstructedFixtureCli(['no-such-fixture'], absent.io, dir),
      ).toBe(1);
      expect(absent.errors[0]).toContain('no-such-fixture.printed.txt');
      expect(absent.out).toEqual([]);
    });
  });

  it('exits 1 when the printed source has nothing to render', async () => {
    await withPrintedSource(async (dir) => {
      const { io, errors } = captureIo();

      expect(await runReconstructedFixtureCli([PROBE], io, dir)).toBe(1);
      expect(errors[0]).toContain('at least one line');
    }, '\n   \n');
  });
});
