/**
 * Notifications E2E tests (overhaul plan Phase C item 7).
 *
 * Uses the dedicated seeded Notify Budget so invite traffic never collides
 * with the sharing spec (which owns the Sharing Budget). Notifications are
 * generated through the real share API as the owner; the invitee's badge,
 * panel, invite response, and mark-as-read flows are asserted in the UI.
 */

import { test, expect } from '../../fixtures/auth.fixture';
import { NOTIFY_BUDGET_ID, STRANGER_USER } from '../../fixtures/test-users';
import { createApiClient, ApiClient } from '../../utils/api-factory';
import { waitForModalInteractive } from '../../utils/test-helpers';
import type { Locator, Page } from '@playwright/test';

test.describe.configure({ mode: 'serial' });

async function inviteStranger(client: ApiClient): Promise<void> {
  // Budget must be in shared mode before invites are accepted
  await client.api.post(`/api/budgets/${NOTIFY_BUDGET_ID}/make-shared`);
  const res = await client.api.post(`/api/budgets/${NOTIFY_BUDGET_ID}/share`, {
    data: { email: STRANGER_USER.EMAIL, permission: 'view' },
  });
  expect(res.ok(), await res.text()).toBe(true);
}

async function openNotificationPanel(page: Page): Promise<Locator> {
  await page.goto('/');
  await expect(page.locator('ion-app')).toBeVisible({ timeout: 30000 });
  await page
    .getByRole('button', { name: 'Notifications' })
    .filter({ visible: true })
    .first()
    .click();
  const panel = page.locator('ion-modal.show-modal').last();
  await waitForModalInteractive(panel);
  return panel;
}

test.describe('Notifications', () => {
  test('an invite shows the badge, appears in the panel, and can be accepted', async ({
    strangerPage,
  }) => {
    const client = await createApiClient();
    await inviteStranger(client);
    await client.dispose();

    // The bell badge shows an unread count
    await strangerPage.goto('/');
    await expect(strangerPage.locator('ion-app')).toBeVisible({
      timeout: 30000,
    });
    const bell = strangerPage
      .getByRole('button', { name: 'Notifications' })
      .filter({ visible: true })
      .first();
    // The badge renders the unread count as text inside the bell button
    await expect(bell).toContainText(/\d/, { timeout: 15000 });

    // The panel lists the invite; accept it
    const panel = await openNotificationPanel(strangerPage);
    const invite = panel
      .locator('.notification-item, ion-item')
      .filter({ hasText: 'Notify Budget' })
      .filter({
        has: strangerPage.getByRole('button', { name: 'Accept', exact: true }),
      })
      .first();
    await expect(invite).toBeVisible({ timeout: 10000 });

    const respond = strangerPage.waitForResponse(
      (r) =>
        /\/api\/invites\/[^/]+\/respond/.test(r.url()) &&
        r.request().method() === 'POST' &&
        r.ok(),
      { timeout: 15000 },
    );
    await invite.getByRole('button', { name: 'Accept', exact: true }).click();
    await respond;

    // The invite shows its actioned state
    await expect(panel.getByText(/^Accepted$/).first()).toBeVisible({
      timeout: 10000,
    });
    await strangerPage.getByRole('button', { name: 'Close' }).click();
  });

  test('permission changes notify the affected user; mark-all-read clears the unread state', async ({
    strangerPage,
  }) => {
    // Owner changes the invitee's permission: generates an access_changed
    // notification for the invitee
    const client = await createApiClient();
    const shares = await client.api.get(
      `/api/budgets/${NOTIFY_BUDGET_ID}/shares`,
    );
    const sharesBody = await shares.json().catch(() => null);
    const strangerShare = (
      (sharesBody?.shares ?? sharesBody ?? []) as Array<{
        id?: string;
        shared_with_email?: string;
        shared_with_user_id?: string;
      }>
    ).find((s) => s.shared_with_email === STRANGER_USER.EMAIL);
    expect(
      strangerShare,
      JSON.stringify(sharesBody).slice(0, 300),
    ).toBeTruthy();
    const patchRes = await client.api.patch(
      `/api/budgets/${NOTIFY_BUDGET_ID}/share/${strangerShare!.shared_with_user_id}`,
      { data: { permission: 'edit' } },
    );
    expect(patchRes.ok(), await patchRes.text()).toBe(true);
    await client.dispose();

    // The invitee sees the access-changed notification in the unread
    // section and clears it with mark-all-read
    const panel = await openNotificationPanel(strangerPage);
    await expect(panel.getByText(/Unread \(\d+\)/).first()).toBeVisible({
      timeout: 15000,
    });

    const markRead = strangerPage.waitForResponse(
      (r) =>
        /\/api\/notifications\/read/.test(r.url()) &&
        r.request().method() === 'PATCH' &&
        r.ok(),
      { timeout: 15000 },
    );
    await panel.locator('.mark-all-read-button').first().click();
    await markRead;
    await expect(panel.getByText(/Unread \(\d+\)/)).not.toBeVisible({
      timeout: 10000,
    });
    await strangerPage.getByRole('button', { name: 'Close' }).click();
  });
});
