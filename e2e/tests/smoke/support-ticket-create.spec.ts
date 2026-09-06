/**
 * Support & Feedback create smoke (support modal A2, R14 / R4 / R7 / R9).
 *
 * One end-to-end round trip through the REAL support pipeline: the beta flag
 * is granted the way the owner grants it (SQL, no endpoint), the user opens
 * `/user/support`, sends a message with one PNG screenshot through the modal,
 * and the ticket comes back on the list and in its thread with the image.
 *
 * Why this exists: every unit test of the modal fakes `SupportApiService`, so
 * the whole seam below it - `fetchWithAuth`'s bearer token, the strict
 * `CreateTicketSchema` body the client assembles from five browser facts, the
 * base64 upload, the beta gate on `/api/support/*`, the derived subject - is
 * only ever proven here. The spec asserts the create's 201 itself rather than
 * trusting the optimistic UI, for the same reason `mutation-smoke.spec.ts`
 * does.
 *
 * The flag helper is load-bearing, not decorative: without it every
 * `/api/support/*` call answers 403 and the routes redirect home, so the spec
 * FAILS (it never skips) if the grant is removed - which is R14's evidence
 * that the gate is real.
 *
 * Runs in `e2e/tests/smoke/`, so `bun run test:e2e:smoke` and the pre-push
 * critical suite both carry it.
 */

import { test, expect } from '../../fixtures/auth.fixture';
import { createApiClient } from '../../utils/api-factory';
import { markUserBetaFeatureByFirebaseUid } from '../../utils/test-db';
import {
  clickSaveAndWaitForResponse,
  waitForModalInteractive,
} from '../../utils/test-helpers';

/**
 * A 16x16 PNG (461 bytes), in memory - Amendment A1 #8: no fixture file is
 * added. Real PNG bytes, because the server sniffs the signature and refuses
 * a claim the bytes do not support; 16x16 rather than 1x1 because
 * `UploadAttachmentSchema` requires at least 100 base64 characters, which a
 * 1x1 does not reach (it is 96, and the upload answers 400 INVALID_INPUT).
 */
const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAABlElEQVR42hWRURFEMQjEkFAJSKgEJFQCEiohEiqhEpCAhEpAAhLuHt87THYjIgxBhSmYsAQXtoBwhCuEkMITSmhBZDAGOpgDG6yBD/aAwRncQQxy8AY16IGIMhRVpmLKUlzZCspRrhJKKk8ppRWRyZjoZE5ssiY+2RMmZ3InMcnJm9SkJyLGMNSYhhnLcGMbGMe4RhhpPKOMNkQWY6GLubDFWvhiL1icxV3EIhdvUYteiDjDUWc65izHne3gHOc64aTznHLaEdmMjW7mxjZr45u9YXM2dxOb3LxNbXoj8g2IfiWxDwT/wt8duBCQ8KCg/3rkMA56mAc7rIMf9vni53APccjDO9Shz9/DZVz0Mi92WRe/7Ps9P5d7iUte3qUuff8eghFoMAMLVuDBjg/lBDeIIIMXVNDx95CMRJOZWLIST3Z+4Ce5SSSZvKSSzr+Hx3joYz7ssR7+2O+reR73EY98vEc9+v09FKPQYhZWrMKLXd8op7hFFFm8ooquv4dmNNrMxprVeLP7m/A0t4kmm9dU080PiAJwEJ0YhngAAAAASUVORK5CYII=';

test.describe('Support ticket create smoke', () => {
  test.beforeAll(async () => {
    // `users.beta_features` has no write endpoint (the owner runs SQL), so the
    // grant goes through the fixture seam, keyed by the seeded user's own UID.
    const client = await createApiClient();
    try {
      await markUserBetaFeatureByFirebaseUid(client.firebaseUid, 'support');
    } finally {
      await client.dispose();
    }
  });

  test('sends a support message with a screenshot through the real pipeline', async ({
    authedPage,
  }) => {
    const message = `Smoke: the receipt scan failed on my phone ${Date.now()}`;

    await authedPage.goto('/user/support');

    const composeButton = authedPage.locator('[data-testid="support-compose"]');
    await expect(composeButton).toBeVisible({ timeout: 15000 });
    await composeButton.click();

    const modal = authedPage.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);

    // Category + message are what Save waits on. Filled as one retried unit:
    // a fill that lands before the ion-textarea hydrates sets the native
    // value without reaching React state, and Save then stays disabled.
    const saveButton = modal.getByRole('button', { name: 'Save', exact: true });
    await expect(async () => {
      await modal.locator('ion-radio[value="bug"]').click();
      await modal.locator('ion-textarea textarea').fill(message);
      await expect(saveButton).toBeEnabled({ timeout: 2000 });
    }).toPass({ timeout: 30000 });

    // --- The screenshot uploads on pick, outside Save (R7 / S5) ---
    const fileChooserPromise = authedPage.waitForEvent('filechooser');
    await modal
      .locator('ion-button')
      .filter({ hasText: 'Add screenshot' })
      .click();
    const fileChooser = await fileChooserPromise;
    await fileChooser.setFiles({
      name: 'support-screenshot.png',
      mimeType: 'image/png',
      buffer: Buffer.from(PNG_BASE64, 'base64'),
    });

    const attachment = modal.locator('[data-testid="support-attachment"]');
    await expect(attachment).toHaveCount(1);
    await expect(attachment).toHaveAttribute('data-status', 'ready', {
      timeout: 20000,
    });

    // --- CREATE (POST /api/support/tickets) ---
    // Registered before the click, so the helper's own click is what it sees.
    const createResponse = authedPage.waitForResponse(
      (response) =>
        response.url().includes('/api/support/tickets') &&
        response.request().method() === 'POST',
      { timeout: 20000 },
    );
    await clickSaveAndWaitForResponse(authedPage, modal, 'support');
    expect((await createResponse).status()).toBe(201);
    await expect(modal).not.toBeVisible({ timeout: 10000 });

    // --- The list reloads and carries the new ticket (R9, S11) ---
    // The subject the server derives from the opening message is the message
    // itself here (well under the 120-character cut).
    const row = authedPage
      .locator('[data-testid="support-ticket-row"]')
      .filter({ hasText: message });
    await expect(row).toBeVisible({ timeout: 15000 });

    // --- The thread shows the message and its screenshot (R10, S7) ---
    await row.click();
    const bubble = authedPage.locator('[data-testid="support-message"]');
    await expect(bubble).toHaveCount(1);
    await expect(bubble).toContainText(message);
    // Fetched with the bearer token into an object URL - a plain <img src>
    // against the API would 401 and leave the placeholder instead.
    await expect(
      authedPage.locator('[data-testid="attachment-image"]'),
    ).toBeVisible({ timeout: 20000 });
  });
});
