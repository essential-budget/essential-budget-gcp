/**
 * Unit tests for PlaidInstitutionBackfill (KEEP 6).
 *
 * Pin the three controls the lazy backfill enforces:
 *   1. Per-request cap of 5 institutions even when more are missing.
 *   2. Bounded concurrency (3 simultaneous Plaid calls observable as
 *      the high-water mark of in-flight calls).
 *   3. Negative cache: a Plaid failure writes a marker via
 *      `markInstitutionFetchFailed`, and `selectInstitutionsToBackfill`
 *      respects the 1-hour TTL on those markers.
 *
 * No DB or Plaid network access; the helper takes its dependencies as
 * parameters so we can pass minimal stubs.
 */

import { describe, it, expect, mock } from 'bun:test';
import {
  selectInstitutionsToBackfill,
  backfillInstitutions,
  MAX_BACKFILL_PER_REQUEST,
  MAX_CONCURRENT_PLAID_CALLS,
  RETRY_FAILED_AFTER_MS,
  type PlaidServiceLike,
  type PlaidRepoLike,
} from '../PlaidInstitutionBackfill';
import type { PlaidInstitutionRow } from '../../repositories/plaid.repository';

function row(
  overrides: Partial<PlaidInstitutionRow> & { institution_id: string },
): PlaidInstitutionRow {
  // Note: callers pass `logo: null` to model the negative-cache marker;
  // we must preserve that explicit null and only fall back to '' when the
  // override is genuinely absent.
  return {
    institution_id: overrides.institution_id,
    name: overrides.name ?? null,
    logo: 'logo' in overrides ? (overrides.logo as string | null) : '',
    primary_color: overrides.primary_color ?? null,
    url: overrides.url ?? null,
    fetched_at: overrides.fetched_at ?? new Date(),
    updated_at: overrides.updated_at ?? new Date(),
  };
}

function makeMockRepo(): PlaidRepoLike & {
  upsertInstitution: ReturnType<typeof mock>;
  markInstitutionFetchFailed: ReturnType<typeof mock>;
} {
  return {
    upsertInstitution: mock(async () => {}),
    markInstitutionFetchFailed: mock(async () => {}),
  };
}

describe('selectInstitutionsToBackfill', () => {
  it('selects institutions not in the cache', () => {
    const cached = new Map<string, PlaidInstitutionRow>();
    const result = selectInstitutionsToBackfill(['ins_1', 'ins_2'], cached);
    expect(result).toEqual(['ins_1', 'ins_2']);
  });

  it('skips cached rows that have a logo (success path)', () => {
    const cached = new Map<string, PlaidInstitutionRow>();
    cached.set('ins_1', row({ institution_id: 'ins_1', logo: 'BASE64' }));
    cached.set('ins_2', row({ institution_id: 'ins_2', logo: '' })); // success but no logo
    const result = selectInstitutionsToBackfill(
      ['ins_1', 'ins_2', 'ins_3'],
      cached,
    );
    expect(result).toEqual(['ins_3']);
  });

  it('skips negative-cache rows whose fetched_at is within the TTL', () => {
    const cached = new Map<string, PlaidInstitutionRow>();
    const recent = new Date(Date.now() - 60 * 1000); // 1 minute ago
    cached.set(
      'ins_failed',
      row({ institution_id: 'ins_failed', logo: null, fetched_at: recent }),
    );
    const result = selectInstitutionsToBackfill(
      ['ins_failed', 'ins_new'],
      cached,
    );
    expect(result).toEqual(['ins_new']);
  });

  it('retries negative-cache rows after the TTL expires', () => {
    const cached = new Map<string, PlaidInstitutionRow>();
    const stale = new Date(Date.now() - RETRY_FAILED_AFTER_MS - 60 * 1000);
    cached.set(
      'ins_failed',
      row({ institution_id: 'ins_failed', logo: null, fetched_at: stale }),
    );
    const result = selectInstitutionsToBackfill(['ins_failed'], cached);
    expect(result).toEqual(['ins_failed']);
  });

  it('caps the result at MAX_BACKFILL_PER_REQUEST', () => {
    const ids = Array.from({ length: 10 }, (_, i) => `ins_${i}`);
    const result = selectInstitutionsToBackfill(ids, new Map());
    expect(result.length).toBe(MAX_BACKFILL_PER_REQUEST);
    expect(result).toEqual(ids.slice(0, MAX_BACKFILL_PER_REQUEST));
  });
});

