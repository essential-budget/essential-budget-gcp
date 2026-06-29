/**
 * Receipt sharing settings against a real DB (receipt Plan 2, Phase A;
 * decisions 7 + 8 + 10). Proves the consent record through the actual table:
 * default OFF / not-decided, the first-scan decision (Share and Not now),
 * enabled_at as the re-stampable back-catalog snapshot point, and per-user
 * isolation (a user only ever sees their own row).
 */

import { describe, test, expect, beforeEach, afterEach } from 'bun:test';
import { sql } from '../src/db/config';
import { randomUUID } from 'crypto';
import { createReceiptShareSettingsRepository } from '../src/repositories/receipt-share-settings.repository';
import { RECEIPT_SHARE_CONSENT_VERSION } from '@my-eb-app/shared/schemas';

const RUN_ID = randomUUID().slice(0, 8);
let userId: string;
let otherUserId: string;

async function makeUser(): Promise<string> {
  const id = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${id}, ${`firebase_${id}`}, ${`share-${RUN_ID}-${id.slice(0, 8)}@example.com`})
  `;
  return id;
}

beforeEach(async () => {
  userId = await makeUser();
  otherUserId = await makeUser();
});

afterEach(async () => {
  await sql`DELETE FROM receipt_share_settings WHERE user_id = ANY(${[userId, otherUserId]}::uuid[])`;
  await sql`DELETE FROM users WHERE id = ANY(${[userId, otherUserId]}::uuid[])`;
});

function repo() {
  return createReceiptShareSettingsRepository();
}

describe('Receipt share settings', () => {
  test('a user with no row gets the not-shared / not-decided / no-area defaults', async () => {
    const s = await repo().get(userId);
    expect(s.enabled).toBe(false);
    expect(s.decided).toBe(false);
    expect(s.enabledAt).toBeNull();
    expect(s.consentVersion).toBe(RECEIPT_SHARE_CONSENT_VERSION);
    expect(s.area).toEqual({
      country: null,
      state: null,
      city: null,
      postal: null,
    });
  });

  test('setting the area persists only the normalized ZIP without making a share decision', async () => {
    const s = await repo().update(userId, {
      area: { country: 'US', state: 'CA', city: null, postal: '95814' },
    });
    // The ZIP is the canonical area: city/state are resolved from the static
    // ZIP lookup table when Community Prices needs them, so they are not stored
    // (dropped even if the client sends them).
    expect(s.area).toEqual({
      country: 'US',
      state: null,
      city: null,
      postal: '95814',
    });
    // Area-only update is not a sharing choice: enabled/decided untouched.
    expect(s.enabled).toBe(false);
    expect(s.decided).toBe(false);
  });

  test('toggling sharing preserves a previously-set area', async () => {
    await repo().update(userId, {
      area: { country: 'US', state: null, city: null, postal: '95814' },
    });
    const s = await repo().update(userId, { enabled: true });
    expect(s.enabled).toBe(true);
    expect(s.decided).toBe(true);
    expect(s.area.postal).toBe('95814'); // area survives the toggle
  });

  test('Share (enabled:true) records the decision, flips on, and stamps enabledAt', async () => {
    const s = await repo().update(userId, { enabled: true });
    expect(s.enabled).toBe(true);
    expect(s.decided).toBe(true);
    expect(s.enabledAt).not.toBeNull();
    expect(s.consentVersion).toBe(RECEIPT_SHARE_CONSENT_VERSION);
  });

  test('Not now (enabled:false) records the decision WITHOUT sharing or an enabledAt', async () => {
    const s = await repo().update(userId, { enabled: false });
    expect(s.enabled).toBe(false);
    // "Not now" is still an explicit choice, so it is recorded (no re-prompt).
    expect(s.decided).toBe(true);
    expect(s.enabledAt).toBeNull();
  });

  test('disabling preserves the decision and the prior enabledAt (history kept)', async () => {
    const enabled = await repo().update(userId, { enabled: true });
    const disabled = await repo().update(userId, { enabled: false });
    expect(disabled.enabled).toBe(false);
    expect(disabled.decided).toBe(true);
    // enabled_at is kept (not cleared) so 2.5 still knows they were enabled.
    expect(disabled.enabledAt).toBe(enabled.enabledAt);
  });

  test('re-enabling re-stamps enabledAt (a fresh back-catalog snapshot point)', async () => {
    const first = await repo().update(userId, { enabled: true });
    await repo().update(userId, { enabled: false });
    const reEnabled = await repo().update(userId, { enabled: true });
    expect(reEnabled.enabled).toBe(true);
    expect(reEnabled.enabledAt).not.toBeNull();
    expect(new Date(reEnabled.enabledAt!).getTime()).toBeGreaterThanOrEqual(
      new Date(first.enabledAt!).getTime(),
    );
  });

  test("settings are per-user: one user never sees another user's row", async () => {
    await repo().update(userId, { enabled: true });
    const other = await repo().get(otherUserId);
    expect(other.enabled).toBe(false);
    expect(other.decided).toBe(false);
  });
});
