/**
 * `PlaidSyncRepository` identity writes (migration 156, R004).
 *
 * The integration suite (`integration-tests/plaid-sync-persistence.test.ts`)
 * proves the stored values against a real database. This suite pins the
 * statement shape without one: both writes carry every identity column,
 * mark the row `identity_captured = true`, cast counterparties to jsonb per
 * element, keep the ownership predicate, and bind values (never interpolate
 * them) in column order.
 *
 * The repository's injected-client seam supplies a recording tagged template
 * (the same pattern as `plaid-budget-account-links.test.ts`), so no
 * `mock.module` of db/config is needed.
 */
import { describe, it, expect } from 'bun:test';
import type postgres from 'postgres';
import { createFakeSql } from '../../jobs/__tests__/helpers/fake-sql';
import { createPlaidSyncRepository } from '../plaid-sync.repository';
import type { NormalizedTransactionWithAccount } from '../../services/TransactionNormalizer';

const PG_USER = '11111111-1111-4111-8111-111111111111';

const ZELLE: NormalizedTransactionWithAccount = {
  plaidAccountId: 'db-account-1',
  plaidTransactionId: 'tx-zelle',
  date: '2026-08-14',
  description: 'Zelle payment to JOHN SMITH Conf# 88213',
  amount: -25000,
  hash: '9ab1eb87b14ef640',
  merchantName: null,
  counterparties: [{ name: 'Zelle', type: 'payment_app' }],
  paymentPayee: 'JOHN SMITH',
  paymentPayer: null,
  categoryPrimary: 'TRANSFER_OUT',
};

const GOOGLE: NormalizedTransactionWithAccount = {
  plaidAccountId: 'db-account-2',
  plaidTransactionId: 'tx-google',
  date: '2026-08-15',
  description: 'Google',
  amount: -1399,
  hash: '0b405d0752c28180',
  merchantName: 'Google',
  counterparties: [],
  paymentPayee: null,
  paymentPayer: null,
  categoryPrimary: null,
};

function repoWithFakeSql() {
  const fake = createFakeSql();
  const repo = createPlaidSyncRepository(
    fake.sql as unknown as postgres.TransactionSql,
  );
  return { repo, fake };
}

/** The eleven unnest arrays, in the column order both statements declare. */
const EXPECTED_COLUMNS = [
  ['db-account-1', 'db-account-2'],
  ['tx-zelle', 'tx-google'],
  ['2026-08-14', '2026-08-15'],
  ['Zelle payment to JOHN SMITH Conf# 88213', 'Google'],
  [-25000, -1399],
  ['9ab1eb87b14ef640', '0b405d0752c28180'],
  [null, 'Google'],
  ['[{"name":"Zelle","type":"payment_app"}]', '[]'],
  ['JOHN SMITH', null],
  [null, null],
  ['TRANSFER_OUT', null],
];

describe('PlaidSyncRepository.storeSyncedTransactions (identity)', () => {
  it('inserts every identity column and marks the row captured', async () => {
    const { repo, fake } = repoWithFakeSql();

    await repo.storeSyncedTransactions(PG_USER, [ZELLE, GOOGLE]);

    expect(fake.calls).toHaveLength(1);
    const { text, values } = fake.calls[0];
    expect(text).toContain(
      'merchant_name, counterparties, payment_payee, payment_payer, category_primary, identity_captured )',
    );
    // Literal TRUE for identity_captured, jsonb cast per element after unnest.
    expect(text).toContain(
      't.merchant_name, t.counterparties::jsonb, t.payment_payee, t.payment_payer, t.category_primary, true FROM unnest(',
    );
    // Ownership through plaid_accounts -> plaid_items is unchanged.
    expect(text).toContain('AND pi.user_id = ?::uuid');
    expect(text).toContain(
      'ON CONFLICT (plaid_account_id, plaid_transaction_id, date) DO NOTHING',
    );
    expect(values).toEqual([...EXPECTED_COLUMNS, PG_USER]);
  });

  it('writes nothing for an empty batch', async () => {
    const { repo, fake } = repoWithFakeSql();

    await repo.storeSyncedTransactions(PG_USER, []);

    expect(fake.calls).toEqual([]);
  });
});

describe('PlaidSyncRepository.updateSyncedTransactions (identity)', () => {
  it('refreshes every identity column and marks the row captured', async () => {
    const { repo, fake } = repoWithFakeSql();

    await repo.updateSyncedTransactions(PG_USER, [ZELLE, GOOGLE]);

    expect(fake.calls).toHaveLength(1);
    const { text, values } = fake.calls[0];
    expect(text).toContain(
      'merchant_name = u.merchant_name, counterparties = u.counterparties::jsonb, payment_payee = u.payment_payee, payment_payer = u.payment_payer, category_primary = u.category_primary, identity_captured = true,',
    );
    // description and hash are still refreshed from the normalized row.
    expect(text).toContain('description = u.description');
    expect(text).toContain('hash = u.hash');
    expect(text).toContain('AND pi.user_id = ?::uuid');
    expect(values).toEqual([...EXPECTED_COLUMNS, PG_USER]);
  });

  it('writes nothing for an empty batch', async () => {
    const { repo, fake } = repoWithFakeSql();

    await repo.updateSyncedTransactions(PG_USER, []);

    expect(fake.calls).toEqual([]);
  });
});
