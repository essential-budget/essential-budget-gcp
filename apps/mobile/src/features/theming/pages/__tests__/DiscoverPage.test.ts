/**
 * Unit tests for the Discover page visibility helpers (KEEP 4).
 *
 * Two pure helpers drive the rendering decisions:
 *
 *   - `shouldHideGroup(data, loading)` -- a single Discover group hides
 *     itself once a fetch has confirmed emptiness for every fetched
 *     period. The product treats an empty default-period response as
 *     an empty group; the user does not navigate tabs to discover
 *     content that the default view says is missing.
 *   - `shouldShowPageEmpty(...)` -- the page-level "no featured content
 *     yet" message fires when all three groups would self-hide.
 *
 * History: an earlier rule hid a group as soon as ANY one fetched
 * period was empty + no period had data, which on default load
 * produced a blank IonContent (all three groups hid simultaneously
 * but the page-level fall-through required exhaustive emptying so
 * nothing rendered). A second attempt tightened the group rule to
 * "all four fetched, all empty," which fixed the blank page but
 * caused the section to vanish when the user clicked through every
 * tab. The current pair re-runs the eager hide AND syncs the page-
 * level gate with it so the empty surface always falls through to
 * the EmptyListMessage instead of leaving the user with nothing.
 */

import { describe, it, expect } from 'vitest';
import {
  shouldHideGroup,
  shouldShowPageEmpty,
  type PeriodMap,
} from '../DiscoverPage';

describe('shouldHideGroup', () => {
  it('does not hide while still loading', () => {
    const data: PeriodMap<number> = { week: [] };
    expect(shouldHideGroup(data, true)).toBe(false);
  });

  it('does not hide before any period has been fetched', () => {
    expect(shouldHideGroup({} as PeriodMap<number>, false)).toBe(false);
  });

  it('hides as soon as the default-fetched period comes back empty', () => {
    // Pre-fix the old "fetchedPeriods.length > 0 && !anyHasData" condition
    // hid here as well -- the section disappeared from the home view as
    // soon as the week query returned []. That's what the user expects:
    // empty default view = empty group, no tab-navigation required.
    const data: PeriodMap<number> = { week: [] };
    expect(shouldHideGroup(data, false)).toBe(true);
  });

  it('does not hide when at least one fetched period has content', () => {
    const data: PeriodMap<number> = { week: [], year: [1, 2, 3] };
    expect(shouldHideGroup(data, false)).toBe(false);
  });

  it('hides after all four periods have been fetched and all are empty', () => {
    const data: PeriodMap<number> = { day: [], week: [], month: [], year: [] };
    expect(shouldHideGroup(data, false)).toBe(true);
  });

  it('does not hide when all four periods fetched but one has content', () => {
    const data: PeriodMap<number> = {
      day: [],
      week: [],
      month: [],
      year: [42],
    };
    expect(shouldHideGroup(data, false)).toBe(false);
  });
});

describe('shouldShowPageEmpty', () => {
  function fullEmpty<T>(): PeriodMap<T> {
    return { day: [], week: [], month: [], year: [] };
  }

  it('fires on default load when every group came back empty for the default period', () => {
    // Mirrors the symptom the original blank-page bug had: all three
    // groups fetched their default period, all returned empty, and the
    // page rendered nothing. The page-level gate now fires here too so
    // the user sees the EmptyListMessage instead of a blank IonContent.
    const empty: PeriodMap<unknown> = { week: [] };
    expect(shouldShowPageEmpty(empty, false, empty, false, empty, false)).toBe(
      true,
    );
  });

  it('does not fire while any group is still loading', () => {
    const empty: PeriodMap<unknown> = { week: [] };
    expect(shouldShowPageEmpty(empty, true, empty, false, empty, false)).toBe(
      false,
    );
  });

  it('fires when every group has been exhaustively explored and all periods are empty', () => {
    expect(
      shouldShowPageEmpty(
        fullEmpty(),
        false,
        fullEmpty(),
        false,
        fullEmpty(),
        false,
      ),
    ).toBe(true);
  });

  it('does not fire when any group has content in any period', () => {
    const withContent: PeriodMap<{ id: string }> = {
      day: [],
      week: [],
      month: [{ id: 'something' }],
      year: [],
    };
    expect(
      shouldShowPageEmpty(
        fullEmpty(),
        false,
        withContent,
        false,
        fullEmpty(),
        false,
      ),
    ).toBe(false);
  });

  it('does not fire when one group still has un-fetched periods', () => {
    // Group with content fetched only for `day` (which has data) keeps the
    // page-level message away even if other groups are exhaustively empty.
    const partialContent: PeriodMap<{ id: string }> = {
      day: [{ id: 'one' }],
    };
    expect(
      shouldShowPageEmpty(
        fullEmpty(),
        false,
        partialContent,
        false,
        fullEmpty(),
        false,
      ),
    ).toBe(false);
  });
});