describe('backfillInstitutions', () => {
  it('upserts metadata and updates the cache map on success', async () => {
    const repo = makeMockRepo();
    const plaidService: PlaidServiceLike = {
      getInstitutionMetadataById: mock(async (_id: string) => ({
        institutionLogo: 'BASE64',
      })),
    };
    const cached = new Map<string, PlaidInstitutionRow>();

    const result = await backfillInstitutions(
      ['ins_1'],
      cached,
      plaidService,
      repo,
    );

    expect(result.succeeded).toBe(1);
    expect(result.failed).toBe(0);
    expect(repo.upsertInstitution).toHaveBeenCalledTimes(1);
    expect(repo.markInstitutionFetchFailed).not.toHaveBeenCalled();
    expect(cached.get('ins_1')?.logo).toBe('BASE64');
  });

  it('writes a negative-cache marker on Plaid failure and does not touch the cache map', async () => {
    const repo = makeMockRepo();
    const plaidService: PlaidServiceLike = {
      getInstitutionMetadataById: mock(async (_id: string) => {
        throw new Error('Plaid 503');
      }),
    };
    const cached = new Map<string, PlaidInstitutionRow>();

    const result = await backfillInstitutions(
      ['ins_1'],
      cached,
      plaidService,
      repo,
    );

    expect(result.succeeded).toBe(0);
    expect(result.failed).toBe(1);
    expect(repo.upsertInstitution).not.toHaveBeenCalled();
    expect(repo.markInstitutionFetchFailed).toHaveBeenCalledTimes(1);
    expect(cached.has('ins_1')).toBe(false);
  });

  it('continues processing the rest of the list after one failure (no rethrow)', async () => {
    const repo = makeMockRepo();
    const plaidService: PlaidServiceLike = {
      getInstitutionMetadataById: mock(async (id: string) => {
        if (id === 'ins_2') throw new Error('Plaid timeout');
        return { institutionLogo: 'BASE64' };
      }),
    };
    const cached = new Map<string, PlaidInstitutionRow>();

    const result = await backfillInstitutions(
      ['ins_1', 'ins_2', 'ins_3'],
      cached,
      plaidService,
      repo,
    );

    expect(result.succeeded).toBe(2);
    expect(result.failed).toBe(1);
    expect(cached.has('ins_1')).toBe(true);
    expect(cached.has('ins_2')).toBe(false);
    expect(cached.has('ins_3')).toBe(true);
  });

  it('marks "Plaid returned no metadata" the same as failure (negative cache, not silent skip)', async () => {
    const repo = makeMockRepo();
    const plaidService: PlaidServiceLike = {
      getInstitutionMetadataById: mock(async () => null),
    };
    const cached = new Map<string, PlaidInstitutionRow>();

    const result = await backfillInstitutions(
      ['ins_1'],
      cached,
      plaidService,
      repo,
    );

    expect(result.skippedNoMetadata).toBe(1);
    expect(repo.markInstitutionFetchFailed).toHaveBeenCalledTimes(1);
  });

  it('caps concurrency at MAX_CONCURRENT_PLAID_CALLS even when given many ids', async () => {
    const repo = makeMockRepo();
    let inFlight = 0;
    let highWaterMark = 0;
    const plaidService: PlaidServiceLike = {
      getInstitutionMetadataById: mock(async () => {
        inFlight++;
        highWaterMark = Math.max(highWaterMark, inFlight);
        // Yield once so other calls in the same Promise.all chunk can also
        // increment inFlight before any of them resolve.
        await new Promise((resolve) => setTimeout(resolve, 5));
        inFlight--;
        return { institutionLogo: 'BASE64' };
      }),
    };
    const cached = new Map<string, PlaidInstitutionRow>();

    const ids = ['ins_a', 'ins_b', 'ins_c', 'ins_d', 'ins_e'];
    await backfillInstitutions(ids, cached, plaidService, repo);

    expect(highWaterMark).toBeLessThanOrEqual(MAX_CONCURRENT_PLAID_CALLS);
    expect(highWaterMark).toBeGreaterThan(1); // genuine parallelism
    expect(repo.upsertInstitution).toHaveBeenCalledTimes(5);
  });
});
