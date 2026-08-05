/**
 * Admin ban flow (overhaul plan Phase D item 5, pins #468).
 *
 * Disabling a user via the sys-check-key admin endpoint must take effect
 * in real time: the user's open SSE streams are force-closed and the
 * client signs out (landing on the login screen within seconds), their
 * API calls are rejected with 403 ACCOUNT_DISABLED, and re-enabling
 * restores access.
 *
 * Uses a DEDICATED user so banning never poisons parallel specs that run
 * as the primary or stranger users.
 */

import { test, expect } from '../../fixtures/auth.fixture';
import { E2E_SYS_CHECK_API_KEY } from '../../fixtures/test-env';
import { BAN_TARGET_USER as BAN_USER } from '../../fixtures/test-users';
import { createApiClient, createBudget } from '../../utils/api-factory';
import { request as playwrightRequest } from '@playwright/test';
import { E2E_BACKEND_URL } from '../../fixtures/test-env';

const BACKEND_URL = E2E_BACKEND_URL;
const EMULATOR = 'localhost:9099';

/** Sign in via the emulator and return an ID token, or null if rejected. */
async function signIn(): Promise<string | null> {
  const res = await fetch(
    `http://${EMULATOR}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: BAN_USER.EMAIL,
        password: BAN_USER.PASSWORD,
        returnSecureToken: true,
      }),
    },
  );
  if (!res.ok) return null;
  const data = await res.json();
  return data.idToken as string;
}

async function adminCall(
  path: 'disable' | 'enable',
  body: Record<string, string>,
): Promise<{ status: number; body: string }> {
  const api = await playwrightRequest.newContext({ baseURL: BACKEND_URL });
  const res = await api.post(`/api/admin/users/${path}`, {
    headers: {
      'X-Sys-Check-Key': E2E_SYS_CHECK_API_KEY,
      'Content-Type': 'application/json',
    },
    data: body,
  });
  const result = { status: res.status(), body: await res.text() };
  await api.dispose();
  return result;
}

test.describe('Admin ban flow (#468)', () => {
  test('disable force-closes the session, rejects API calls, and enable restores access', async ({
    authenticateAs,
  }) => {
    // Self-heal: a previous failed run may have left the user banned
    // (enable is a NO_OP 404 when not disabled - both outcomes are fine)
    await adminCall('enable', { email: BAN_USER.EMAIL });

    // The ban target is a seeded user (emulator account + attested pg row);
    // give them a budget so the app boots with it in their list. The SSE
    // stream connects in budget context, and the real-time force-close is
    // the behavior under test.
    const banClient = await createApiClient(BAN_USER.EMAIL, BAN_USER.PASSWORD);
    const budget = await createBudget(banClient, `Ban Budget ${Date.now()}`);
    await banClient.dispose();

    const { page } = await authenticateAs(
      BAN_USER.EMAIL,
      BAN_USER.PASSWORD,
      BAN_USER.DISPLAY_NAME,
    );
    // Register the SSE wait BEFORE navigating into the budget
    const sseOpen = page.waitForResponse(
      (r) => r.url().includes('/api/sse/stream') && r.ok(),
      { timeout: 30000 },
    );
    await page.goto(`/tracker/budget/${budget.id}/setup/accounts`);
    await expect(page.locator('ion-app')).toBeVisible({ timeout: 30000 });
    await sseOpen;

    // Keep a pre-ban token for the 403 assertion below
    const tokenBeforeBan = await signIn();
    expect(tokenBeforeBan).toBeTruthy();

    // --- DISABLE ---
    const disable = await adminCall('disable', {
      email: BAN_USER.EMAIL,
      reason: 'e2e ban-flow test',
    });
    expect(disable.status, disable.body).toBe(200);

    // The client lands on the login screen within seconds (SSE force-close
    // + client-side sign-out)
    await expect(page).toHaveURL(/.*\/login/, { timeout: 15000 });

    // API calls with the pre-ban token are rejected. In production a
    // not-yet-expired token passes signature verification and hits the DB
    // check (403 ACCOUNT_DISABLED - pinned by the account-disabled
    // middleware unit tests); the auth EMULATOR additionally consults its
    // user store during token verification and rejects disabled accounts
    // there first (401). Either way: hard rejection.
    const api = await playwrightRequest.newContext({
      baseURL: BACKEND_URL,
      extraHTTPHeaders: { Authorization: `Bearer ${tokenBeforeBan}` },
    });
    const rejected = await api.get('/api/budgets');
    expect([401, 403]).toContain(rejected.status());
    if (rejected.status() === 403) {
      expect(await rejected.text()).toContain('ACCOUNT_DISABLED');
    }
    await api.dispose();

    // Firebase sign-in is also blocked while disabled
    expect(await signIn()).toBeNull();

    // --- ENABLE ---
    const enable = await adminCall('enable', { email: BAN_USER.EMAIL });
    expect(enable.status, enable.body).toBe(200);

    // Sign-in works again and API access is restored
    const tokenAfterEnable = await signIn();
    expect(tokenAfterEnable).toBeTruthy();

    const apiRestored = await playwrightRequest.newContext({
      baseURL: BACKEND_URL,
      extraHTTPHeaders: { Authorization: `Bearer ${tokenAfterEnable}` },
    });
    const restored = await apiRestored.get('/api/budgets');
    expect(restored.status(), await restored.text()).toBe(200);
    await apiRestored.dispose();
  });
});
