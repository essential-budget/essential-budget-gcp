import { resolve } from 'path';
import { expect, type Page } from '@playwright/test';
import { test } from '../../fixtures/auth.fixture';
import { TEST_BUDGET_ID } from '../../fixtures/test-users';
import { captureDocShot } from '../../utils/screenshots';
import {
  waitForAppReady,
  waitForModalInteractive,
} from '../../utils/test-helpers';

const CHECKING_EXPORT = resolve(
  __dirname,
  '../../fixtures/bank-export-checking.csv',
);
const SAVINGS_EXPORT = resolve(
  __dirname,
  '../../fixtures/bank-export-savings.csv',
);

/**
 * Both captures use Family Budget, which deliberately carries no bank
 * connection: a Plaid-linked budget replaces the file drop area with its
 * linked-account list, so these frames would not exist there.
 */
test.describe('File upload documentation screenshots', () => {
  test('captures uploading files into a new budget', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto('/tracker/budgets');
    await waitForAppReady(page);
    await page.getByRole('button', { name: 'Create Budget' }).click();
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    // A Premium user opens on AI Generated with the bank picker showing; the
    // file drop area is behind the Upload File half of the source switch.
    await modal.locator('ion-segment-button[value="file"]').click();
    await expect(
      modal.getByText('Drop bank transaction files here'),
    ).toBeVisible();

    await modal
      .locator('input[type="file"]')
      .setInputFiles([CHECKING_EXPORT, SAVINGS_EXPORT]);
    await expect(modal.getByText('Bank Account Transactions')).toBeVisible();

    const accountInputs = modal.locator(
      'ion-input[placeholder="Account name (required)"] input',
    );
    await expect(accountInputs).toHaveCount(2);
    await accountInputs.nth(0).fill('Everyday Checking');
    await accountInputs.nth(1).fill('Reserve Savings');

    const uploadArea = modal.locator('ion-list').filter({
      hasText: 'bank-export-checking.csv',
    });
    await captureDocShot(page, uploadArea, 'file-uploads-create-budget');
  });

  test('captures uploading a file into an existing budget', async ({
    authedPage,
  }) => {
    const page = authedPage as Page;
    await page.goto(`/tracker/budget/${TEST_BUDGET_ID}/planner`);
    await waitForAppReady(page);
    await page.getByRole('button', { name: 'Match Transactions' }).click();
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);

    await modal.locator('input[type="file"]').setInputFiles(CHECKING_EXPORT);
    await expect(modal.getByText('Bank Account Transactions')).toBeVisible();
    await expect(modal.getByText('bank-export-checking.csv')).toBeVisible();
    await expect(modal.getByRole('button', { name: 'Analyze' })).toBeVisible();

    await captureDocShot(page, modal, 'file-uploads-match-transactions');
  });
});
