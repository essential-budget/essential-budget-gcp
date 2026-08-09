/**
 * What the reconciliation sweep actually puts on the wire (defect D-060).
 *
 * The job asked Paddle for transactions updated since a watermark by putting
 * the comparison operator INSIDE the value (``updatedAt: `[GTE]${iso}` ``).
 * That serializes to `updated_at=%5BGTE%5D<iso>`, which Paddle rejects with
 * "Invalid timestamp as a query parameter", so the safety net for missed
 * purchase webhooks failed on every hourly production run from the day it
 * shipped. Two code reviews on the same branch did not catch it, because
 * nothing ever looked at the resulting URL.
 *
 * So this file asserts the URL, not the object: it drives the REAL Paddle SDK
 * (the same version the app ships) with `fetch` stubbed, and pins the query
 * string Paddle would receive. Verified against the current API reference
 * 2026-08-09: `updated_at[GTE]=2023-04-18T17:03:26`
 * (https://developer.paddle.com/api-reference/transactions/list-transactions).
 *
 * The SDK is imported INSIDE the tests rather than at module load, so this
 * file is immune to the ordering of any other file's `mock.module` stub of it
 * (paddle-client.test.ts delegates to the real SDK outside its own tests).
 */

import { describe, it, expect, afterEach } from 'bun:test';
import {
  buildTransactionsUpdatedSinceQuery,
  PADDLE_TRANSACTION_PAGE_SIZE,
} from '../paddle-client';

const realFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = realFetch;
});

/** Capture the URL the SDK requests, answering with an empty collection. */
function captureRequestUrl(): { urls: string[] } {
  const urls: string[] = [];
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
    urls.push(typeof input === 'string' ? input : input.toString());
    return new Response(
      JSON.stringify({
        data: [],
        meta: { pagination: { has_more: false, next: null } },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as typeof globalThis.fetch;
  return { urls };
}

describe('buildTransactionsUpdatedSinceQuery (D-060)', () => {
  it('puts the comparison operator in the KEY, with a bare RFC 3339 value', () => {
    const query = buildTransactionsUpdatedSinceQuery(
      new Date('2026-08-01T10:00:00.000Z'),
    );

    expect(query).toEqual({
      'updatedAt[GTE]': '2026-08-01T10:00:00.000Z',
      status: ['completed'],
      perPage: PADDLE_TRANSACTION_PAGE_SIZE,
    });
    // The regression itself: an operator smuggled into the value.
    for (const value of Object.values(query)) {
      expect(String(value)).not.toContain('[GTE]');
    }
  });

  it('honours an explicit page size', () => {
    expect(
      buildTransactionsUpdatedSinceQuery(new Date('2026-08-01T00:00:00Z'), 25)
        .perPage,
    ).toBe(25);
  });

  it('sends updated_at[GTE]=<iso> to Paddle, through the real SDK', async () => {
    const { Paddle, Environment } = await import('@paddle/paddle-node-sdk');
    const { urls } = captureRequestUrl();

    const paddle = new Paddle('test_key', {
      environment: Environment.sandbox,
    });

    for await (const _txn of paddle.transactions.list(
      buildTransactionsUpdatedSinceQuery(new Date('2026-08-01T10:00:00.000Z')),
    )) {
      // The stubbed response is empty; the request is the assertion.
    }

    expect(urls).toHaveLength(1);
    const query = new URL(urls[0]).searchParams;
    expect(query.get('updated_at[GTE]')).toBe('2026-08-01T10:00:00.000Z');
    expect(query.get('status')).toBe('completed');
    expect(query.get('per_page')).toBe(String(PADDLE_TRANSACTION_PAGE_SIZE));

    // The broken form Paddle rejected must not be what we send.
    expect(query.get('updated_at')).toBeNull();
    expect(urls[0]).not.toContain('updated_at=%5BGTE%5D');
  });

  it('proves the broken form is what Paddle used to receive', async () => {
    const { Paddle, Environment } = await import('@paddle/paddle-node-sdk');
    const { urls } = captureRequestUrl();

    const paddle = new Paddle('test_key', {
      environment: Environment.sandbox,
    });

    // The exact pre-fix call, kept as the counter-example so this file fails
    // loudly if the SDK ever starts accepting operators in the value (at
    // which point the assertion above is no longer the meaningful one).
    for await (const _txn of paddle.transactions.list({
      updatedAt: `[GTE]2026-08-01T10:00:00.000Z`,
      status: ['completed'],
      perPage: 200,
    })) {
      // no-op
    }

    const query = new URL(urls[0]).searchParams;
    expect(query.get('updated_at')).toBe('[GTE]2026-08-01T10:00:00.000Z');
    expect(query.get('updated_at[GTE]')).toBeNull();
  });
});
