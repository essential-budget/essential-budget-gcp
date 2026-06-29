import type postgres from 'postgres';
import type { ReceiptShareArea } from '@my-eb-app/shared/schemas';

type Sql = postgres.Sql | postgres.TransactionSql;

export interface UsZipCodeLookup {
  postalCode: string;
  preferredCity: string | null;
  preferredState: string;
}

export function normalizeUsZip(
  postal: string | null | undefined,
): string | null {
  const trimmed = postal?.trim();
  if (!trimmed) return null;

  const zip9 = trimmed.match(/^(\d{5})\d{4}$/);
  if (zip9) return zip9[1];

  const zipOrPlus4 = trimmed.match(/^(\d{5})(?:-\d{4})?$/);
  return zipOrPlus4?.[1] ?? null;
}

export async function lookupUsZipCode(
  sql: Sql,
  postal: string,
): Promise<UsZipCodeLookup | null> {
  const normalizedPostal = normalizeUsZip(postal);
  if (!normalizedPostal) return null;

  // row-security-ignore: Static ZIP lookup table; contains no user data.
  const [row] = await sql<
    Array<{
      postal_code: string;
      preferred_city: string | null;
      preferred_state: string;
    }>
  >`
    SELECT postal_code, preferred_city, preferred_state
    FROM us_zip_codes
    WHERE postal_code = ${normalizedPostal}
  `;

  return row
    ? {
        postalCode: row.postal_code,
        preferredCity: row.preferred_city,
        preferredState: row.preferred_state,
      }
    : null;
}

/**
 * Persist only the user-provided area. If the user enters ZIP, city/state stay
 * in the static lookup table and are resolved when Community Prices needs them.
 */
export function normalizeReceiptShareAreaForStorage(
  area: ReceiptShareArea,
): ReceiptShareArea {
  const postal = normalizeUsZip(area.postal);
  if (!postal) {
    return {
      country: area.country,
      state: area.state,
      city: area.city,
      postal: null,
    };
  }

  return {
    country: 'US',
    state: null,
    city: null,
    postal,
  };
}
