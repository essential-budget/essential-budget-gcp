/**
 * Receipt-first workflow: the full unicorn journey (receipt plan 2026-08-06,
 * slice 9).
 *
 * One continuous story as ONE fresh user, end to end against the REAL stack
 * (stubbed parse fixtures only - zero AI):
 *
 *   welcome fork -> "My Budget" container created -> lands on Receipts with
 *   the receipts-first tab order -> journey card collecting -> scans cross
 *   the D8 threshold -> ready -> Build review with EXACT deterministic
 *   amounts -> apply (new manual account) -> categories/flows in Setup ->
 *   more scans -> Setup card update badge -> apply the revision -> quiet.
 *
 * Seeding: every receipt goes through the real upload -> parse-worker ->
 * SSE pipeline (E2E_STUB_PARSE keyed by image sha256), then gets its date
 * corrected through the review PATCH endpoint - a real user action that also
 * recomputes the fingerprint, so one fixture image can seed many distinct
 * eligible receipts. The fresh user is marked premium via the same manual
 * override seam the seed script uses for the fixture user (free tier's
 * 5-scans-per-month on-ramp is monetization policy, not this journey).
 *
 * EXPECTED AMOUNTS (pinned literals; the engine must reproduce them):
 * Walmart fixture (receipt-sample-2.jpg, $14.50 paid) allocates by
 * non-discount line weights (milk 348 -> Dairy & eggs, bananas 134 ->
 * Produce, printer paper 899 -> Household; weights sum 1381) via largest
 * remainder: Household 944, Dairy & eggs 365, Produce 141 cents per receipt.
 * Corner Cafe fixture (receipt-nomatch.jpg, $4.00) is all Beverages: 400.
 *
 * Build set: 8 Walmart + 3 Cafe receipts, 2026-07-03..2026-07-17 (15 days,
 * no full calendar month -> 'early' method: total * (365/12) / 15, rounded
 * UP to the next dollar):
 *   Household   8 x 944 = 7552 -> 15313.7.. -> $154.00
 *   Dairy & eggs 8 x 365 = 2920 ->  5921.1.. ->  $60.00
 *   Produce     8 x 141 = 1128 ->  2287.3.. ->  $23.00
 *   Beverages   3 receipts: below the 4-receipt department floor -> absent.
 * Update set adds 2 Walmart + 1 Cafe through 2026-07-21 (19-day span):
 *   Household   10 x 944 = 9440 -> 15112.2.. -> $152.00 (revision)
 *   Dairy & eggs 10 x 365 = 3650 ->  5843.2.. ->  $59.00 (revision)
 *   Produce     10 x 141 = 1410 ->  2257.2.. ->  $23.00 (unchanged -> no row)
 *   Beverages    4 x 400 = 1600 ->  2561.4.. ->  $26.00 (NEW category)
 */

import { resolve } from 'path';
import { test, expect, setupAuthentication } from '../../fixtures/auth.fixture';
import { signUpFreshUser } from '../../utils/fresh-user';
import { markUserPremiumByFirebaseUid } from '../../utils/test-db';
import { createApiClient, type ApiClient } from '../../utils/api-factory';
import { seedDatedReceipt, setReceiptDate } from '../../utils/receipt-seeding';
import { clickSaveButton, openScanFileChooser } from '../../utils/test-helpers';

const WALMART_FIXTURE = resolve(
  __dirname,
  '../../fixtures/receipt-sample-2.jpg',
);
const CAFE_FIXTURE = resolve(__dirname, '../../fixtures/receipt-nomatch.jpg');

// Absolute past dates: deterministic regardless of the run date (the engine
// has no now-relative window), spanning 15 days with no full calendar month.
const WALMART_BUILD_DATES = [
  '2026-07-03',
  '2026-07-05',
  '2026-07-07',
  '2026-07-09',
  '2026-07-11',
  '2026-07-13',
  '2026-07-15',
  '2026-07-17',
];
const CAFE_BUILD_DATES = ['2026-07-04', '2026-07-08', '2026-07-12'];
const WALMART_UPDATE_DATES = ['2026-07-19', '2026-07-21'];
const CAFE_UPDATE_DATES = ['2026-07-20'];

