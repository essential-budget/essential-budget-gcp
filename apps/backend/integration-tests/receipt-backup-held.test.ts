/**
 * Backups containing held ('H') receipts must round-trip (the #14 fix), against
 * a real DB. Migration 078 added 'H' to the receipts status constraint, but the
 * backup exporter has no status filter, so a backup taken while a bulk-backfill
 * held receipt exists used to fail Zod validation on restore (the enum was
 * 'P'|'C'|'F'). This exercises export -> validate with a held receipt present.
 *
 * Run with: DATABASE_URL=postgresql://localhost:5432/my_eb_app_test bun test \
 *   integration-tests/receipt-backup-held.test.ts
 */

import { describe, test, expect, beforeEach, afterEach } from 'bun:test';
import { randomUUID } from 'crypto';
import { sql } from '../src/db/config';
import { createReceiptRepository } from '../src/repositories/receipt.repository';
import { createBackupRepository } from '../src/repositories/backup.repository';
import { validateBackupData } from '@my-eb-app/shared';

const allUserIds: string[] = [];
const allBudgetIds: string[] = [];
let userId: string;
let budgetId: string;

beforeEach(async () => {
  userId = randomUUID();
  budgetId = randomUUID();
  allUserIds.push(userId);
  allBudgetIds.push(budgetId);
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${userId}, ${`fb_${userId}`}, ${`backup-${userId}@example.com`})
  `;
  await sql`INSERT INTO budgets (id, name, currency) VALUES (${budgetId}, 'Backup Held Test', 'USD')`;
  await sql`
    INSERT INTO budget_access
      (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES (${budgetId}, ${userId}, ${`backup-${userId}@example.com`}, 'owner', NOW())
  `;
  // The backup schema requires at least one account and one category.
  await sql`INSERT INTO accounts (id, budget_id, name, icon_name) VALUES (${randomUUID()}, ${budgetId}, 'Checking', 'Wallet')`;
  await sql`INSERT INTO categories (id, budget_id, name, type, icon_name) VALUES (${randomUUID()}, ${budgetId}, 'Expenses', 'E', 'Wallet')`;
});

afterEach(async () => {
  await sql`DELETE FROM receipts WHERE budget_id = ANY(${allBudgetIds}::uuid[])`;
  await sql`DELETE FROM accounts WHERE budget_id = ANY(${allBudgetIds}::uuid[])`;
  await sql`DELETE FROM categories WHERE budget_id = ANY(${allBudgetIds}::uuid[])`;
  await sql`DELETE FROM budget_access WHERE budget_id = ANY(${allBudgetIds}::uuid[])`;
  await sql`DELETE FROM budgets WHERE id = ANY(${allBudgetIds}::uuid[])`;
  await sql`DELETE FROM users WHERE id = ANY(${allUserIds}::uuid[])`;
  allUserIds.length = 0;
  allBudgetIds.length = 0;
});

describe('Backup with a held (H) receipt (#14)', () => {
  test('exports the held receipt and the backup passes restore validation', async () => {
    const receiptRepo = createReceiptRepository({
      firebaseUid: `fb_${userId}`,
    });
    const held = await receiptRepo.create(userId, budgetId, {
      createdBy: userId,
      pst: 'H',
      mer: 'Costco',
      dt: '2026-01-15',
      tot: 5000,
    });
    expect(held).not.toBeNull();

    const backupRepo = createBackupRepository({ firebaseUid: `fb_${userId}` });
    const backup = await backupRepo.exportBudget(userId, budgetId);
    expect(backup).not.toBeNull();

    // The held receipt is in the export, carrying its 'H' status.
    const receipts = (backup as { receipts?: Array<{ pst?: string }> })
      .receipts;
    expect(receipts?.some((r) => r.pst === 'H')).toBe(true);

    // validateBackupData is the restore-time Zod check that used to throw on 'H'.
    const result = validateBackupData(backup);
    expect(result.success).toBe(true);
  });
});
