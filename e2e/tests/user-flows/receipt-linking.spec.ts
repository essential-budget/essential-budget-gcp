/**
 * Receipt linking flows (receipt plan 1, Phase 3 e2e with stubbed parse).
 *
 * The seed data includes a 'Walmart Run' item (weekly Mondays, $14.93)
 * matching the stub parse fixture, so the suggestion stages are
 * deterministic:
 *  - 1st upload: matcher suggestion (one-tap Link; never auto) ->
 *    unattached -> Link flow.
 *  - 2nd upload (different image, same stub fixture): merchant learning
 *    with amount + date agreement -> AUTO-links with toast Undo; undo
 *    restores the unlinked state; relinking later from receipt detail
 *    works too (the toast is not a deadline).
 */

import { resolve } from 'path';
import { test, expect, getFirebaseAuthData } from '../../fixtures/auth.fixture';
import { RECEIPTS_BUDGET_ID, TEST_USER } from '../../fixtures/test-users';
import { E2E_BACKEND_URL } from '../../fixtures/test-env';

const WALMART_ITEM_ID = 'd0000000-0000-4000-8000-00000000000c';

const FIXTURE_A = resolve(__dirname, '../../fixtures/receipt-sample.jpg');
const FIXTURE_B = resolve(__dirname, '../../fixtures/receipt-sample-2.jpg');

async function uploadFixture(
  authedPage: import('@playwright/test').Page,
  fixturePath: string,
) {
  const uploadResponse = authedPage.waitForResponse(
    (response) =>
      response.url().endsWith('/receipts') &&
      response.request().method() === 'POST',
  );
  await authedPage.locator('[data-testid="scan-fab"]:visible').click();
  const chooser = authedPage.waitForEvent('filechooser');
  await authedPage
    .locator('[data-testid="scan-upload-dropzone"]:visible')
    .click();
  await (await chooser).setFiles(fixturePath);
  const response = await uploadResponse;
  expect(response.status()).toBe(201);
  return (await response.json()).receipt.id as string;
}

