import { describe, it, expect } from 'vitest';
import { getInputReady } from './reconciliationInputReady';

describe('getInputReady — Plaid lineage vs a usable bank connection', () => {
  const text = 'a,b,c\n1,2,3';
  const fileNames = ['file1.csv'];
  const accountNames = { 'file1.csv': 'Checking' };

  // `canPullFromBank` is lineage AND active linkage AND a subscription. All
  // three false-cases fall through to the same file-upload path, which is what
  // keeps a bank-created budget usable after the subscription lapses.
  it('auto-resolve: a lapsed subscriber on a bank-linked budget proceeds via file upload', () => {
    expect(
      getInputReady(
        'auto-resolve',
        true,
        /* canPullFromBank */ false,
        text,
        fileNames,
        accountNames,
      ),
    ).toBe(true);
  });

  it('auto-resolve: that same user is not ready until they actually attach a file', () => {
    expect(
      getInputReady(
        'auto-resolve',
        true,
        /* canPullFromBank */ false,
        '',
        [],
        {},
      ),
    ).toBe(false);
  });

  it('compare-budget: input is NOT ready solely because the budget had Plaid data; needs active linkage', () => {
    expect(
      getInputReady(
        'compare-budget',
        true,
        /* canPullFromBank */ false,
        '',
        [],
        {},
      ),
    ).toBe(false);
  });

  it('compare-budget: input IS ready when Plaid is actively linked and integrated AI is on', () => {
    expect(
      getInputReady(
        'compare-budget',
        true,
        /* canPullFromBank */ true,
        '',
        [],
        {},
      ),
    ).toBe(true);
  });

  it('auto-resolve: input is NOT ready without files when Plaid was unlinked', () => {
    expect(
      getInputReady(
        'auto-resolve',
        true,
        /* canPullFromBank */ false,
        '',
        [],
        {},
      ),
    ).toBe(false);
  });

  it('auto-resolve: input is ready via files when Plaid is unlinked but files are provided', () => {
    expect(
      getInputReady(
        'auto-resolve',
        true,
        /* canPullFromBank */ false,
        text,
        fileNames,
        accountNames,
      ),
    ).toBe(true);
  });

  it('auto-resolve: input is ready when Plaid is actively linked and integrated AI is on (no files needed)', () => {
    expect(
      getInputReady(
        'auto-resolve',
        true,
        /* canPullFromBank */ true,
        '',
        [],
        {},
      ),
    ).toBe(true);
  });

  it('auto-resolve: integrated AI off + Plaid linked → not ready (Plaid path requires integrated AI)', () => {
    expect(
      getInputReady(
        'auto-resolve',
        false,
        /* canPullFromBank */ true,
        '',
        [],
        {},
      ),
    ).toBe(false);
  });

  it('auto-resolve: file path requires both text and named files', () => {
    expect(
      getInputReady('auto-resolve', false, false, text, fileNames, {}),
    ).toBe(false);
    expect(
      getInputReady('auto-resolve', false, false, '', fileNames, accountNames),
    ).toBe(false);
    expect(
      getInputReady(
        'auto-resolve',
        false,
        false,
        text,
        fileNames,
        accountNames,
      ),
    ).toBe(true);
  });
});
