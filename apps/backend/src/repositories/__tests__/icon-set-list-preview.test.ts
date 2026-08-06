/**
 * Icon set list preview icons.
 *
 * The icon-set picker renders each row's first five generated icons.
 * Community rows get preview_icons from fn_search_public_icon_sets
 * (migration 122); own-set rows get the same aggregation inlined in
 * findByUserId. Every path must run the jsonb output through the shared
 * sanitizer: malformed rows degrade to "no preview", never a crash.
 *
 * The fake sql client is INJECTED as `transactionClient` rather than
 * installed with mock.module, for the same reason as
 * community-search-filters.test.ts: bun test shares one process across files
 * and a module mock would leak.
 */

import { describe, it, expect } from 'bun:test';
import type postgres from 'postgres';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.NODE_ENV ||= 'test';

import { createIconSetRepository } from '../icon-set.repository';

const USER_ID = '11111111-1111-4111-8111-111111111111';

/** Fake sql client that answers each tagged-template call from a queue. */
function makeQueuedSql(results: unknown[][]) {
  let call = 0;
  const tag = (_strings: TemplateStringsArray, ..._args: unknown[]) =>
    Promise.resolve(results[call++] ?? []);
  return tag as unknown as postgres.TransactionSql;
}

const PREVIEW_ICONS = [
  { id: 'i1', key: 'groceries', svg: '<svg>1</svg>' },
  { id: 'i2', key: 'rent', svg: '<svg>2</svg>' },
];

function ownRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 's1',
    creator_id: USER_ID,
    name: 'Mine',
    description: null,
    icon_style: null,
    line_thickness: 'thick',
    corner_smoothing: 0,
    use_defaults: false,
    is_public: false,
    is_revoked: false,
    like_count: 0,
    download_count: 0,
    icon_count: 12,
    version: 1,
    icons_updated_at: new Date('2026-01-01T00:00:00Z'),
    created_at: new Date('2026-01-01T00:00:00Z'),
    updated_at: new Date('2026-01-01T00:00:00Z'),
    username: 'james',
    preview_icons: PREVIEW_ICONS,
    ...overrides,
  };
}

function publicRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 's2',
    name: 'Community Set',
    description: null,
    icon_style: null,
    icon_count: 30,
    creator_id: 'c1',
    creator_username: 'someone',
    like_count: 3,
    download_count: 5,
    created_at: new Date('2026-01-01T00:00:00Z'),
    is_liked: false,
    is_bookmarked: false,
    preview_icons: PREVIEW_ICONS,
    total_count: '1',
    ...overrides,
  };
}

function topRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 's3',
    name: 'Top Set',
    description: null,
    icon_style: null,
    icon_count: 20,
    like_count: 9,
    period_likes: '4',
    is_liked: true,
    creator_username: 'someone',
    preview_icons: PREVIEW_ICONS,
    ...overrides,
  };
}

describe('findByUserId preview icons', () => {
  it('maps preview_icons onto own-set list items', async () => {
    const repo = createIconSetRepository({
      transactionClient: makeQueuedSql([
        [ownRow()],
        [], // bookmarks lookup
      ]),
    });
    const iconSets = await repo.findByUserId(USER_ID);

    expect(iconSets[0].previewIcons).toEqual(PREVIEW_ICONS);
  });

  it('degrades malformed preview_icons to an empty list', async () => {
    const repo = createIconSetRepository({
      transactionClient: makeQueuedSql([
        [ownRow({ preview_icons: 'not-an-array' })],
        [],
      ]),
    });
    const iconSets = await repo.findByUserId(USER_ID);

    expect(iconSets[0].previewIcons).toEqual([]);
  });

  it('drops preview entries without usable svg', async () => {
    const repo = createIconSetRepository({
      transactionClient: makeQueuedSql([
        [
          ownRow({
            preview_icons: [
              PREVIEW_ICONS[0],
              { id: 'bad1', key: 'empty', svg: '' },
              { id: 'bad2', key: 'missing' },
              null,
            ],
          }),
        ],
        [],
      ]),
    });
    const iconSets = await repo.findByUserId(USER_ID);

    expect(iconSets[0].previewIcons).toEqual([PREVIEW_ICONS[0]]);
  });
});

describe('searchPublic preview icons', () => {
  it('maps preview_icons through the same sanitizer', async () => {
    const repo = createIconSetRepository({
      transactionClient: makeQueuedSql([
        [publicRow({ preview_icons: [PREVIEW_ICONS[0], null] })],
      ]),
    });
    const { iconSets } = await repo.searchPublic(USER_ID);

    expect(iconSets[0].previewIcons).toEqual([PREVIEW_ICONS[0]]);
  });
});

describe('getTopIconSets preview icons', () => {
  it('normalizes null preview_icons to an empty list', async () => {
    const repo = createIconSetRepository({
      transactionClient: makeQueuedSql([[topRow({ preview_icons: null })]]),
    });
    const sets = await repo.getTopIconSets(USER_ID);

    expect(sets[0].previewIcons).toEqual([]);
  });
});
