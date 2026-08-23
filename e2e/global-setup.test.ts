/**
 * global-setup's capture-folder wipe.
 *
 * The wipe exists so `e2e/screenshots/<project>/` mirrors exactly the specs
 * that just ran: without it a deleted or renamed spec leaves an orphaned
 * capture behind forever, and someone later reads a stale image as the live
 * app (the "Receipt Builder" confusion of 2026-08-07).
 *
 * `hasSpecFilter` is the counterweight, and it exists because the wipe took a
 * real bite. On 2026-08-22 a single
 *   CAPTURE_SCREENSHOTS=1 playwright test --project=chromium billing.spec.ts
 * wiped the chromium folder and then wrote back only the 3 billing captures,
 * destroying 183 others. A filtered run does not mirror the project, so it
 * must not claim the folder.
 *
 * The cases below are the argv shapes that actually reach this code, and the
 * two that matter most are the false positives: `--project chromium` (value
 * separated by a space) and `--grep foo` both put a bare word after a flag,
 * and reading either as a spec filter would disable the wipe everywhere.
 */
import { describe, it, expect } from 'vitest';
import { hasSpecFilter, selectedProjectNames } from './global-setup';

const argv = (s: string) => [
  'node',
  'playwright',
  ...s.split(' ').filter(Boolean),
];

describe('hasSpecFilter', () => {
  it('is false for a whole-project capture', () => {
    expect(
      hasSpecFilter(
        argv('test --config=e2e/playwright.config.ts --project=chromium'),
      ),
    ).toBe(false);
  });

  it('is false when the project value is space-separated', () => {
    // The false positive that would silently disable the wipe for every run.
    expect(hasSpecFilter(argv('test --project chromium'))).toBe(false);
  });

  it('is false for other value-taking flags', () => {
    expect(hasSpecFilter(argv('test --project chromium --grep receipts'))).toBe(
      false,
    );
    expect(hasSpecFilter(argv('test --workers 2 --retries 0'))).toBe(false);
  });

  it('is true for a spec path', () => {
    expect(
      hasSpecFilter(
        argv(
          'test --config=e2e/playwright.config.ts --project=chromium e2e/tests/user-flows/billing.spec.ts',
        ),
      ),
    ).toBe(true);
  });

  it('is true for a spec path given with a space-separated project', () => {
    expect(
      hasSpecFilter(
        argv('test --project chromium e2e/tests/user-flows/billing.spec.ts'),
      ),
    ).toBe(true);
  });

  it('is true for a bare filename filter', () => {
    expect(hasSpecFilter(argv('test billing'))).toBe(true);
  });

  it('is false when there is no `test` verb at all', () => {
    expect(hasSpecFilter(argv('--project=chromium'))).toBe(false);
  });
});

describe('selectedProjectNames', () => {
  it('returns the explicit selection', () => {
    expect(
      selectedProjectNames(argv('test --project=chromium'), ['a', 'b']),
    ).toEqual(['chromium']);
  });

  it('returns every project when none is named', () => {
    expect(selectedProjectNames(argv('test'), ['a', 'b'])).toEqual(['a', 'b']);
  });
});
