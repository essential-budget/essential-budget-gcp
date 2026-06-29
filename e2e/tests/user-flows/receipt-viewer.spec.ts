/**
 * Read-only collaborator on the receipts tab (receipt plan 1, 7.10
 * sharing gates).
 *
 * A viewer (permission 'view'/read) must SEE the budget's receipts but
 * must not be able to scan or mutate: the FAB is hidden client-side and
 * every mutation is denied server-side by the atomic RLS edit check.
 * Built API-first (owner creates budget + receipt, shares, viewer
 * accepts) so it stays isolated from the seeded sharing specs.
 */

import { resolve } from 'path';
import { readFileSync } from 'fs';
import { test, expect } from '../../fixtures/auth.fixture';
import { STRANGER_USER } from '../../fixtures/test-users';
import { createApiClient, createBudget } from '../../utils/api-factory';
import { parkCursor } from '../../utils/test-helpers';

const FIXTURE_A = resolve(__dirname, '../../fixtures/receipt-sample.jpg');

test.describe('Receipts as a read-only collaborator', () => {
  test('viewer sees receipts but cannot scan or mutate', async ({
    strangerPage,
  }) => {
    // --- Owner: budget + one parsed receipt, then share as view-only ---
    const owner = await createApiClient();
    const budget = await createBudget(owner, 'Receipt Viewer Sandbox');

    const upload = await owner.api.post(`/api/budgets/${budget.id}/receipts`, {
      data: {
        imageBase64: readFileSync(FIXTURE_A).toString('base64'),
        mimeType: 'image/jpeg',
      },
    });
    expect(upload.status()).toBe(201);
    const { receipt } = await upload.json();
    await expect
      .poll(
        async () =>
          (
            await (
              await owner.api.get(
                `/api/budgets/${budget.id}/receipts/${receipt.id}`,
              )
            ).json()
          ).receipt.pst,
        { timeout: 15000 },
      )
      .toBe('C');

    const share = await owner.api.post(`/api/budgets/${budget.id}/share`, {
      data: { email: STRANGER_USER.EMAIL, permission: 'view' },
    });
    expect(share.ok()).toBe(true);

    // --- Viewer accepts the invite through the API ---
    const viewer = await createApiClient(
      STRANGER_USER.EMAIL,
      STRANGER_USER.PASSWORD,
    );
    const { invites } = await (await viewer.api.get('/api/invites')).json();
    const invite = invites.find(
      (entry: { budgetId: string }) => entry.budgetId === budget.id,
    );
    expect(invite).toBeTruthy();
    const respond = await viewer.api.post(
      `/api/invites/${invite.inviteId}/respond`,
      { data: { action: 'accept' } },
    );
    expect(respond.ok()).toBe(true);

    // --- Browser: receipts render, scan FAB is hidden ---
    await strangerPage.goto(`/tracker/budget/${budget.id}/receipts`);
    const row = strangerPage.locator('[data-testid="receipt-row"]:visible');
    await expect(row).toHaveCount(1, { timeout: 15000 });
    await expect(row).toContainText('Walmart');
    await expect(strangerPage.locator('[data-testid="scan-fab"]')).toHaveCount(
      0,
    );

    // Detail opens read-only on its full-page route; the computed tax rate
    // proves the viewer's detail + lines fetch succeeded (field values live in
    // inputs, not text content).
    await row.getByRole('button', { name: /^Open / }).click();
    const detailToolbar = strangerPage.locator(
      '[data-testid="receipt-detail-toolbar"]:visible',
    );
    await expect(detailToolbar).toBeVisible();
    await expect(
      strangerPage.locator('[data-testid="effective-tax-rate"]:visible'),
    ).toContainText('%');
    await strangerPage.goBack();
    await expect(detailToolbar).not.toBeVisible();

    // --- Server-side: every viewer mutation is denied by RLS ---
    const editAttempt = await viewer.api.put(
      `/api/budgets/${budget.id}/receipts/${receipt.id}`,
      { data: { mer: 'Hacked Mart' } },
    );
    expect(editAttempt.ok()).toBe(false);

    const deleteAttempt = await viewer.api.delete(
      `/api/budgets/${budget.id}/receipts/${receipt.id}`,
    );
    expect(deleteAttempt.ok()).toBe(false);

    const uploadAttempt = await viewer.api.post(
      `/api/budgets/${budget.id}/receipts`,
      {
        data: {
          imageBase64: readFileSync(FIXTURE_A).toString('base64'),
          mimeType: 'image/jpeg',
        },
      },
    );
    expect(uploadAttempt.ok()).toBe(false);

    // The owner's receipt is untouched
    const after = await (
      await owner.api.get(`/api/budgets/${budget.id}/receipts/${receipt.id}`)
    ).json();
    expect(after.receipt.mer).toBe('Walmart');

    // Idle the pointer so the single-row end-of-test shot has no hover band.
    await parkCursor(strangerPage);

    await owner.dispose();
    await viewer.dispose();
  });
});
