/**
 * Resolve prompt -> Add Transaction (R003, D-115).
 *
 * The reported bug: on a flow due over a date range with no transactions,
 * Resolve Event asks "No Transactions Recorded", and its Add Transaction
 * button opened only the plain Edit Flow Event dialog, with no transaction
 * form, so the user had to find the + button themselves.
 *
 * This walks the real flow on an isolated budget and counts the mutation
 * requests at every step:
 * - Add Transaction opens the editor with the transaction form already
 *   expanded and prefilled with the event's amount, and sends nothing;
 * - closing it untouched sends nothing (and asks nothing);
 * - reopening and saving the dialog sends exactly one successful change
 *   request and never resolves the event;
 * - after a reload the event carries exactly one transaction and is still on
 *   the planner, unresolved.
 */

import { test, expect } from '../../fixtures/auth.fixture';
import type { Locator, Page } from '@playwright/test';
import {
  createApiClient,
  createBudgetWithData,
  deleteBudget,
} from '../../utils/api-factory';
import {
  clickSaveButton,
  clickToolbarAction,
  selectPlannerEventRow,
  waitForGridToLoad,
  waitForModalInteractive,
} from '../../utils/test-helpers';

/** ISO date `offset` days from today, so the event sits in the forecast. */
function dayFromToday(offset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toISOString().slice(0, 10);
}

async function openPlanner(page: Page, budgetId: string): Promise<void> {
  await page.goto(`/tracker/budget/${budgetId}/planner/grid`);
  const grid = page.locator('.ag-root-wrapper').first();
  await expect(grid).toBeVisible({ timeout: 15000 });
  await waitForGridToLoad(grid);
}

/** Resolve Event -> "No Transactions Recorded" -> Add Transaction. */
async function addTransactionFromPrompt(
  page: Page,
  eventName: string,
): Promise<Locator> {
  await selectPlannerEventRow(page, eventName);
  await clickToolbarAction(page, 'Resolve Event');
  const prompt = page
    .locator('ion-modal.show-modal')
    .filter({ hasText: 'No Transactions Recorded' })
    .last();
  await waitForModalInteractive(prompt);
  await prompt.getByRole('button', { name: 'Add Transaction' }).click();

  const editor = page
    .locator('ion-modal.show-modal')
    .filter({ hasText: 'Edit Flow Event' })
    .last();
  await waitForModalInteractive(editor);
  return editor;
}

/** The inline transaction form: the innermost box holding its Save button. */
function transactionForm(editor: Locator): Locator {
  return editor
    .locator('div')
    .filter({
      // `has` is matched inside each div, so it is page-rooted, not editor-rooted.
      has: editor.page().getByRole('button', { name: 'Save transaction' }),
      hasText: 'Description (optional)',
    })
    .last();
}

test.describe('Resolve prompt Add Transaction (smoke)', () => {
  test('opens a prefilled transaction form, sends nothing until Save, then saves exactly one transaction', async ({
    authedPage,
  }) => {
    const prefix = `AddTx-${Date.now()}`;
    const eventName = `${prefix} Groceries`;
    const client = await createApiClient();
    // A flow due over a date range with no transactions: Resolve asks first.
    const { budget } = await createBudgetWithData(client, prefix, [
      {
        nm: eventName,
        category: 'expense',
        rng: true,
        sch: [{ amt: 12345, rep: false, on: dayFromToday(3) }],
      },
    ]);

    // Every mutation of an event change (create/update/delete, bulk) and
    // every resolve, with its status.
    const changeMutations: number[] = [];
    const resolveCalls: number[] = [];
    authedPage.on('response', (response) => {
      const method = response.request().method();
      const path = new URL(response.url()).pathname;
      if (method !== 'GET' && /\/changes(\/|$)/.test(path)) {
        changeMutations.push(response.status());
      }
      if (/\/resolve-event$/.test(path)) {
        resolveCalls.push(response.status());
      }
    });

    try {
      await openPlanner(authedPage, budget.id);

      // 1. Add Transaction opens the form expanded and prefilled.
      let editor = await addTransactionFromPrompt(authedPage, eventName);
      let form = transactionForm(editor);
      await expect(form).toBeVisible();
      await expect(form.locator('ion-input input').first()).toHaveValue(
        '$123.45',
      );
      await expect(
        editor.getByRole('button', { name: 'Add transaction' }),
      ).toBeDisabled();
      // Give any stray request time to show up before asserting none did.
      await authedPage.waitForTimeout(1000);
      expect(changeMutations).toEqual([]);
      expect(resolveCalls).toEqual([]);

      // 2. Closing the untouched draft sends nothing and asks nothing.
      await editor.getByRole('button', { name: 'Close' }).click();
      await expect(editor).not.toBeVisible({ timeout: 10000 });
      await expect(
        authedPage.getByRole('button', { name: 'Discard' }),
      ).toHaveCount(0);
      await authedPage.waitForTimeout(1000);
      expect(changeMutations).toEqual([]);
      expect(resolveCalls).toEqual([]);

      // 3. Reopen through the prompt and save the dialog: one change request.
      editor = await addTransactionFromPrompt(authedPage, eventName);
      form = transactionForm(editor);
      await expect(form.locator('ion-input input').first()).toHaveValue(
        '$123.45',
      );
      const saved = authedPage.waitForResponse(
        (response) =>
          response.request().method() !== 'GET' &&
          /\/changes(\/|$)/.test(new URL(response.url()).pathname),
        { timeout: 15000 },
      );
      await clickSaveButton(editor);
      const response = await saved;
      expect(response.status()).toBeGreaterThanOrEqual(200);
      expect(response.status()).toBeLessThan(300);
      await expect(editor).not.toBeVisible({ timeout: 10000 });
      await authedPage.waitForTimeout(1500);
      expect(changeMutations).toHaveLength(1);
      expect(resolveCalls).toEqual([]);

      // 4. After a reload: one transaction, and the event is still unresolved
      //    (still on the planner, status Scheduled).
      await openPlanner(authedPage, budget.id);
      await selectPlannerEventRow(authedPage, eventName);
      await clickToolbarAction(authedPage, 'Edit Event');
      editor = authedPage
        .locator('ion-modal.show-modal')
        .filter({ hasText: 'Edit Flow Event' })
        .last();
      await waitForModalInteractive(editor);
      await expect(
        editor.getByRole('button', { name: 'Edit transaction' }),
      ).toHaveCount(1);
      await expect(editor).toContainText('$123.45 of $123.45');
      await expect(
        editor.getByRole('button', { name: 'Save transaction' }),
      ).toHaveCount(0);
      // Status is the dialog's last select; 'S' is Scheduled.
      await expect(editor.locator('ion-select').last()).toHaveJSProperty(
        'value',
        'S',
      );
      expect(resolveCalls).toEqual([]);
    } finally {
      await deleteBudget(client, budget.id);
      await client.dispose();
    }
  });
});
