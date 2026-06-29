import { describe, expect, it } from 'bun:test';
import type postgres from 'postgres';
import { getUserArea } from '../receipt-community.service';

type Sql = postgres.Sql | postgres.TransactionSql;

function sqlForAreaLookup(options: {
  settingsRow: {
    area_country: string | null;
    area_state: string | null;
    area_city: string | null;
    area_postal: string | null;
  } | null;
  zipRow: {
    postal_code: string;
    preferred_city: string | null;
    preferred_state: string;
  } | null;
}): Sql {
  return ((strings: TemplateStringsArray) => {
    const query = strings.join(' ');
    if (query.includes('FROM receipt_share_settings')) {
      return Promise.resolve(options.settingsRow ? [options.settingsRow] : []);
    }
    if (query.includes('FROM us_zip_codes')) {
      return Promise.resolve(options.zipRow ? [options.zipRow] : []);
    }
    throw new Error(`Unexpected query: ${query}`);
  }) as unknown as Sql;
}

describe('getUserArea', () => {
  it('resolves city and state from a stored ZIP without duplicating them in settings', async () => {
    const area = await getUserArea(
      sqlForAreaLookup({
        settingsRow: {
          area_country: 'US',
          area_state: null,
          area_city: null,
          area_postal: '95814',
        },
        zipRow: {
          postal_code: '95814',
          preferred_city: 'Sacramento',
          preferred_state: 'CA',
        },
      }),
      'aaaaaaaa-0000-0000-0000-000000000001',
    );

    expect(area).toEqual({
      country: 'US',
      state: 'CA',
      city: 'Sacramento',
      postal: '95814',
    });
  });
});
