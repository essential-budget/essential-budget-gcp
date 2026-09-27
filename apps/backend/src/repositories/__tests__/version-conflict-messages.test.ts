/**
 * Every entity's stale-version refusal uses the one neutral sentence
 * (bug batch plan L1): "This {noun} changed since you opened it. Please
 * refresh and try again." The newer change may have been the same user in
 * this or another tab, a budget member, or a system write, so no message may
 * guess "another user" or "someone else".
 *
 * Each case drives the real repository method over a dispatching `sql` stub
 * (a `transactionClient` makes `executeInTransaction` run the body inline):
 * the locked `FOR UPDATE` read returns a row at version 7 while the caller
 * expects 5, which is exactly the conflict branch. The DB-level version checks
 * themselves are integration territory.
 */

import { describe, it, expect } from 'bun:test';
import type postgres from 'postgres';
import { createBudgetRepository } from '../budget.repository';
import { createCategoryRepository } from '../category.repository';
import { createRecipeRepository } from '../recipe.repository';
import { createShoppingListRepository } from '../shopping-list.repository';
import { createReceiptRepository } from '../receipt.repository';
import { versionConflictMessage } from '../../errors/version-conflict.error';

const PG_USER = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';
const ID = '33333333-3333-4333-8333-333333333333';
const LIST = '44444444-4444-4444-8444-444444444444';
const SERVER_VERSION = 7;
const STALE_VERSION = 5;

/** A row loose enough for every mapper these methods call on the conflict path. */
const lockedRow = {
  id: ID,
  budget_id: BUDGET,
  list_id: LIST,
  name: 'Server copy',
  title: 'Server copy',
  archived: false,
  sort_order: 1,
  currency: 'USD',
  // Read by the receipt mapper (transformToFrontend).
  parse_status: 'parsed',
  attach_mode: null,
  line_item_count: 0,
  created_at: new Date(),
  updated_at: new Date(),
  version: SERVER_VERSION,
};

/** The locked read answers with the server row; everything else is empty. */
function stubSql(): postgres.TransactionSql {
  const fn = (strings: TemplateStringsArray) => {
    const q = strings.join(' ');
    if (/FOR UPDATE/.test(q)) return Promise.resolve([lockedRow]);
    return Promise.resolve([]);
  };
  // The repositories only call the stub as a tagged template, which this
  // function implements; the rest of the TransactionSql surface is unused.
  return fn as unknown as postgres.TransactionSql;
}

const options = () => ({ transactionClient: stubSql() });

const NEUTRAL = (noun: string) =>
  'This ' +
  noun +
  ' changed since you opened it. Please refresh and try again.';

describe('versionConflictMessage is the one neutral sentence', () => {
  it('matches the wording users read for accounts', () => {
    expect(versionConflictMessage('account')).toBe(NEUTRAL('account'));
  });
});

describe('stale-version refusals use the neutral sentence for every entity', () => {
  it('budget', async () => {
    await expect(
      createBudgetRepository(options()).update(PG_USER, BUDGET, {
        nm: 'Renamed',
        ver: STALE_VERSION,
      }),
    ).rejects.toMatchObject({
      message: NEUTRAL('budget'),
      currentVersion: SERVER_VERSION,
    });
  });

  it('category', async () => {
    await expect(
      createCategoryRepository(options()).update(PG_USER, ID, {
        nm: 'Renamed',
        ver: STALE_VERSION,
      }),
    ).rejects.toMatchObject({
      message: NEUTRAL('category'),
      currentVersion: SERVER_VERSION,
    });
  });

  it('recipe', async () => {
    await expect(
      createRecipeRepository(options()).updateRecipe(PG_USER, BUDGET, ID, {
        title: 'Renamed',
        ver: STALE_VERSION,
      }),
    ).rejects.toMatchObject({
      message: NEUTRAL('recipe'),
      currentVersion: SERVER_VERSION,
    });
  });

  it('shopping list', async () => {
    await expect(
      createShoppingListRepository(options()).updateList(PG_USER, BUDGET, ID, {
        nm: 'Renamed',
        ver: STALE_VERSION,
      }),
    ).rejects.toMatchObject({
      message: NEUTRAL('list'),
      currentVersion: SERVER_VERSION,
    });
  });

  it('shopping list item', async () => {
    await expect(
      createShoppingListRepository(options()).updateItem(
        PG_USER,
        BUDGET,
        LIST,
        ID,
        { nm: 'Renamed', ver: STALE_VERSION },
      ),
    ).rejects.toMatchObject({
      message: NEUTRAL('item'),
      currentVersion: SERVER_VERSION,
    });
  });

  describe('receipt', () => {
    const repo = () => createReceiptRepository(options());
    const conflict = {
      message: NEUTRAL('receipt'),
      currentVersion: SERVER_VERSION,
    };

    it('updateReceiptFields', async () => {
      await expect(
        repo().updateReceiptFields(
          PG_USER,
          BUDGET,
          ID,
          { mer: 'X' },
          STALE_VERSION,
        ),
      ).rejects.toMatchObject(conflict);
    });

    it('replaceLineItems', async () => {
      await expect(
        repo().replaceLineItems(PG_USER, BUDGET, ID, [], STALE_VERSION),
      ).rejects.toMatchObject(conflict);
    });

    it('setReceiptAdjustsTarget', async () => {
      await expect(
        repo().setReceiptAdjustsTarget(
          PG_USER,
          BUDGET,
          ID,
          null,
          STALE_VERSION,
        ),
      ).rejects.toMatchObject(conflict);
    });

    it('attachReceipt', async () => {
      await expect(
        repo().attachReceipt(
          PG_USER,
          BUDGET,
          ID,
          { schId: LIST, pos: 1, mode: 'A' },
          STALE_VERSION,
        ),
      ).rejects.toMatchObject(conflict);
    });

    it('detachReceipt', async () => {
      await expect(
        repo().detachReceipt(PG_USER, BUDGET, ID, STALE_VERSION),
      ).rejects.toMatchObject(conflict);
    });

    it('delete keeps the versions for the log after the neutral sentence', async () => {
      await expect(
        repo().delete(PG_USER, BUDGET, ID, STALE_VERSION),
      ).rejects.toThrow(
        `${NEUTRAL('receipt')} (version ${SERVER_VERSION}, expected ${STALE_VERSION})`,
      );
    });
  });
});
