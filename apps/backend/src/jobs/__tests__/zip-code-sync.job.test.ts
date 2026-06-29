import { describe, expect, it } from 'bun:test';
import { createHash } from 'crypto';
import type { Sql } from 'postgres';
import JSZip from 'jszip';
import {
  parseCsvRows,
  parseZipCodeDataset,
  runZipCodeSyncJob,
} from '../zip-code-sync.job';

describe('zip-code-sync job', () => {
  it('parses GeoNames US ZIP rows with city and state', async () => {
    const archive = new JSZip();
    archive.file(
      'US.txt',
      [
        'US\t95814\tSacramento\tCalifornia\tCA\tSacramento\t067\t\t38.5816\t-121.4944\t4',
        'US\t83702\tBoise\tIdaho\tID\tAda\t001\t\t43.615\t-116.2023\t4',
      ].join('\n'),
    );

    const buffer = await archive.generateAsync({ type: 'nodebuffer' });
    const parsed = await parseZipCodeDataset(
      buffer,
      'https://download.geonames.org/export/zip/US.zip',
      'application/zip',
    );

    expect(parsed.rows).toEqual([
      {
        postalCode: '83702',
        preferredCity: 'Boise',
        preferredState: 'ID',
        ratio: 0,
      },
      {
        postalCode: '95814',
        preferredCity: 'Sacramento',
        preferredState: 'CA',
        ratio: 0,
      },
    ]);
  });

  it('reads the data file, not the readme, in a real GeoNames archive', async () => {
    // The live GeoNames US.zip ships readme.txt alongside US.txt. readme.txt
    // sorts before US.txt under locale-aware comparison, so naive
    // first-after-sort selection picks the docs and the import fails.
    const archive = new JSZip();
    archive.file(
      'readme.txt',
      'GeoNames Postal Code data\nThis archive contains US.txt with the data.',
    );
    archive.file(
      'US.txt',
      [
        'US\t95814\tSacramento\tCalifornia\tCA\tSacramento\t067\t\t38.5816\t-121.4944\t4',
        'US\t83702\tBoise\tIdaho\tID\tAda\t001\t\t43.615\t-116.2023\t4',
      ].join('\n'),
    );

    const buffer = await archive.generateAsync({ type: 'nodebuffer' });
    const parsed = await parseZipCodeDataset(
      buffer,
      'https://download.geonames.org/export/zip/US.zip',
      'application/zip',
    );

    expect(parsed.rows).toEqual([
      {
        postalCode: '83702',
        preferredCity: 'Boise',
        preferredState: 'ID',
        ratio: 0,
      },
      {
        postalCode: '95814',
        preferredCity: 'Sacramento',
        preferredState: 'CA',
        ratio: 0,
      },
    ]);
  });

  it('parses HUD ZIP-county CSV rows and derives state from county FIPS', async () => {
    const csv = [
      'ZIP,COUNTY,TOT_RATIO',
      '00601,72001,1',
      '83702,16001,0.75',
      '83702,16027,0.25',
      '95814,06067,1',
    ].join('\n');

    const parsed = await parseZipCodeDataset(
      Buffer.from(csv),
      'zip-county.csv',
      'text/csv',
    );

    expect(parsed.rows).toEqual([
      {
        postalCode: '00601',
        preferredCity: null,
        preferredState: 'PR',
        ratio: 1,
      },
      {
        postalCode: '83702',
        preferredCity: null,
        preferredState: 'ID',
        ratio: 0.75,
      },
      {
        postalCode: '95814',
        preferredCity: null,
        preferredState: 'CA',
        ratio: 1,
      },
    ]);
  });

  it('parses HUD API JSON and preserves the source year/quarter', async () => {
    const json = JSON.stringify({
      data: {
        year: '2026',
        quarter: '2',
        results: [
          { zip: '95814', geoid: '06067', tot_ratio: '1' },
          { zip: '02108', geoid: '25025', tot_ratio: '1' },
        ],
      },
    });

    const parsed = await parseZipCodeDataset(
      Buffer.from(json),
      'https://www.huduser.gov/hudapi/public/usps?type=2&query=All',
      'application/json',
    );

    expect(parsed.sourceVersion).toBe('2026Q2');
    expect(
      parsed.rows.map((row) => [row.postalCode, row.preferredState]),
    ).toEqual([
      ['02108', 'MA'],
      ['95814', 'CA'],
    ]);
  });

  it('handles quoted CSV cells', () => {
    expect(parseCsvRows('ZIP,STATE,CITY\n"10001","NY","New York"\n')).toEqual([
      ['ZIP', 'STATE', 'CITY'],
      ['10001', 'NY', 'New York'],
    ]);
  });

  it('skips without touching the database when no source URL is configured', async () => {
    const result = await runZipCodeSyncJob({
      sql: {} as Sql,
      now: () => new Date('2026-06-28T00:00:00.000Z'),
      fetch: async () => {
        throw new Error('fetch should not be called');
      },
      sourceUrl: '',
    });

    expect(result).toMatchObject({
      checked: true,
      skipped: true,
      imported: false,
      reason: 'missing_source_url',
    });
  });
});

