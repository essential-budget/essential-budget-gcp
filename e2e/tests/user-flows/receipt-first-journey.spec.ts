/**
 * Receipt-first workflow: the full unicorn journey (v2 AI Sync engine,
 * slice S7; supersedes the deterministic-engine journey).
 *
 * One continuous story as ONE fresh premium user, end to end against the
 * REAL stack (stubbed parse AND stubbed build model - zero AI spend, but the
 * whole trigger -> job -> validator -> cache -> review -> apply -> backfill
 * pipeline is live):
 *
 *   welcome fork -> "My Budget" container created -> lands on Receipts with
 *   the receipts-first tab order and the first-run callout pointing at the
 *   sync button -> sync with nothing scanned answers plainly -> ONE receipt
 *   syncs through the pre-spend credits confirm (D7) into the async build ->
 *   review opens; closing and re-syncing serves the CACHE (E8: no second
 *   confirm, no credits) -> the full build set -> review with cadences,
 *   placements, deterministic E6 amounts, and the backdate/History preview
 *   -> apply (new manual account) -> structure in Setup, backdated schedules
 *   (E5), planner shows the flows' events, History shows the resolved past
 *   periods (E7) -> re-sync says the budget already matches (rules cover
 *   everything, E8).
 *
 * Seeding: every receipt goes through the real upload -> parse-worker ->
 * SSE pipeline (E2E_STUB_PARSE keyed by image sha256), then gets its date
 * corrected through the review PATCH endpoint - a real user action that also
 * recomputes the fingerprint, so one fixture image can seed many distinct
 * eligible receipts. Dates are RUN-RELATIVE (1st of the current and previous
 * months): the backdate grid anchors periods against today, so absolute
 * dates would age out of the 3-event cap.
 *
 * EXPECTED NUMBERS (deterministic; the engine must reproduce them):
 * - Walmart fixture pays 1450 cents/receipt; Corner Cafe 400.
 * - Walmart: receipts on the 1st of M-2, M-1, M -> monthly cadence (stub
 *   maps ~30-day spacing), E6 'variable' = avg of the 2 fully covered
 *   trailing months = 1450 -> $15.00 (rounded up to the dollar). Backdated 2
 *   events; both past months hold receipts -> "2 past months ... History".
 * - Corner Cafe: one receipt on the 1st of M-2 -> monthly (no spacing
 *   evidence), no fully covered period -> early estimate = observed 400 ->
 *   $4.00, NEVER scaled up. Backdated 2 events, ONE holds receipts.
 * - Apply: 2 flows placed on the canonical tree (Food > Groceries and Food >
 *   Dining Out, E11); History resolves 3 past
 *   periods (Walmart M-2/M-1 + Cafe M-2); the M-1 Cafe gap period backdates
 *   but stays unresolved; current periods stay open.
 */

import { test, expect, setupAuthentication } from '../../fixtures/auth.fixture';
import { signUpFreshUser } from '../../utils/fresh-user';
import { markUserPremiumByFirebaseUid } from '../../utils/test-db';
import { createApiClient, type ApiClient } from '../../utils/api-factory';
import { seedDatedReceipt, setReceiptDate } from '../../utils/receipt-seeding';
// The fixtures and the run-relative month anchor are shared with the docs
// captures, so both suites always describe the same period grid.
import {
  CAFE_FIXTURE,
  monthFirst,
  WALMART_FIXTURE,
} from '../../utils/receipt-first-staging';
import { clickSaveButton, openScanFileChooser } from '../../utils/test-helpers';

