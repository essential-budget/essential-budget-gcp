/**
 * ZIP lookup integration tests (Community Prices area fallback, migration 100).
 *
 * DB-direct (real Postgres). Proves the two things the unit mocks cannot:
 *   - lookupUsZipCode resolves city/state from the real us_zip_codes table,
 *     including ZIP+4 normalization and a clean miss;
 *   - runZipCodeSyncJob's full-replace path (chunked bulk upsert + ON CONFLICT
 *     + sync-metadata write) lands real rows that the lookup then reads back.
 *
 * The sync job does a full DELETE + reload of us_zip_codes, so these tests own
 * the table for the run: us_zip_codes is a brand-new static lookup with no seed
 * and no other test reading it. They clean up the rows and the dataset_sync
 * marker they create, leaving the table empty.
 */

import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import JSZip from 'jszip';
import { sql } from '../src/db/config';
import {
  lookupUsZipCode,
  normalizeUsZip,
} from '../src/services/zip-code-lookup.service';
import {
  runZipCodeSyncJob,
  ZIP_CODE_DATASET_KEY,
} from '../src/jobs/zip-code-sync.job';

const DIRECT_ZIPS = ['97201', '97202'];
const JOB_ZIPS = ['95814', '83702'];
const SOURCE_URL = 'https://example.test/export/zip/US.zip';

async function clearTestRows(): Promise<void> {
  await sql`
    DELETE FROM us_zip_codes
    WHERE postal_code = ANY(${[...DIRECT_ZIPS, ...JOB_ZIPS]})
  `;
  await sql`
    DELETE FROM zip_code_dataset_sync WHERE dataset_key = ${ZIP_CODE_DATASET_KEY}
  `;
}

beforeAll(clearTestRows);
afterAll(clearTestRows);

describe('ZIP lookup (migration 100)', () => {
  test('resolves city/state for a stored ZIP and ZIP+4, and reports a miss', async () => {
    await sql`
      INSERT INTO us_zip_codes
        (postal_code, preferred_city, preferred_state, source_dataset)
      VALUES
        ('97201', 'Portland', 'OR', 'test'),
        ('97202', 'Portland', 'OR', 'test')
      ON CONFLICT (postal_code) DO UPDATE SET
        preferred_city = EXCLUDED.preferred_city,
        preferred_state = EXCLUDED.preferred_state
    `;

    const five = await lookupUsZipCode(sql, '97201');
    expect(five).toEqual({
      postalCode: '97201',
      preferredCity: 'Portland',
      preferredState: 'OR',
    });

    // A ZIP+4 normalizes down to its 5-digit row before the lookup.
    expect(normalizeUsZip('97202-1234')).toBe('97202');
    const plus4 = await lookupUsZipCode(sql, '97202-1234');
    expect(plus4?.preferredState).toBe('OR');

    const miss = await lookupUsZipCode(sql, '00000');
    expect(miss).toBeNull();
  });

  test('runZipCodeSyncJob imports rows the lookup then reads back', async () => {
    const archive = new JSZip();
    archive.file(
      'US.txt',
      [
        'US\t95814\tSacramento\tCalifornia\tCA\tSacramento\t067\t\t38.5816\t-121.4944\t4',
        'US\t83702\tBoise\tIdaho\tID\tAda\t001\t\t43.615\t-116.2023\t4',
      ].join('\n'),
    );
    const body = await archive.generateAsync({ type: 'nodebuffer' });

    const result = await runZipCodeSyncJob({
      sql,
      now: () => new Date('2026-06-28T00:00:00.000Z'),
      sourceUrl: SOURCE_URL,
      fetch: async (_input, init) => {
        const method = (init?.method ?? 'GET').toUpperCase();
        if (method === 'HEAD') return new Response(null, { status: 405 });
        return new Response(body, {
          status: 200,
          headers: { 'content-type': 'application/zip', etag: '"itest-v1"' },
        });
      },
    });

    expect(result).toMatchObject({ imported: true, rowsImported: 2 });

    const sacramento = await lookupUsZipCode(sql, '95814');
    expect(sacramento).toEqual({
      postalCode: '95814',
      preferredCity: 'Sacramento',
      preferredState: 'CA',
    });

    const [syncRow] = await sql<
      { last_status: string; rows_imported: number }[]
    >`
      SELECT last_status, rows_imported
      FROM zip_code_dataset_sync
      WHERE dataset_key = ${ZIP_CODE_DATASET_KEY}
    `;
    expect(syncRow?.last_status).toBe('imported');
    expect(syncRow?.rows_imported).toBe(2);
  });
});
