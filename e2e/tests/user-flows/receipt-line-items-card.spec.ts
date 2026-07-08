/**
 * Receipt "line items in ONE card" e2e (Track 3 fold).
 *
 * Proves the shipped fix visually and structurally: on a completed, itemized
 * receipt the detail page shows exactly ONE line-items surface (the unified
 * Receipt Line Items card in the association column), the left receipt-image
 * column carries NO line items in any mode, there is NO separate "Transaction
 * mapping" card, and entering edit mode reveals the folded-in controls (a
 * per-product Map picker + a per-line Deductible checkbox) inside that one
 * card. Mapping is per canonical product only: there is NO bulk multi-select
 * (no select-all, no per-row selection checkbox, no "Map N to..." bar). A
 * single-member canonical group whose printed line differs shows that line's
 * amount on its subline (G1). View mode is chips-only. Screenshots of both
 * modes are captured for the visual check.
 *
 * Runs against the stubbed parse (E2E_STUB_PARSE=1 -> deterministic Walmart
 * fixture, confident + itemized), so there is zero AI spend and the receipt is
 * ready to map the moment it opens.
 */

import { resolve } from 'path';
import { test, expect } from '../../fixtures/auth.fixture';
import { TEST_BUDGET_ID } from '../../fixtures/test-users';
import { captureIfEnabled } from '../../utils/screenshots';

const FIXTURE_IMAGE = resolve(__dirname, '../../fixtures/receipt-sample.jpg');

test.describe('Receipt line items - one unified card', () => {
  test('edit mode folds mapping + deductible controls into the single card', async ({
    authedPage,
  }, testInfo) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/receipts`);
    await expect(
      authedPage.locator('[data-testid="scan-fab"]:visible'),
    ).toBeVisible({ timeout: 10000 });

    // Upload the sample -> the stub parses it to a confident, itemized Walmart
    // receipt, and the single-scan flow auto-opens its detail page.
    await authedPage.locator('[data-testid="scan-fab"]:visible').click();
    const fileChooserPromise = authedPage.waitForEvent('filechooser');
    await authedPage
      .locator('[data-testid="scan-upload-dropzone"]:visible')
      .click();
    await (await fileChooserPromise).setFiles(FIXTURE_IMAGE);

    const detailToolbar = authedPage.locator(
      '[data-testid="receipt-detail-toolbar"]:visible',
    );
    await expect(detailToolbar).toBeVisible({ timeout: 20000 });

    // A freshly scanned receipt may auto-present the clarify dialog; dismiss it
    // so the detail page is the surface under test.
    const clarifyClose = authedPage.locator(
      '[data-testid="clarify-dialog"] button[aria-label="Close"], [data-testid="clarify-dialog"] [data-testid="clarify-cancel"]',
    );
    if (
      await clarifyClose
        .first()
        .isVisible()
        .catch(() => false)
    ) {
      await clarifyClose.first().click();
    }

    // The unified card exists once its split proposal resolves.
    const card = authedPage.locator(
      '[data-testid="receipt-line-items-card"]:visible',
    );
    await expect(card).toBeVisible({ timeout: 20000 });

    // --- VIEW mode: exactly one line-items surface, chips only, no controls. ---
    await expect(
      authedPage.locator('[data-testid="receipt-line-items-card"]:visible'),
    ).toHaveCount(1);
    // The left receipt-image column carries NO line items.
    await expect(
      authedPage.locator(
        '.receipt-review__media [data-testid="receipt-line-items-card"]',
      ),
    ).toHaveCount(0);
    // There is NO separate "Transaction mapping" card.
    await expect(
      authedPage.locator('[data-testid="needs-mapping"]'),
    ).toHaveCount(0);
    await expect(authedPage.getByText('Transaction mapping')).toHaveCount(0);
    // View mode is chips-only: no Map picker, no Deductible checkbox yet.
    await expect(card.locator('[aria-label^="Map "]')).toHaveCount(0);
    await expect(card.locator('[aria-label^="Deductible line "]')).toHaveCount(
      0,
    );
    // G1: a single-member canonical group whose printed line differs shows that
    // line's amount on its subline. The stub's milk line canonicalizes to "milk"
    // while printing "Great Value 2% Milk" at $3.48, so its subline carries the
    // amount (it used to render blank).
    const milkSubline = card.locator('.receipt-line-items__viewline', {
      hasText: 'Great Value 2% Milk',
    });
    await expect(milkSubline).toContainText('$3.48');
    await captureIfEnabled(authedPage, testInfo, 'view-mode');

    // --- EDIT mode: the pencil turns on the folded-in controls in the card. ---
    await authedPage.locator('[data-testid="receipt-detail-edit"]').click();

    // Still exactly ONE line-items surface, still empty left column, still no
    // separate mapping card.
    await expect(
      authedPage.locator('[data-testid="receipt-line-items-card"]:visible'),
    ).toHaveCount(1);
    await expect(
      authedPage.locator(
        '.receipt-review__media [data-testid="receipt-line-items-card"]',
      ),
    ).toHaveCount(0);
    await expect(
      authedPage.locator('[data-testid="needs-mapping"]'),
    ).toHaveCount(0);

    // The card now carries the mapping + deductible controls.
    await expect(card.locator('[aria-label^="Map "]').first()).toBeVisible();
    await expect(
      card.locator('[aria-label^="Deductible line "]').first(),
    ).toBeVisible();
    // G2: mapping is per canonical product only - no bulk multi-select chrome
    // anywhere (no select-all master, no per-product selection checkbox, no
    // "Map N to..." bulk bar). Each product carries only its own Map picker.
    await expect(
      authedPage.locator('[data-testid="select-all-checkbox"]'),
    ).toHaveCount(0);
    await expect(
      authedPage.locator('[data-testid="bulk-map-bar"]'),
    ).toHaveCount(0);
    await expect(card.locator('[aria-label^="Select "]')).toHaveCount(0);
    await captureIfEnabled(authedPage, testInfo, 'edit-mode');
  });
});