test.describe('Receipt linking (stubbed parse)', () => {
  test('suggestion link, merchant-learning auto-link, undo from toast, relink from detail', async ({
    authedPage,
  }) => {
    await authedPage.goto(`/tracker/budget/${RECEIPTS_BUDGET_ID}/receipts`);
    await expect(
      authedPage.locator('[data-testid="scan-fab"]:visible'),
    ).toBeVisible({
      timeout: 10000,
    });

    // --- 1st upload: parses, stays unattached (matcher is one-tap only) ---
    const firstId = await uploadFixture(authedPage, FIXTURE_A);
    // The single-scan auto-open jumps into the parsed receipt; return to the
    // list this section exercises.
    const detailToolbar = authedPage.locator(
      '[data-testid="receipt-detail-toolbar"]:visible',
    );
    await expect(detailToolbar).toBeVisible({ timeout: 15000 });
    await authedPage.goBack();
    await expect(detailToolbar).not.toBeVisible();
    const firstRow = authedPage
      .locator('[data-testid="receipt-row"]:visible')
      .first();
    await expect(firstRow).toContainText('Walmart', { timeout: 15000 });
    // Unlinked carries NO badge (owner, 2026-08-07): linking is optional, so
    // the list says nothing until there IS a link.
    await expect(
      firstRow.locator('[data-testid="badge-attachment"]'),
    ).toHaveCount(0);

    // Unattached -> Link flow: open the detail page, accept the matcher
    // suggestion. Slice 5a made the detail a full-page route, not a modal.
    await firstRow.getByRole('button', { name: /^Open / }).click();
    await expect(detailToolbar).toBeVisible();
    const suggestionCard = authedPage.locator(
      '[data-testid="suggestion-card"]:visible',
    );
    await expect(suggestionCard).toBeVisible({ timeout: 10000 });
    await expect(suggestionCard).toContainText('Walmart Run');
    await authedPage
      .locator('[data-testid="accept-suggestion"]:visible')
      .click();
    await expect(
      authedPage.locator('[data-testid="link-section-linked"]:visible'),
    ).toBeVisible({ timeout: 10000 });
    await authedPage.goBack();
    await expect(detailToolbar).not.toBeVisible();
    await expect(
      authedPage
        .locator('[data-testid="receipt-row"]:visible')
        .first()
        .locator('[data-testid="badge-attachment"]'),
    ).toContainText('Linked to Walmart Run', { timeout: 10000 });

    // --- 2nd upload: merchant learning auto-links. The single-scan auto-open
    // lands ON the receipt (no toast when you are already looking at it), so
    // "undo" IS the detail's own Unlink. ---
    const secondId = await uploadFixture(authedPage, FIXTURE_B);
    expect(secondId).not.toBe(firstId);
    await expect(detailToolbar).toBeVisible({ timeout: 15000 });
    await expect(
      authedPage.locator('[data-testid="link-section-linked"]:visible'),
    ).toBeVisible({ timeout: 10000 });
    await authedPage.locator('[data-testid="unlink-button"]:visible').click();
    await expect(
      authedPage.locator('[data-testid="link-section-unattached"]:visible'),
    ).toBeVisible({ timeout: 10000 });
    await authedPage.goBack();
    await expect(detailToolbar).not.toBeVisible();

    // Unlinking restored the unattached state on the list too.
    const secondRow = authedPage
      .locator('[data-testid="receipt-row"]:visible')
      .first();
    await expect(
      secondRow.locator('[data-testid="badge-attachment"]'),
    ).toHaveCount(0, { timeout: 10000 });

    // --- Relink later from the receipt detail page (the toast is not a deadline) ---
    await secondRow.getByRole('button', { name: /^Open / }).click();
    const relinkToolbar = authedPage.locator(
      '[data-testid="receipt-detail-toolbar"]:visible',
    );
    await expect(relinkToolbar).toBeVisible();
    await expect(
      authedPage.locator('[data-testid="suggestion-card"]:visible'),
    ).toBeVisible({ timeout: 10000 });
    await authedPage
      .locator('[data-testid="accept-suggestion"]:visible')
      .click();
    await expect(
      authedPage.locator('[data-testid="link-section-linked"]:visible'),
    ).toBeVisible({ timeout: 10000 });
    await authedPage.locator('[data-testid="unlink-button"]:visible').click();
    await expect(
      authedPage.locator('[data-testid="link-section-unattached"]:visible'),
    ).toBeVisible({ timeout: 10000 });
    // Relink so the lifecycle scenario below has an attached receipt
    await authedPage
      .locator('[data-testid="accept-suggestion"]:visible')
      .click();
    await expect(
      authedPage.locator('[data-testid="link-section-linked"]:visible'),
    ).toBeVisible({ timeout: 10000 });
    await authedPage.goBack();
    await expect(relinkToolbar).not.toBeVisible();

    // --- Lifecycle detach (plan section 6 / 10.1): editing the schedule's
    // timing cascades a detach in the same transaction; the receipt
    // SURVIVES in the list and its badge flips live via SSE ---
    const { idToken } = await getFirebaseAuthData(
      TEST_USER.EMAIL,
      TEST_USER.PASSWORD,
    );
    const editResponse = await authedPage.request.put(
      `${E2E_BACKEND_URL}/api/budgets/${RECEIPTS_BUDGET_ID}/flows/${WALMART_ITEM_ID}`,
      {
        headers: { Authorization: `Bearer ${idToken}` },
        data: {
          // Replace the weekly schedule with different timing (no id ->
          // the old schedule cascade-deletes, which is a timing change)
          sch: [
            {
              amt: 1493,
              rep: true,
              weekly: false,
              evy: 1,
              // The 10th keeps the first occurrence within the matcher's
              // monthly date tolerance (5 days) of the fixture receipt
              // date (2026-06-08), so the resolve scenario below can
              // re-link through the suggestion UI after the detach.
              dts: [10],
              beg: '2026-06-10T12:00:00.000Z',
            },
          ],
        },
      },
    );
    expect(editResponse.ok()).toBe(true);

    const rows = authedPage.locator('[data-testid="receipt-row"]:visible');
    await expect(rows).toHaveCount(2); // both receipts survive
    await expect(
      rows.first().locator('[data-testid="badge-attachment"]'),
    ).toHaveCount(0, { timeout: 15000 });
    await expect(
      rows.nth(1).locator('[data-testid="badge-attachment"]'),
    ).toHaveCount(0, { timeout: 15000 });

    // --- Resolve -> History strip (plan section 6 / 7.2): re-link one
    // receipt to the replacement schedule, resolve that event; resolve
    // stamps history_id on attached receipts, the badge flips to Resolved
    // live (SSE), and the receipt shows in the History detail's strip ---
    const relinkRow = rows.first();
    await relinkRow.getByRole('button', { name: /^Open / }).click();
    const resolveToolbar = authedPage.locator(
      '[data-testid="receipt-detail-toolbar"]:visible',
    );
    await expect(resolveToolbar).toBeVisible();
    await expect(
      authedPage.locator('[data-testid="suggestion-card"]:visible'),
    ).toBeVisible({ timeout: 10000 });
    await authedPage
      .locator('[data-testid="accept-suggestion"]:visible')
      .click();
    await expect(
      authedPage.locator('[data-testid="link-section-linked"]:visible'),
    ).toBeVisible({ timeout: 10000 });
    await authedPage.goBack();
    await expect(resolveToolbar).not.toBeVisible();

    // Read back which occurrence it linked to, then resolve that event
    const listResponse = await authedPage.request.get(
      `${E2E_BACKEND_URL}/api/budgets/${RECEIPTS_BUDGET_ID}/receipts`,
      { headers: { Authorization: `Bearer ${idToken}` } },
    );
    expect(listResponse.ok()).toBe(true);
    const listBody = (await listResponse.json()) as {
      receipts: Array<{ id: string; schId?: string; pos?: number }>;
    };
    const attached = listBody.receipts.find((receipt) => receipt.schId);
    expect(attached).toBeTruthy();
    // Replacement schedule: monthly on the 10th starting 2026-06-10, so
    // pos N falls on the 15th of the Nth month from June 2026.
    const dueOn = new Date(
      Date.UTC(2026, 5 + (attached!.pos! - 1), 10, 12),
    ).toISOString();
    const resolveResponse = await authedPage.request.post(
      `${E2E_BACKEND_URL}/api/budgets/${RECEIPTS_BUDGET_ID}/flows/${WALMART_ITEM_ID}/resolve-event`,
      {
        headers: { Authorization: `Bearer ${idToken}` },
        data: {
          flowEvent: {
            schId: attached!.schId,
            pos: attached!.pos,
            dueOn,
            payOn: dueOn,
            amt: 1493,
            schedule: { amt: 1493 },
            item: {
              id: WALMART_ITEM_ID,
              nm: 'Walmart Run',
              act: 'a0000000-0000-4000-8000-00000000000c',
              cat: 'c0000000-0000-4000-8000-00000000000c',
            },
          },
          status: 'R',
        },
      },
    );
    expect(resolveResponse.ok()).toBe(true);

    // Badge flips to Resolved via SSE (histId wins over schId/pos)
    await expect(
      authedPage
        .locator('[data-testid="badge-attachment"]:visible', {
          hasText: 'Resolved',
        })
        .first(),
    ).toBeVisible({ timeout: 15000 });

    // History detail shows the receipt in the strip
    await authedPage.locator('ion-tab-button[tab="history"]').click();
    await expect(authedPage.locator('.ag-root-wrapper').first()).toBeVisible({
      timeout: 10000,
    });
    const historyRow = authedPage
      .locator('.ag-row', { hasText: 'Walmart Run' })
      .first();
    await expect(historyRow).toBeVisible({ timeout: 10000 });
    await historyRow.dblclick();
    const historyModal = authedPage.locator('ion-modal.show-modal').last();
    await expect(historyModal).toBeVisible({ timeout: 5000 });
    const strip = historyModal.locator('[data-testid="event-receipts-strip"]');
    await expect(strip).toBeVisible({ timeout: 10000 });
    await expect(
      strip.locator('[data-testid="event-receipt-row"]').first(),
    ).toContainText('Walmart');
  });
});
