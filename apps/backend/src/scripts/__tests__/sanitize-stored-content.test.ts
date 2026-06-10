import { describe, test, expect } from 'bun:test';
import {
  sanitizeStoredContent,
  normalizeThemeData,
} from '../sanitize-stored-content';
import { sanitizeSvg } from '../../lib/svg-sanitizer';

/**
 * Backfill (Task 1.3) unit tests. The unit harness has no DB, so we drive the
 * orchestrator with a small STATEFUL mock of the postgres client: SELECTs read
 * current state, UPDATEs mutate it. That makes a real idempotence check possible
 * (a second pass over already-cleaned rows must issue no writes).
 */
interface Tables {
  icon_set_items: Array<{ id: string; svg: string | null; key: string }>;
  user_icon_overrides: Array<{ id: string; svg: string | null }>;
  user_themes: Array<{ id: string; theme_data: unknown }>;
}

function makeMockSql(tables: Tables) {
  const updateLog: Array<{ table: string; id: string }> = [];

  const pageSvg = (
    rows: Array<{ id: string; svg: string | null }>,
    after: string,
    limit: number,
  ) =>
    rows
      .filter((r) => r.svg != null && r.id > after)
      .sort((a, b) => (a.id < b.id ? -1 : 1))
      .slice(0, limit)
      .map((r) => ({ id: r.id, svg: r.svg }));

  const sql = (
    strings: TemplateStringsArray | string,
    ...values: unknown[]
  ) => {
    if (typeof strings === 'string') return { __ident: strings };
    const q = strings.join(' ').replace(/\s+/g, ' ').trim();

    if (q.startsWith('SELECT id, svg FROM icon_set_items')) {
      const [after, limit] = values as [string, number];
      return Promise.resolve(pageSvg(tables.icon_set_items, after, limit));
    }
    if (q.startsWith('SELECT id, svg FROM user_icon_overrides')) {
      const [after, limit] = values as [string, number];
      return Promise.resolve(pageSvg(tables.user_icon_overrides, after, limit));
    }
    if (q.startsWith('SELECT id, theme_data FROM user_themes')) {
      const [after, limit] = values as [string, number];
      return Promise.resolve(
        tables.user_themes
          .filter((r) => r.id > after)
          .sort((a, b) => (a.id < b.id ? -1 : 1))
          .slice(0, limit),
      );
    }
    if (q.startsWith('SELECT id, key FROM icon_set_items')) {
      const re = /^[A-Z][a-zA-Z0-9]*$/;
      return Promise.resolve(
        tables.icon_set_items
          .filter((r) => !re.test(r.key))
          .map((r) => ({ id: r.id, key: r.key })),
      );
    }
    if (q.startsWith('UPDATE icon_set_items SET svg')) {
      const [svg, id] = values as [string, string];
      const row = tables.icon_set_items.find((r) => r.id === id);
      if (row) row.svg = svg;
      updateLog.push({ table: 'icon_set_items', id });
      return Promise.resolve([]);
    }
    if (q.startsWith('UPDATE user_icon_overrides SET svg')) {
      const [svg, id] = values as [string, string];
      const row = tables.user_icon_overrides.find((r) => r.id === id);
      if (row) row.svg = svg;
      updateLog.push({ table: 'user_icon_overrides', id });
      return Promise.resolve([]);
    }
    if (q.startsWith('UPDATE user_themes SET theme_data')) {
      const [wrapped, id] = values as [{ __json?: unknown }, string];
      const row = tables.user_themes.find((r) => r.id === id);
      if (row) row.theme_data = wrapped?.__json ?? wrapped;
      updateLog.push({ table: 'user_themes', id });
      return Promise.resolve([]);
    }
    return Promise.resolve([]);
  };
  (sql as { json?: unknown }).json = (v: unknown) => ({ __json: v });

  return { sql, updateLog };
}

const MALICIOUS_SVG = '<svg onload="alert(1)"><path d="M0 0"/></svg>';
const CLEAN_SVG = '<svg><path d="M0 0"/></svg>';
const BAD_FONT = 'Arial"; } body { display:none } .x{ content:"';