test.describe('Receipt-first unicorn journey', () => {
  test('fork to AI-built budget with backdated History, without ever seeing a bank screen', async ({
    browser,
  }) => {
    // The journey is one long story: real parse round trips, two async build
    // jobs, and an apply with History backfill, on engines down to WebKit.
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
      // premium fixture seam can apply before any premium gate (D5: the
      // build/sync flow is Premium).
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

      // Day one: the toolbar carries the sync button, and the first-run
      // callout points at it and explains what it does.
      const syncButton = page.locator('[data-testid="sync-budget"]:visible');
      await expect(syncButton).toBeVisible({ timeout: 15_000 });
      const callout = page.locator('[data-testid="sync-callout"]');
      await expect(callout).toBeVisible({ timeout: 15_000 });
      await expect(callout).toContainText('Tap sync any time');

      // Dismissing it is durable: it never returns, not even after a reload.
      await page.locator('[data-testid="sync-callout-dismiss"]').click();
      await expect(callout).toBeHidden();
      await page.reload();
      await expect(syncButton).toBeVisible({ timeout: 20_000 });
      await expect(callout).toHaveCount(0);

      // Syncing with nothing scanned answers plainly instead of opening a
      // dialog or asking to spend credits.
      await syncButton.click();
      await expect(
        page.getByText('There are no receipts to build from yet', {
          exact: false,
        }),
      ).toBeVisible({ timeout: 15_000 });
      await expect(page.locator('ion-modal.show-modal')).toHaveCount(0);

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

      // --- ONE receipt is already syncable: confirm -> AI job -> review ---
      // The pre-spend confirm (D7): the credits cost is disclosed BEFORE the
      // model runs, with a plain way out.
      await syncButton.click();
      const confirm = page.locator('ion-modal.show-modal').last();
      await expect(confirm.getByText('Sync with AI')).toBeVisible({
        timeout: 15_000,
      });
      await expect(
        confirm.locator('[data-testid="sync-confirm-cost"]'),
      ).toContainText('up to 15 AI credits');
      await confirm.locator('[data-testid="sync-confirm-start"]').click();

      // The async job (stubbed model, real validator/cache) completes over
      // SSE and the review opens on the ready proposal.
      const firstLook = page.locator('ion-modal.show-modal').last();
      await expect(firstLook.getByText('Build from Receipts')).toBeVisible({
        timeout: 30_000,
      });
      await expect(firstLook.locator('.build-review__row-name')).toHaveText([
        'Walmart',
      ]);
      await firstLook.getByRole('button', { name: 'Close' }).click();
      await expect(firstLook).toBeHidden({ timeout: 15_000 });

      // E8: syncing again with the same receipts serves the CACHED build -
      // the review reopens directly, with NO second credits confirm.
      await syncButton.click();
      const cachedLook = page.locator('ion-modal.show-modal').last();
      await expect(cachedLook.getByText('Build from Receipts')).toBeVisible({
        timeout: 20_000,
      });
      await expect(
        cachedLook.locator('[data-testid="sync-confirm-start"]'),
      ).toHaveCount(0);
      await cachedLook.getByRole('button', { name: 'Close' }).click();
      await expect(cachedLook).toBeHidden({ timeout: 15_000 });

      // --- The full build set through the real pipeline -------------------
      client = await createApiClient(user.email, user.password);
      // Backdate the UI-scanned receipt first: its fingerprint moves off the
      // fixture date, so the next identical upload parses clean (no dupe).
      await setReceiptDate(client, budgetId, firstReceiptId, monthFirst(-2));
      await seedDatedReceipt(client, budgetId, WALMART_FIXTURE, monthFirst(-1));
      await seedDatedReceipt(client, budgetId, WALMART_FIXTURE, monthFirst(0));
      await seedDatedReceipt(client, budgetId, CAFE_FIXTURE, monthFirst(-2));

      // New evidence = a new residue hash: the sync asks to spend again.
      await page.reload();
      await expect(syncButton).toBeVisible({ timeout: 20_000 });
      await syncButton.click();
      const confirm2 = page.locator('ion-modal.show-modal').last();
      await expect(confirm2.getByText('Sync with AI')).toBeVisible({
        timeout: 15_000,
      });
      await confirm2.locator('[data-testid="sync-confirm-start"]').click();

      const review = page.locator('ion-modal.show-modal').last();
      await expect(review.getByText('Build from Receipts')).toBeVisible({
        timeout: 30_000,
      });

      // The proposed lines: one per merchant, ranked by spend (flow:1 =
      // Walmart, flow:2 = Corner Cafe), with the E6 amounts, cadence,
      // placement, and the backdate/History preview.
      await expect(review.getByLabel('Include Walmart').first()).toBeVisible();
      await expect(
        review.getByLabel('Include Corner Cafe').first(),
      ).toBeVisible();
      await expect(
        review.locator(
          '[data-testid="build-row-amount-flow:1"] input:not(.cloned-input)',
        ),
      ).toHaveValue('$15.00');
      await expect(
        review.locator(
          '[data-testid="build-row-amount-flow:2"] input:not(.cloned-input)',
        ),
      ).toHaveValue('$4.00');
      await expect(
        review.locator('[data-testid="build-row-cadence-flow:1"]'),
      ).toHaveText('each month');
      // Placement on the CANONICAL tree (E11): the grocery store lands in
      // Food > Groceries and the cafe in Food > Dining Out, both appended
      // parents-before-children onto this empty chart.
      await expect(
        review.getByText('New category: Food > Groceries.').first(),
      ).toBeVisible();
      await expect(
        review.getByText('New category: Food > Dining Out.').first(),
      ).toBeVisible();
      // The amount's basis, honestly labeled - and the early estimate is the
      // OBSERVED spend, never scaled up (the 30x class E6 retired).
      await expect(
        review.getByText(
          'From 3 receipts. The amount is the average of the last 2 full months.',
        ),
      ).toBeVisible();
      await expect(
        review.getByText('Early estimate from 1 receipt', { exact: false }),
      ).toBeVisible();
      // The History preview (E5/E7), computed with the apply's own grid.
      await expect(
        review.locator('[data-testid="build-row-history-flow:1"]'),
      ).toHaveText('2 past months of receipts will be added to History.');
      await expect(
        review.locator('[data-testid="build-row-history-flow:2"]'),
      ).toHaveText('1 past month of receipts will be added to History.');
      // Walmart's products cleared the significance floor while Walmart was
      // unruled, so the stub records them as not-budgeted one-offs (E8:
      // durable skip verdicts, honestly disclosed).
      await expect(review.getByText('Not Budgeted')).toBeVisible();
      await expect(review.getByText('Bananas')).toBeVisible();
      // The collapsed explainer is honest about the AI and the credits.
      await expect(
        review.getByText('How does syncing from receipts work?'),
      ).toBeVisible();

      // --- The explicit paying-account step --------------------------------
      await review.getByRole('button', { name: 'Next', exact: true }).click();
      await expect(
        review.getByText('Choose the account these amounts are paid from.'),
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

      // --- Applied: structure + backdated History (E5/E7) ------------------
      await expect(
        page.getByText('Your budget was built from your receipts', {
          exact: false,
        }),
      ).toBeVisible({ timeout: 30_000 });
      await expect(
        page.getByText('3 past periods added to History', { exact: false }),
      ).toBeVisible();

      // Server truth (E5): both schedules were backdated two periods - they
      // start on the 1st of M-2, not this month.
      const flowsPayload = await (
        await client.api.get(`/api/budgets/${budgetId}/flows`)
      ).json();
      const flowByName = new Map(
        (
          flowsPayload.flows as Array<{
            nm: string;
            sch: Array<{ beg: string }>;
          }>
        ).map((flow) => [flow.nm, flow]),
      );
      expect(flowByName.get('Walmart')?.sch[0]?.beg?.slice(0, 10)).toBe(
        monthFirst(-2),
      );
      expect(flowByName.get('Corner Cafe')?.sch[0]?.beg?.slice(0, 10)).toBe(
        monthFirst(-2),
      );

      // The structure landed in Setup: the appended canonical categories and
      // both flows.
      await page.goto(`/tracker/budget/${budgetId}/setup/categories`);
      for (const name of ['Food', 'Groceries', 'Dining Out']) {
        await expect(page.getByText(name, { exact: true }).first()).toBeVisible(
          { timeout: 20_000 },
        );
      }
      await page.goto(`/tracker/budget/${budgetId}/setup/items`);
      for (const name of ['Walmart', 'Corner Cafe']) {
        await expect(page.getByText(name, { exact: true }).first()).toBeVisible(
          { timeout: 20_000 },
        );
      }
      await page.goto(`/tracker/budget/${budgetId}/setup/accounts`);
      await expect(page.getByText('Everyday Checking').first()).toBeVisible({
        timeout: 20_000,
      });

      // The PLANNER shows the built flows' events (generated from the
      // backdated schedules).
      await page.goto(`/tracker/budget/${budgetId}/planner`);
      await expect(
        page.locator('ion-content[role="main"]').first(),
      ).toBeVisible({ timeout: 15_000 });
      for (const name of ['Walmart', 'Corner Cafe']) {
        await expect(page.getByText(name, { exact: true }).first()).toBeVisible(
          { timeout: 20_000 },
        );
      }

      // HISTORY shows the resolved past periods (E7): Walmart M-2 and M-1,
      // Corner Cafe M-2. The Cafe M-1 gap period backdated but stayed
      // UNRESOLVED, so it must NOT be here.
      await page.goto(`/tracker/budget/${budgetId}/history`);
      const historyGrid = page.locator('.ag-root-wrapper').first();
      await expect(historyGrid).toBeVisible({ timeout: 20_000 });
      await expect(
        historyGrid.locator('.ag-row', { hasText: 'Walmart' }),
      ).toHaveCount(2, { timeout: 20_000 });
      await expect(
        historyGrid.locator('.ag-row', { hasText: 'Corner Cafe' }),
      ).toHaveCount(1);

      // --- E8 end state: everything is covered by durable rules ------------
      // Re-syncing is free and answers plainly: no confirm, no dialog.
      await page.goto(`/tracker/budget/${budgetId}/receipts`);
      await expect(syncButton).toBeVisible({ timeout: 20_000 });
      await syncButton.click();
      await expect(
        page.getByText('Your budget already matches your receipts', {
          exact: false,
        }),
      ).toBeVisible({ timeout: 20_000 });
      await expect(page.locator('ion-modal.show-modal')).toHaveCount(0);

      // Server truth: zero residue, empty update diff - the sync status is
      // 'ready' with the caught-up proposal and would cost nothing.
      const status = await (
        await client.api.get(`/api/budgets/${budgetId}/receipts/sync`)
      ).json();
      expect(status.state).toBe('ready');
      expect(status.proposal.flows).toEqual([]);
      expect(status.proposal.update.amountRevisions).toEqual([]);
      expect(status.proposal.update.obsoleteFlows).toEqual([]);
      expect(status.evidence.residueMerchants).toBe(0);
      expect(status.evidence.residueProducts).toBe(0);
    } finally {
      await client?.dispose();
      await context.close();
    }
  });
});
