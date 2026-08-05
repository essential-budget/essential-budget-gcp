import { expect, type Page } from '@playwright/test';
import { test } from '../../fixtures/auth.fixture';
import { RESOLVE_BUDGET_ID } from '../../fixtures/test-users';
import { captureDocShot } from '../../utils/screenshots';
import {
  clickGridRow,
  waitForAppReady,
  waitForGridToLoad,
  waitForModalInteractive,
} from '../../utils/test-helpers';

/**
 * The bank connections these captures photograph come from
 * `seedDocScreenshotPlaid` in scripts/database/e2e/seed-doc-screenshot-data.ts:
 * Northgate Bank (active, two accounts) and Riverbend Credit Union
 * (requires_update, one account). The bank-linked budget is the one named
 * "Rental Property" in the documentation fixture, kept separate from Family
 * Budget so Family Budget's Match Transactions dialog still offers file
 * upload for the file-uploads captures.
 */

async function openSettings(page: Page): Promise<void> {
  await page.goto('/user/settings');
  await waitForAppReady(page);
  await expect(page.getByText('Settings', { exact: true })).toBeVisible();
}

test.describe('Bank linking documentation screenshots', () => {
  test('captures the connected banks list', async ({ authedPage }) => {
    const page = authedPage as Page;
    await openSettings(page);
    const card = page.locator('#connected-banks');
    await expect(card).toBeVisible();
    await expect(card.getByText('Northgate Bank')).toBeVisible();
    await expect(card.getByText('Riverbend Credit Union')).toBeVisible();
    await captureDocShot(page, card, 'bank-linking-connected-banks');
  });

  test('captures a bank that needs reconnecting', async ({ authedPage }) => {
    const page = authedPage as Page;
    await openSettings(page);
    const brokenRow = page.locator(
      '#connected-banks .plaid-item-row.requires_update',
    );
    await expect(brokenRow).toBeVisible();
    await expect(
      brokenRow.getByRole('button', { name: 'Reconnect' }).first(),
    ).toBeVisible();
    // bank-linking.md shows this same card as its lead image, so only
    // troubleshooting.md needs a separate copy of the frame.
    await captureDocShot(page, brokenRow, 'troubleshooting-bank-reauth');
  });

  test('captures the Disconnect Bank dialog', async ({ authedPage }) => {
    const page = authedPage as Page;
    await openSettings(page);
    // Opening the dialog only: confirming would delete the fixture connection
    // for every capture that runs after this one in the same project.
    await page
      .locator('button[aria-label="Disconnect Northgate Bank"]')
      .click();
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    await expect(
      modal.getByRole('button', { name: 'Disconnect' }),
    ).toBeVisible();
    await captureDocShot(page, modal, 'bank-linking-disconnect');
  });

  test('captures the Connect Bank account picker', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto('/tracker/budgets');
    await waitForAppReady(page);
    await page.getByRole('button', { name: 'Create Budget' }).click();
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    // A Premium user opens straight onto AI Generated with Connect Bank
    // selected, so the picker needs no navigation to reach.
    const picker = modal.locator('.plaid-account-selection');
    await expect(picker.getByText('Select up to 5 accounts')).toBeVisible();
    await expect(picker.getByText('Everyday Checking')).toBeVisible();
    await expect(picker.getByText('Reserve Savings')).toBeVisible();
    // Only accounts on a healthy connection are offered, so Riverbend Credit
    // Union's account is absent while that item needs reconnecting.
    await expect(picker.getByText('Member Checking')).toHaveCount(0);
    await picker
      .locator('ion-item')
      .filter({ hasText: 'Everyday Checking' })
      .click();
    await expect(picker.getByText('(1/5)')).toBeVisible();
    await captureDocShot(page, picker, 'bank-linking-create-budget');
  });

  test('captures the bank connection on an account', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto(`/tracker/budget/${RESOLVE_BUDGET_ID}/setup/accounts`);
    await waitForAppReady(page);
    const grid = page.getByTestId('accounts-data-grid');
    await expect(grid).toBeVisible();
    await waitForGridToLoad(grid);
    const row = grid
      .locator('.ag-row')
      .filter({ hasText: 'Everyday Checking' })
      .first();
    await expect(row).toBeVisible();
    await clickGridRow(row);
    await page.getByRole('button', { name: 'Edit Account' }).click();
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    const bankSection = modal.locator('.account-plaid-section');
    await expect(bankSection.getByText('Bank Connection')).toBeVisible();
    await bankSection.scrollIntoViewIfNeeded();
    await captureDocShot(page, bankSection, 'accounts-bank-unlink', {
      preserveScroll: true,
    });

    await bankSection.getByRole('button', { name: 'Unlink' }).click();
    const unlinkModal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(unlinkModal);
    await expect(
      unlinkModal.getByRole('button', { name: 'Unlink Account' }),
    ).toBeVisible();
    await captureDocShot(page, unlinkModal, 'bank-linking-unlink');
  });

  test('captures the public-budget block', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto('/tracker/budgets');
    await waitForAppReady(page);
    const grid = page.getByTestId('budgets-data-grid');
    await expect(grid).toBeVisible();
    await waitForGridToLoad(grid);
    const row = grid
      .locator('.ag-row')
      .filter({ hasText: 'Rental Property' })
      .first();
    await expect(row).toBeVisible();
    await clickGridRow(row);
    await page.getByRole('button', { name: 'Edit Budget' }).click();
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    const warning = modal.locator('.plaid-warning');
    await expect(warning).toBeVisible();
    await warning.scrollIntoViewIfNeeded();
    await captureDocShot(page, warning, 'public-budgets-plaid-locked', {
      preserveScroll: true,
    });
    await captureDocShot(page, warning, 'troubleshooting-plaid-public-lock', {
      preserveScroll: true,
    });
  });
});
