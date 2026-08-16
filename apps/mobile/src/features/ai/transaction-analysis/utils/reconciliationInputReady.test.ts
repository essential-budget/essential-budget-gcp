import { describe, it, expect } from 'vitest';
import { getInputReady } from './reconciliationInputReady';

describe('getInputReady - Plaid lineage vs a usable bank connection', () => {
  const text = 'a,b,c\n1,2,3';
  const fileNames = ['file1.csv'];
  const accountNames = { 'file1.csv': 'Checking' };

  // `canPullFromBank` is lineage AND active linkage AND a subscription. All
  // three false-cases fall through to the same file-upload path, which is what
  // keeps a bank-created budget usable after the subscription lapses.
  it('a lapsed subscriber on a bank-linked budget proceeds via file upload', () => {
    expect(
      getInputReady(/* canPullFromBank */ false, text, fileNames, accountNames),
    ).toBe(true);
  });

  it('that same user is not ready until they actually attach a file', () => {
    expect(getInputReady(/* canPullFromBank */ false, '', [], {})).toBe(false);
  });

  it('input is NOT ready solely because the budget had Plaid data; needs active linkage', () => {
    expect(getInputReady(/* canPullFromBank */ false, '', [], {})).toBe(false);
  });

  it('input IS ready when the bank is usable, with no files needed', () => {
    expect(getInputReady(/* canPullFromBank */ true, '', [], {})).toBe(true);
  });

  it('input is ready via files when Plaid is unlinked but files are provided', () => {
    expect(
      getInputReady(/* canPullFromBank */ false, text, fileNames, accountNames),
    ).toBe(true);
  });

  it('the file path requires both text and named files', () => {
    expect(getInputReady(false, text, fileNames, {})).toBe(false);
    expect(getInputReady(false, '', fileNames, accountNames)).toBe(false);
    expect(getInputReady(false, text, fileNames, accountNames)).toBe(true);
  });
});