type ZipSyncStateRow = {
  source_url: string;
  source_etag: string | null;
  source_last_modified: string | null;
  source_version: string | null;
  source_content_hash: string | null;
  rows_imported: number;
};

const SYNC_SOURCE_URL = 'https://example.test/export/zip/US.zip';

function priorSyncRow(
  overrides: Partial<ZipSyncStateRow> = {},
): ZipSyncStateRow {
  return {
    source_url: SYNC_SOURCE_URL,
    source_etag: null,
    source_last_modified: null,
    source_version: null,
    source_content_hash: null,
    rows_imported: 0,
    ...overrides,
  };
}

/**
 * Minimal `postgres.Sql` stand-in. It records every tagged-template query so a
 * test can assert the DELETE/INSERT/status writes, answers the one SELECT the
 * job makes against zip_code_dataset_sync with the supplied prior row, and runs
 * the `.begin` transaction callback inline against the same recorder.
 */
function createFakeSql(prior: ZipSyncStateRow | null = null) {
  const queries: Array<{ text: string; values: unknown[] }> = [];

  const run = (strings: TemplateStringsArray, values: unknown[]) => {
    const text = strings.join(' ? ').replace(/\s+/g, ' ').trim();
    queries.push({ text, values });
    if (
      /^SELECT source_url/i.test(text) &&
      /zip_code_dataset_sync/i.test(text)
    ) {
      return Promise.resolve(prior ? [prior] : []);
    }
    return Promise.resolve([]);
  };

  const handler = (first: unknown, ...rest: unknown[]) => {
    // Tagged-template call: sql`...`. The strings array carries `.raw`.
    if (Array.isArray(first) && 'raw' in (first as object)) {
      return run(first as unknown as TemplateStringsArray, rest);
    }
    // Bulk-insert helper call: sql(rows, ...columns). An opaque fragment is fine.
    return { fragment: true };
  };

  const sqlLike = Object.assign(handler, {
    begin: (fn: (tx: unknown) => Promise<unknown>) => fn(handler),
  });

  return { sql: sqlLike as unknown as Sql, queries };
}

function createFakeFetch(options: {
  head?: () => Response;
  get: () => Response;
}) {
  const calls: Array<{ url: string; method: string }> = [];
  const fetch = (input: string | URL, init?: RequestInit) => {
    const method = (init?.method ?? 'GET').toUpperCase();
    calls.push({ url: String(input), method });
    if (method === 'HEAD') {
      return Promise.resolve(
        options.head ? options.head() : new Response(null, { status: 405 }),
      );
    }
    return Promise.resolve(options.get());
  };
  return { fetch, calls };
}

async function geonamesArchiveBuffer(): Promise<Buffer> {
  const archive = new JSZip();
  archive.file(
    'US.txt',
    [
      'US\t95814\tSacramento\tCalifornia\tCA\tSacramento\t067\t\t38.5816\t-121.4944\t4',
      'US\t83702\tBoise\tIdaho\tID\tAda\t001\t\t43.615\t-116.2023\t4',
    ].join('\n'),
  );
  return archive.generateAsync({ type: 'nodebuffer' });
}

function recordedStatuses(
  queries: Array<{ text: string; values: unknown[] }>,
): unknown[] {
  return queries
    .filter((q) => /INSERT INTO zip_code_dataset_sync/i.test(q.text))
    .flatMap((q) => q.values);
}