function seedTables(): Tables {
  return {
    icon_set_items: [
      { id: 'a', svg: MALICIOUS_SVG, key: 'Good' },
      // Already in DOMPurify's canonical form, so the backfill must skip it.
      { id: 'b', svg: sanitizeSvg(CLEAN_SVG), key: 'AlsoGood' },
      { id: 'e', svg: null, key: 'bad key"<x>' }, // invalid key, no svg
    ],
    user_icon_overrides: [
      { id: 'c', svg: '<svg><script>alert(1)</script><path d="M0 0"/></svg>' },
      { id: 'd', svg: null },
    ],
    user_themes: [
      {
        id: 't1',
        theme_data: {
          light: { typography: { heading: BAD_FONT, body: 'Open Sans' } },
          dark: { typography: { heading: 'Roboto', body: 'Roboto' } },
        },
      },
      {
        id: 't2',
        theme_data: {
          light: { typography: { heading: 'Open Sans', body: 'Open Sans' } },
          dark: { typography: { heading: 'Roboto', body: 'Roboto' } },
        },
      },
    ],
  };
}

describe('normalizeThemeData (pure)', () => {
  test('replaces an unsafe font name, leaves safe ones', () => {
    const { data, changed } = normalizeThemeData({
      light: { typography: { heading: BAD_FONT, body: 'Open Sans' } },
      dark: { typography: { heading: 'Roboto', body: 'Roboto' } },
    });
    expect(changed).toBe(true);
    expect((data.light!.typography as { heading: string }).heading).toBe(
      'system-ui',
    );
    expect((data.light!.typography as { body: string }).body).toBe('Open Sans');
    expect((data.dark!.typography as { heading: string }).heading).toBe(
      'Roboto',
    );
  });

  test('returns changed=false for an all-safe theme', () => {
    const { changed } = normalizeThemeData({
      light: { typography: { heading: 'Open Sans', body: 'Open Sans' } },
      dark: { typography: { heading: 'Roboto', body: 'Roboto' } },
    });
    expect(changed).toBe(false);
  });
});

describe('sanitizeStoredContent (mock SQL)', () => {
  test('updates only rows whose content changes', async () => {
    const tables = seedTables();
    const { sql, updateLog } = makeMockSql(tables);

    const counts = await sanitizeStoredContent(sql as never);

    // Malicious rows updated, clean/null rows untouched.
    expect(updateLog).toContainEqual({ table: 'icon_set_items', id: 'a' });
    expect(updateLog).not.toContainEqual({ table: 'icon_set_items', id: 'b' });
    expect(updateLog).toContainEqual({ table: 'user_icon_overrides', id: 'c' });
    expect(updateLog).not.toContainEqual({
      table: 'user_icon_overrides',
      id: 'd',
    });
    expect(updateLog).toContainEqual({ table: 'user_themes', id: 't1' });
    expect(updateLog).not.toContainEqual({ table: 'user_themes', id: 't2' });

    expect(counts.iconSvg.changed).toBe(1);
    expect(counts.overrideSvg.changed).toBe(1);
    expect(counts.themeFonts.changed).toBe(1);

    // Stored values are actually sanitized.
    expect(tables.icon_set_items[0].svg!.toLowerCase()).not.toContain('onload');
    expect(
      (
        tables.user_themes[0].theme_data as {
          light: { typography: { heading: string } };
        }
      ).light.typography.heading,
    ).toBe('system-ui');

    // Invalid icon key reported, not rewritten.
    expect(counts.badIconKeys).toContainEqual({ id: 'e', key: 'bad key"<x>' });
    expect(tables.icon_set_items[2].key).toBe('bad key"<x>');
  });

  test('--dry-run writes nothing but still reports counts', async () => {
    const tables = seedTables();
    const { sql, updateLog } = makeMockSql(tables);

    const counts = await sanitizeStoredContent(sql as never, { dryRun: true });

    expect(updateLog).toHaveLength(0);
    expect(tables.icon_set_items[0].svg).toBe(MALICIOUS_SVG); // unchanged
    expect(counts.iconSvg.changed).toBe(1); // but would-change is reported
    expect(counts.themeFonts.changed).toBe(1);
  });

  test('is idempotent — a second pass issues no writes', async () => {
    const tables = seedTables();
    const { sql, updateLog } = makeMockSql(tables);

    await sanitizeStoredContent(sql as never);
    const writesAfterFirst = updateLog.length;
    expect(writesAfterFirst).toBeGreaterThan(0);

    const counts = await sanitizeStoredContent(sql as never);

    expect(updateLog.length).toBe(writesAfterFirst); // no new writes
    expect(counts.iconSvg.changed).toBe(0);
    expect(counts.overrideSvg.changed).toBe(0);
    expect(counts.themeFonts.changed).toBe(0);
  });
});
