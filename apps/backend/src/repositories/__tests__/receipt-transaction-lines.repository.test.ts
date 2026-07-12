/**
 * Unit coverage for `ReceiptTransactionLinesRepository` (slice 3d / Q-b'): the
 * per-line composition snapshot persisted for each receipt-posted transaction. The
 * real RLS + the resolve/undo round trip are proven against a real DB in
 * integration-tests/receipt-association-confirm.test.ts; this drives the upsert and
 * read over a dispatching `sql` stub (a `transactionClient` binds `this.sqlClient`
 * to it) so the unit suite diff-coverage reads exercises the query-building lines.
 */

import { describe, it, expect } from 'bun:test';
import type postgres from 'postgres';
import {
  createReceiptTransactionLinesRepository,
  type CompositionEntry,
} from '../receipt-transaction-lines.repository';

const PG_USER = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';
const RECEIPT = '99999999-9999-4999-8999-999999999999';
const ITEM = '33333333-3333-4333-8333-333333333333';
const SCHEDULE = '44444444-4444-4444-8444-444444444444';

let capturedInsertValues: unknown[] = [];
let insertCount = 0;

/** Dispatches on query text: the INSERT captures its values, the SELECT returns
 * one stored composition row so the read can be mapped to the frontend shape. */
function stubSql(): postgres.TransactionSql {
  const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const q = strings.join(' ');
    if (/INSERT INTO receipt_transaction_lines/.test(q)) {
      insertCount += 1;
      capturedInsertValues = values;
      return Promise.resolve([]);
    }
    if (/FROM receipt_transaction_lines/.test(q)) {
      // This postgres.js connection returns jsonb as a raw JSON string, which the
      // repository parses on read; the stub mirrors that.
      return Promise.resolve([
        {
          flow_id: ITEM,
          schedule_id: SCHEDULE,
          position: 0,
          amount: 660,
          composition: JSON.stringify({
            lines: [{ lineId: 'l1', nm: 'milk', prod: 'milk', amt: 600 }],
            fee: { label: 'Receipt taxes/fees', amt: 60 },
            prodSub: 600,
          }),
        },
      ]);
    }
    return Promise.resolve([]);
  };
  return fn as unknown as postgres.TransactionSql;
}

function repo() {
  return createReceiptTransactionLinesRepository({
    transactionClient: stubSql(),
  });
}

const entry = (over: Partial<CompositionEntry> = {}): CompositionEntry => ({
  flowId: ITEM,
  schId: SCHEDULE,
  pos: 0,
  amountCents: 660,
  composition: {
    lines: [{ lineId: 'l1', nm: 'milk', prod: 'milk', amt: 600 }],
    fee: { label: 'Receipt taxes/fees', amt: 60 },
    prodSub: 600,
  },
  ...over,
});

describe('ReceiptTransactionLinesRepository.upsertCompositions', () => {
  it('runs no query for an empty batch', async () => {
    insertCount = 0;
    await repo().upsertCompositions(PG_USER, BUDGET, RECEIPT, []);
    expect(insertCount).toBe(0);
  });

  it('inserts one row per entry and interpolates the composition as a JSON string', async () => {
    insertCount = 0;
    capturedInsertValues = [];
    await repo().upsertCompositions(PG_USER, BUDGET, RECEIPT, [
      entry(),
      entry({
        flowId: '55555555-5555-4555-8555-555555555555',
        amountCents: 250,
      }),
    ]);
    expect(insertCount).toBe(2);
    // The composition is interpolated as a serialized JSON string (cast ::jsonb).
    const jsonArg = capturedInsertValues.find(
      (v) => typeof v === 'string' && v.includes('Receipt taxes/fees'),
    );
    expect(jsonArg).toBeDefined();
    expect(JSON.parse(jsonArg as string)).toEqual({
      lines: [{ lineId: 'l1', nm: 'milk', prod: 'milk', amt: 600 }],
      fee: { label: 'Receipt taxes/fees', amt: 60 },
      prodSub: 600,
    });
  });
});

describe('ReceiptTransactionLinesRepository.getForReceipt', () => {
  it('maps the stored row to the composition read shape', async () => {
    const out = await repo().getForReceipt(PG_USER, BUDGET, RECEIPT);
    expect(out).toEqual([
      {
        flowId: ITEM,
        schId: SCHEDULE,
        pos: 0,
        amt: 660,
        lines: [{ lineId: 'l1', nm: 'milk', prod: 'milk', amt: 600 }],
        fee: { label: 'Receipt taxes/fees', amt: 60 },
        prodSub: 600,
      },
    ]);
  });
});