function ranAgainst(
  queries: Array<{ text: string; values: unknown[] }>,
  pattern: RegExp,
): boolean {
  return queries.some((q) => pattern.test(q.text));
}

describe('zip-code-sync job - sync flow', () => {
  it('replaces the lookup table when the source changes', async () => {
    const body = await geonamesArchiveBuffer();
    const { sql, queries } = createFakeSql(null);
    const { fetch, calls } = createFakeFetch({
      get: () =>
        new Response(body, {
          status: 200,
          headers: {
            etag: '"v1"',
            'last-modified': 'Wed, 01 Jan 2026 00:00:00 GMT',
            'content-type': 'application/zip',
          },
        }),
    });

    const result = await runZipCodeSyncJob({
      sql,
      now: () => new Date('2026-06-28T00:00:00.000Z'),
      fetch,
      sourceUrl: SYNC_SOURCE_URL,
    });

    expect(result).toMatchObject({
      checked: true,
      imported: true,
      skipped: false,
      rowsParsed: 2,
      rowsImported: 2,
      etag: '"v1"',
    });
    expect(ranAgainst(queries, /DELETE FROM us_zip_codes/i)).toBe(true);
    expect(ranAgainst(queries, /INSERT INTO us_zip_codes/i)).toBe(true);
    expect(recordedStatuses(queries)).toContain('imported');
    expect(calls.some((c) => c.method === 'GET')).toBe(true);
  });

  it('skips without downloading when the HEAD ETag matches the prior sync', async () => {
    const { sql, queries } = createFakeSql(
      priorSyncRow({ source_etag: '"v1"', rows_imported: 42 }),
    );
    const { fetch, calls } = createFakeFetch({
      head: () =>
        new Response(null, { status: 200, headers: { etag: '"v1"' } }),
      get: () => {
        throw new Error('GET should not be called when the ETag matches');
      },
    });

    const result = await runZipCodeSyncJob({
      sql,
      now: () => new Date('2026-06-28T00:00:00.000Z'),
      fetch,
      sourceUrl: SYNC_SOURCE_URL,
    });

    expect(result).toMatchObject({
      checked: true,
      skipped: true,
      imported: false,
      reason: 'not_modified',
      rowsImported: 42,
    });
    expect(calls.every((c) => c.method === 'HEAD')).toBe(true);
    expect(ranAgainst(queries, /DELETE FROM us_zip_codes/i)).toBe(false);
    expect(recordedStatuses(queries)).toContain('skipped');
  });

  it('skips the import when the downloaded content hash is unchanged', async () => {
    const body = await geonamesArchiveBuffer();
    const contentHash = createHash('sha256').update(body).digest('hex');
    const { sql, queries } = createFakeSql(
      priorSyncRow({ source_content_hash: contentHash, rows_imported: 2 }),
    );
    const { fetch } = createFakeFetch({
      get: () =>
        new Response(body, {
          status: 200,
          headers: { 'content-type': 'application/zip' },
        }),
    });

    const result = await runZipCodeSyncJob({
      sql,
      now: () => new Date('2026-06-28T00:00:00.000Z'),
      fetch,
      sourceUrl: SYNC_SOURCE_URL,
    });

    expect(result).toMatchObject({
      checked: true,
      skipped: true,
      imported: false,
      reason: 'content_hash_unchanged',
      rowsParsed: 2,
      rowsImported: 2,
    });
    expect(ranAgainst(queries, /DELETE FROM us_zip_codes/i)).toBe(false);
  });

  it('records a failed status and rethrows when the download fails', async () => {
    const { sql, queries } = createFakeSql(
      priorSyncRow({ source_etag: '"v1"', rows_imported: 7 }),
    );
    const { fetch } = createFakeFetch({
      get: () =>
        new Response('nope', { status: 500, statusText: 'Server Error' }),
    });

    await expect(
      runZipCodeSyncJob({
        sql,
        now: () => new Date('2026-06-28T00:00:00.000Z'),
        fetch,
        sourceUrl: SYNC_SOURCE_URL,
      }),
    ).rejects.toThrow(/ZIP dataset fetch failed: 500/);

    expect(recordedStatuses(queries)).toContain('failed');
    expect(ranAgainst(queries, /DELETE FROM us_zip_codes/i)).toBe(false);
  });
});
