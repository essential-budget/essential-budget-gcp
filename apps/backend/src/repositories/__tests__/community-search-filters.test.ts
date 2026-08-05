/**
 * Community search filters for themes and icon sets.
 *
 * The picker offers Bookmarked and Liked checkboxes. Only Bookmarked was ever
 * sent to the API and only Bookmarked was implemented, so ticking Liked moved
 * the badge count and nothing else.
 *
 * Both filters now run inside `fn_search_public_*`, ahead of its LIMIT and its
 * COUNT(*) OVER(). They used to run in application code over the rows the
 * already-paginated query returned, which gave two wrong answers whenever a
 * filter was on: a page of 20 could come back holding 3 rows, and totalCount
 * reported the unfiltered total, so a caller could neither size nor page the
 * result. What the repository must now do is pass the flags down and return
 * the rows unchanged.
 *
 * The fake sql client is INJECTED as `transactionClient` rather than installed
 * with mock.module. bun test shares one process across files, and
 * mock.module('../../db/config') is global, so mocking it here breaks every
 * other repository suite in the run.
 */

import { describe, it, expect, beforeEach } from 'bun:test';
import type postgres from 'postgres';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.NODE_ENV ||= 'test';

import { createThemeRepository } from '../theme.repository';
import { createIconSetRepository } from '../icon-set.repository';

const USER_ID = '11111111-1111-4111-8111-111111111111';

const rowsToReturn: { value: unknown[] } = { value: [] };
/** Values interpolated into the tagged template, in order. */
const boundParams: unknown[] = [];

function makeFakeSql() {
  const tag = (_strings: TemplateStringsArray, ...args: unknown[]) => {
    boundParams.length = 0;
    boundParams.push(...args);
    return Promise.resolve(rowsToReturn.value);
  };
  return tag as unknown as postgres.TransactionSql;
}

function themeRow(name: string, liked: boolean, bookmarked: boolean) {
  return {
    id: name,
    name,
    description: null,
    creator_id: 'c1',
    creator_username: 'someone',
    like_count: 1,
    download_count: 1,
    created_at: new Date('2026-01-01T00:00:00Z'),
    is_liked: liked,
    is_bookmarked: bookmarked,
    // The function's own count, already filtered.
    total_count: '1',
  };
}

function iconSetRow(name: string, liked: boolean, bookmarked: boolean) {
  return {
    ...themeRow(name, liked, bookmarked),
    icon_style: 'rounded',
    icon_count: 4,
    line_thickness: 'medium',
    corner_smoothing: 50,
    use_defaults: true,
  };
}

const searchThemes = (bookmarkedOnly?: boolean, likedOnly?: boolean) =>
  createThemeRepository({ transactionClient: makeFakeSql() }).searchPublic(
    USER_ID,
    undefined,
    'popular',
    20,
    0,
    bookmarkedOnly,
    likedOnly,
  );

const searchIconSets = (bookmarkedOnly?: boolean, likedOnly?: boolean) =>
  createIconSetRepository({ transactionClient: makeFakeSql() }).searchPublic(
    USER_ID,
    undefined,
    'popular',
    20,
    0,
    bookmarkedOnly,
    likedOnly,
  );

describe('community search filters', () => {
  beforeEach(() => {
    rowsToReturn.value = [];
    boundParams.length = 0;
  });

  describe('themes', () => {
    it('passes both filter flags down to the function', async () => {
      await searchThemes(true, true);

      // userId, query, sortBy, limit, offset, bookmarkedOnly, likedOnly
      expect(boundParams.slice(5)).toEqual([true, true]);
    });

    it('sends false rather than undefined when a filter is off', async () => {
      await searchThemes();

      // undefined would bind as NULL, and `NOT NULL OR ...` is NULL rather
      // than true, so an unfiltered search would silently return nothing.
      expect(boundParams.slice(5)).toEqual([false, false]);
    });

    it('sends liked alone', async () => {
      await searchThemes(undefined, true);

      expect(boundParams.slice(5)).toEqual([false, true]);
    });

    it('returns the rows the function gave it, without re-filtering', async () => {
      // A liked-only search: the function has already excluded the rest.
      rowsToReturn.value = [themeRow('liked-one', true, false)];

      const { themes } = await searchThemes(undefined, true);

      expect(themes.map((t) => t.id)).toEqual(['liked-one']);
    });

    it('reports the function total, which is now the filtered total', async () => {
      rowsToReturn.value = [themeRow('liked-one', true, false)];

      const { totalCount } = await searchThemes(undefined, true);

      expect(totalCount).toBe(1);
    });

    it('carries the like and bookmark flags through to the caller', async () => {
      rowsToReturn.value = [themeRow('both', true, true)];

      const { themes } = await searchThemes();

      expect(themes[0].isLiked).toBe(true);
      expect(themes[0].isBookmarked).toBe(true);
    });

    it('handles an empty result', async () => {
      const { themes, totalCount } = await searchThemes(true, true);

      expect(themes).toEqual([]);
      expect(totalCount).toBe(0);
    });
  });

  describe('icon sets', () => {
    it('passes both filter flags down to the function', async () => {
      await searchIconSets(true, true);

      expect(boundParams.slice(5)).toEqual([true, true]);
    });

    it('sends false rather than undefined when a filter is off', async () => {
      await searchIconSets();

      expect(boundParams.slice(5)).toEqual([false, false]);
    });

    it('returns the rows the function gave it, without re-filtering', async () => {
      rowsToReturn.value = [iconSetRow('liked-set', true, false)];

      const { iconSets, totalCount } = await searchIconSets(undefined, true);

      expect(iconSets.map((s) => s.id)).toEqual(['liked-set']);
      expect(totalCount).toBe(1);
    });
  });
});
