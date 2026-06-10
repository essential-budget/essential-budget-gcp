import { describe, it, expect } from 'vitest';
import { getInputReady } from './reconciliationInputReady';

describe('getInputReady — Plaid lineage vs active linkage', () => {
  const text = 'a,b,c\n1,2,3';
  const fileNames = ['file1.csv'];
  const accountNames = { 'file1.csv': 'Checking' };

  it('compare-budget: input is NOT ready solely because the budget had Plaid data; needs active linkage', () => {
    expect(
      getInputReady(
        'compare-budget',
        true,
        /* isLinkedPlaidBudget */ false,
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
        /* isLinkedPlaidBudget */ true,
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
        /* isLinkedPlaidBudget */ false,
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
        /* isLinkedPlaidBudget */ false,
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
        /* isLinkedPlaidBudget */ true,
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
        /* isLinkedPlaidBudget */ true,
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