test.describe('Receipt-first unicorn journey', () => {
  test('fork to built budget to applied revision, without ever seeing a bank screen', async ({
    browser,
  }) => {
    // The journey is one long story: 14 real parse round trips plus two
    // apply flows, on engines down to mobile WebKit.
    test.setTimeout(300_000);

    const user = await signUpFreshUser('receipt-journey', 'Journey User');
    const context = await browser.newContext();
    let client: ApiClient | null = null;
    try {
      await setupAuthentication(
        context,
        user.email,
        user.password,
        user.displayName,
      );
      const page = await context.newPage();

      // --- The welcome fork (D4): intro -> features -> intent fork --------
      // Generous cold-boot budget: a brand-new user's first paint runs the
      // full bootstrap (login, user creation, settings, budgets) against a
      // dev-server stack that may be busy compiling for parallel specs.
      await page.goto('/tracker/budgets');
      await expect(page.getByText('Welcome to Essential Budget!')).toBeVisible({
        timeout: 45_000,
      });

      // The PostgreSQL user now exists (bootstrap /login ran), so the
      // premium fixture seam can apply before any scan-quota check.
      await markUserPremiumByFirebaseUid(user.firebaseUid);

      await page.getByRole('button', { name: 'Get Started' }).click();
      await page.getByRole('button', { name: 'Continue' }).click();
      await expect(
        page.getByRole('button', { name: 'Start with a budget' }),
      ).toBeVisible();
      await page
        .getByRole('button', { name: 'Start by capturing receipts' })
        .click();

      // Name step: "My Budget" prefilled (D1 default), then create.
      const nameInput = page.getByLabel('Budget name');
      await expect(nameInput).toHaveValue('My Budget');
      await page
        .getByRole('button', { name: 'Start Capturing Receipts' })
        .click();

      // --- Landed on the Receipts tab of the new container ----------------
      await page.waitForURL(/\/tracker\/budget\/[0-9a-f-]+\/receipts/, {
        timeout: 30_000,
      });
      const budgetId = page
        .url()
        .match(/\/tracker\/budget\/([0-9a-f-]+)\/receipts/)![1];

      // Receipts-first tab order (D3): Receipts, Setup, Planner, Reports,
      // More - History has no tab of its own in this mode.
      const tabBar = page.locator('ion-tab-bar.tabs-bar:visible');
      await expect(tabBar).toBeVisible({ timeout: 15_000 });
      expect(
        await tabBar
          .locator('ion-tab-button')
          .evaluateAll((els) => els.map((el) => el.getAttribute('tab'))),
      ).toEqual(['receipts', 'setup', 'planner', 'reports', 'more']);

      // Journey card, day one: collecting with the D8 span goal first.
      const journeyCard = page.locator('[data-testid="journey-card"]:visible');
      await expect(journeyCard).toBeVisible({ timeout: 15_000 });
      await expect(
        page.locator('[data-testid="journey-progress"]:visible'),
      ).toHaveText(
        'No receipts yet. Start scanning: your budget proposal unlocks once ' +
          'your receipts cover 2 weeks.',
      );

      // --- First scan through the REAL capture surface --------------------
      // (openScanFileChooser handles both layouts: the desktop dropzone
      // dialog and the phone action-sheet drawer.)
      const uploadResponsePromise = page.waitForResponse(
        (response) =>
          response.url().includes('/receipts') &&
          response.request().method() === 'POST',
      );
      const fileChooser = await openScanFileChooser(page);
      await fileChooser.setFiles(WALMART_FIXTURE);
      const uploadResponse = await uploadResponsePromise;
      expect(uploadResponse.status()).toBe(201);
      const firstReceiptId = (await uploadResponse.json()).receipt.id as string;

      // The single-scan auto-open jumps into the parsed receipt; return to
      // the list (same handling as receipts.spec.ts).
      const detailToolbar = page.locator(
        '[data-testid="receipt-detail-toolbar"]:visible',
      );
      await expect(detailToolbar).toBeVisible({ timeout: 20_000 });
      await page.goBack();
      await expect(detailToolbar).not.toBeVisible();
      await expect(
        page.locator('[data-testid="receipt-row"]:visible').first(),
      ).toContainText('Walmart', { timeout: 15_000 });

      // The card reloaded when the parse settled: live progress.
      await expect(
        page.locator('[data-testid="journey-progress"]:visible'),
      ).toContainText('1 receipt across 1 day.', { timeout: 15_000 });

      // --- Cross the D8 threshold through the real pipeline ---------------
      client = await createApiClient(user.email, user.password);
      // Backdate the UI-scanned receipt first: its fingerprint moves off the
      // fixture date, so the next identical upload parses clean (no dupe).
      await setReceiptDate(
        client,
        budgetId,
        firstReceiptId,
        WALMART_BUILD_DATES[0],
      );
      for (const date of WALMART_BUILD_DATES.slice(1)) {
        await seedDatedReceipt(client, budgetId, WALMART_FIXTURE, date);
      }
      for (const date of CAFE_BUILD_DATES) {
        await seedDatedReceipt(client, budgetId, CAFE_FIXTURE, date);
      }

      // --- Ready: the journey card offers the build ------------------------
      await page.reload();
      await expect(journeyCard).toBeVisible({ timeout: 20_000 });
      await expect(journeyCard).toContainText(
        'Build your budget from your 11 receipts.',
      );
      await page.locator('[data-testid="journey-build"]:visible').click();

      const review = page.locator('ion-modal.show-modal').last();
      await expect(review.getByText('Build from Receipts')).toBeVisible({
        timeout: 15_000,
      });

      // EXACT deterministic rows, sorted by amount: no AI, no variance.
      await expect(review.locator('.build-review__row-name')).toHaveText([
        'Household',
        'Dairy & eggs',
        'Produce',
      ]);
      await expect(
        review.locator(
          '[data-testid="build-row-amount-cat:household"] input:not(.cloned-input)',
        ),
      ).toHaveValue('$154.00');
      await expect(
        review.locator(
          '[data-testid="build-row-amount-cat:dairy-eggs"] input:not(.cloned-input)',
        ),
      ).toHaveValue('$60.00');
      await expect(
        review.locator(
          '[data-testid="build-row-amount-cat:produce"] input:not(.cloned-input)',
        ),
      ).toHaveValue('$23.00');
      // Every amount discloses its basis, honestly labeled as an estimate.
      await expect(
        review.getByText('Early estimate from 8 receipts across 2 weeks.'),
      ).toHaveCount(3);

      // --- The explicit paying-account step (D10) --------------------------
      await review.getByRole('button', { name: 'Next', exact: true }).click();
      await expect(
        review.getByText(
          'Choose the account these monthly amounts are paid from.',
        ),
      ).toBeVisible();
      // Zero accounts on this container: creating one is the only path, and
      // Save stays disabled until it is explicitly named.
      const saveButton = review.getByRole('button', {
        name: 'Save',
        exact: true,
      });
      const accountNameInput = review.locator(
        '[data-testid="build-account-name"] input:not(.cloned-input)',
      );
      await expect(accountNameInput).toBeVisible({ timeout: 15_000 });
      await expect(saveButton).toBeDisabled();
      await accountNameInput.fill('Everyday Checking');
      const balanceInput = review.locator(
        '[data-testid="build-account-balance"] input:not(.cloned-input)',
      );
      await balanceInput.click();
      await balanceInput.fill('500.00');
      await clickSaveButton(review);

      // --- Built: confirmation, quiet card, real structure -----------------
      await expect(
        page.getByText('Your budget was built from your receipts.', {
          exact: false,
        }),
      ).toBeVisible({ timeout: 20_000 });
      // The card refreshed to 'built' with an empty diff and disappeared.
      await expect(page.locator('[data-testid="journey-card"]')).toHaveCount(
        0,
        { timeout: 15_000 },
      );

      // Server truth: the created structure matches the engine EXACTLY (an
      // empty update diff is only possible when every flow amount equals the
      // deterministic computation).
      const afterBuild = await (
        await client.api.get(
          `/api/budgets/${budgetId}/receipts/budget-proposal`,
        )
      ).json();
      expect(afterBuild.state).toBe('built');
      expect(afterBuild.update.newCategories).toEqual([]);
      expect(afterBuild.update.amountRevisions).toEqual([]);

      // The flows landed in Setup, and Setup's card is the quiet D6 state.
      await page.goto(`/tracker/budget/${budgetId}/setup/categories`);
      const setupCard = page.locator(
        '[data-testid="setup-build-card"]:visible',
      );
      await expect(setupCard).toBeVisible({ timeout: 20_000 });
      await expect(setupCard).toContainText('Update from your receipts');
      await expect(setupCard).toContainText(
        'Your budget matches your receipts.',
      );
      await expect(page.locator('.setup-build-card__badge')).toHaveCount(0);
      for (const name of ['Household', 'Dairy & eggs', 'Produce']) {
        await expect(page.getByText(name, { exact: true }).first()).toBeVisible(
          { timeout: 15_000 },
        );
      }
      await page.goto(`/tracker/budget/${budgetId}/setup/accounts`);
      await expect(page.getByText('Everyday Checking').first()).toBeVisible({
        timeout: 20_000,
      });

      // --- More scans arrive: the update path (D6/D10) ---------------------
      for (const date of WALMART_UPDATE_DATES) {
        await seedDatedReceipt(client, budgetId, WALMART_FIXTURE, date);
      }
      for (const date of CAFE_UPDATE_DATES) {
        await seedDatedReceipt(client, budgetId, CAFE_FIXTURE, date);
      }

      await page.goto(`/tracker/budget/${budgetId}/setup/categories`);
      await expect(setupCard).toBeVisible({ timeout: 20_000 });
      await expect(setupCard).toContainText(
        'Your receipts suggest 1 new category and 2 amount updates for your budget.',
        { timeout: 20_000 },
      );
      // New receipts since the last review: the change badge is on.
      await expect(setupCard.locator('.setup-build-card__badge')).toContainText(
        'New receipts',
      );
      await page.locator('[data-testid="setup-review"]:visible').click();

      const updateReview = page.locator('ion-modal.show-modal').last();
      await expect(updateReview.getByText('Update from Receipts')).toBeVisible({
        timeout: 15_000,
      });
      // New category first, then the revisions, largest first.
      await expect(updateReview.locator('.build-review__row-name')).toHaveText([
        'Beverages',
        'Household',
        'Dairy & eggs',
      ]);
      const amountValues = updateReview.locator(
        '.build-review__row-amount input:not(.cloned-input)',
      );
      await expect(amountValues.nth(0)).toHaveValue('$26.00');
      await expect(amountValues.nth(1)).toHaveValue('$152.00');
      await expect(amountValues.nth(2)).toHaveValue('$59.00');
      // Revisions disclose what they replace (server truth of the built
      // schedule amounts - this pins the initial apply's exact cents).
      await expect(
        updateReview.getByText('Currently $154.00 each month.'),
      ).toBeVisible();
      await expect(
        updateReview.getByText('Currently $60.00 each month.'),
      ).toBeVisible();
      await expect(
        updateReview.getByText(
          'Early estimate from 4 receipts across 3 weeks.',
        ),
      ).toBeVisible();

      // The new category needs the paying account again: this time the
      // existing account is offered and must be explicitly chosen.
      await updateReview
        .getByRole('button', { name: 'Next', exact: true })
        .click();
      const updateSave = updateReview.getByRole('button', {
        name: 'Save',
        exact: true,
      });
      await expect(updateReview.getByText('Everyday Checking')).toBeVisible({
        timeout: 15_000,
      });
      await expect(updateSave).toBeDisabled();
      await updateReview
        .getByRole('radio', { name: 'Pay from Everyday Checking' })
        .click();
      await clickSaveButton(updateReview);

      // --- Applied: revised amounts, quiet card, badge cleared -------------
      await expect(
        page.getByText('Your budget was updated from your receipts.', {
          exact: false,
        }),
      ).toBeVisible({ timeout: 20_000 });
      await expect(setupCard).toContainText(
        'Your budget matches your receipts.',
        { timeout: 20_000 },
      );
      await expect(page.locator('.setup-build-card__badge')).toHaveCount(0);

      const afterUpdate = await (
        await client.api.get(
          `/api/budgets/${budgetId}/receipts/budget-proposal`,
        )
      ).json();
      expect(afterUpdate.state).toBe('built');
      expect(afterUpdate.update.newCategories).toEqual([]);
      expect(afterUpdate.update.amountRevisions).toEqual([]);

      // The Beverages flow exists alongside the originals in Setup (the
      // Flows segment lives at the /setup/items route).
      await page.goto(`/tracker/budget/${budgetId}/setup/items`);
      for (const name of [
        'Household',
        'Dairy & eggs',
        'Produce',
        'Beverages',
      ]) {
        await expect(page.getByText(name, { exact: true }).first()).toBeVisible(
          { timeout: 20_000 },
        );
      }
    } finally {
      await client?.dispose();
      await context.close();
    }
  });
});
