/**
 * Theme list preview fields (palette / headingFont / bodyFont).
 *
 * The theme picker renders palette swatches and font previews on its rows.
 * Community rows get the fields from fn_search_public_themes (migration 120);
 * own-theme rows get them extracted from theme_data by the repository. Both
 * paths must tolerate themes without palette or typography data: empty array
 * and null fonts, never undefined shapes that break the shared schema.
 *
 * The fake sql client is INJECTED as `transactionClient` rather than installed
 * with mock.module, for the same reason as community-search-filters.test.ts:
 * bun test shares one process across files and a module mock would leak.
 */

import { describe, it, expect } from 'bun:test';
import type postgres from 'postgres';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.NODE_ENV ||= 'test';

import { createThemeRepository } from '../theme.repository';

const USER_ID = '11111111-1111-4111-8111-111111111111';

/** Fake sql client that answers each tagged-template call from a queue. */
function makeQueuedSql(results: unknown[][]) {
  let call = 0;
  const tag = (_strings: TemplateStringsArray, ..._args: unknown[]) =>
    Promise.resolve(results[call++] ?? []);
  return tag as unknown as postgres.TransactionSql;
}

function publicRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 't1',
    name: 'Calm',
    description: null,
    creator_id: 'c1',
    creator_username: 'someone',
    like_count: 1,
    download_count: 1,
    created_at: new Date('2026-01-01T00:00:00Z'),
    is_liked: false,
    is_bookmarked: false,
    palette: ['#111111', '#222222'],
    heading_font: 'Lora',
    body_font: 'Inter',
    total_count: '1',
    ...overrides,
  };
}

function ownRow(themeData: Record<string, unknown>) {
  return {
    id: 't1',
    user_id: USER_ID,
    name: 'Mine',
    description: null,
    style_preset: null,
    theme_data: themeData,
    is_ai_generated: false,
    is_public: false,
    is_revoked: false,
    like_count: 0,
    download_count: 0,
    version: 1,
    data_updated_at: new Date('2026-01-01T00:00:00Z'),
    created_at: new Date('2026-01-01T00:00:00Z'),
    updated_at: new Date('2026-01-01T00:00:00Z'),
  };
}

describe('searchPublic preview fields', () => {
  it('maps palette and fonts from the search function columns', async () => {
    const repo = createThemeRepository({
      transactionClient: makeQueuedSql([[publicRow()]]),
    });
    const { themes } = await repo.searchPublic(USER_ID);

    expect(themes[0].palette).toEqual(['#111111', '#222222']);
    expect(themes[0].headingFont).toBe('Lora');
    expect(themes[0].bodyFont).toBe('Inter');
  });

  it('normalizes a theme without preview data to empty palette and null fonts', async () => {
    const repo = createThemeRepository({
      transactionClient: makeQueuedSql([
        [publicRow({ palette: null, heading_font: null, body_font: null })],
      ]),
    });
    const { themes } = await repo.searchPublic(USER_ID);

    expect(themes[0].palette).toEqual([]);
    expect(themes[0].headingFont).toBeNull();
    expect(themes[0].bodyFont).toBeNull();
  });
});

describe('findByUserId preview fields (extracted from theme_data)', () => {
  it('extracts the light-mode palette and fonts', async () => {
    const repo = createThemeRepository({
      transactionClient: makeQueuedSql([
        [
          ownRow({
            light: {
              colors: { palette: ['#aaaaaa', '#bbbbbb', '#cccccc'] },
              typography: { heading: 'Playfair Display', body: 'Open Sans' },
            },
          }),
        ],
        [], // bookmarks lookup
      ]),
    });
    const themes = await repo.findByUserId(USER_ID);

    expect(themes[0].palette).toEqual(['#aaaaaa', '#bbbbbb', '#cccccc']);
    expect(themes[0].headingFont).toBe('Playfair Display');
    expect(themes[0].bodyFont).toBe('Open Sans');
  });

  it('yields empty palette and null fonts when the light branch is missing', async () => {
    const repo = createThemeRepository({
      transactionClient: makeQueuedSql([[ownRow({})], []]),
    });
    const themes = await repo.findByUserId(USER_ID);

    expect(themes[0].palette).toEqual([]);
    expect(themes[0].headingFont).toBeNull();
    expect(themes[0].bodyFont).toBeNull();
  });

  it('tolerates malformed branches: non-array palette, empty-string fonts, junk entries', async () => {
    const repo = createThemeRepository({
      transactionClient: makeQueuedSql([
        [
          ownRow({
            light: {
              colors: { palette: 'not-an-array' },
              typography: { heading: '', body: 42 },
            },
          }),
        ],
        [],
      ]),
    });
    const themes = await repo.findByUserId(USER_ID);

    expect(themes[0].palette).toEqual([]);
    expect(themes[0].headingFont).toBeNull();
    expect(themes[0].bodyFont).toBeNull();

    const mixed = createThemeRepository({
      transactionClient: makeQueuedSql([
        [
          ownRow({
            light: { colors: { palette: ['#dddddd', 7, null, '#eeeeee'] } },
          }),
        ],
        [],
      ]),
    });
    const mixedThemes = await mixed.findByUserId(USER_ID);
    expect(mixedThemes[0].palette).toEqual(['#dddddd', '#eeeeee']);
  });
});
