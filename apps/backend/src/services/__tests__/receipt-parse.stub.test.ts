/**
 * Parse-stub fixtures cache (receipt plan 1, 10.1) - regression guard for the
 * cross-file isolation fix: the memo must be keyed on E2E_PARSE_FIXTURES_PATH,
 * so a fixtures file pinned by one suite cannot leak into the next (which broke
 * receipt-capture when run after receipt-capture-pdf in one Bun process).
 */

import { describe, it, expect, afterAll } from 'bun:test';
import { writeFileSync, mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { getStubParseResult, STUB_PARSE_DEFAULT } from '../receipt-parse.stub';

const SHA = 'a'.repeat(64);
const dir = mkdtempSync(join(tmpdir(), 'stub-fixtures-'));
const fileA = join(dir, 'a.json');
const fileB = join(dir, 'b.json');
writeFileSync(fileA, JSON.stringify({ [SHA]: { merchant: 'A Mart' } }));
writeFileSync(fileB, JSON.stringify({ [SHA]: { merchant: 'B Mart' } }));

const merchantOf = (r: unknown) => (r as { merchant?: string }).merchant;

afterAll(() => {
  delete process.env.E2E_PARSE_FIXTURES_PATH;
  rmSync(dir, { recursive: true, force: true });
});

describe('getStubParseResult fixtures cache (path-keyed)', () => {
  it('reloads when the fixtures path changes, never serving the stale file', async () => {
    process.env.E2E_PARSE_FIXTURES_PATH = fileA;
    expect(merchantOf(await getStubParseResult(SHA))).toBe('A Mart');

    // Path change must invalidate the memo (the bug returned 'A Mart' here).
    process.env.E2E_PARSE_FIXTURES_PATH = fileB;
    expect(merchantOf(await getStubParseResult(SHA))).toBe('B Mart');
  });

  it('falls back to the default fixture when the path is removed', async () => {
    process.env.E2E_PARSE_FIXTURES_PATH = fileA;
    expect(merchantOf(await getStubParseResult(SHA))).toBe('A Mart');

    // The exact capture-pdf -> capture scenario: the env var is cleared, so the
    // next read must drop the cached file and use the built-in default.
    delete process.env.E2E_PARSE_FIXTURES_PATH;
    expect(await getStubParseResult(SHA)).toEqual(STUB_PARSE_DEFAULT);
  });
});
