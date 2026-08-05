import { describe, expect, it } from 'vitest';

import {
  buildOsNotification,
  resolveClickUrl,
  shouldShowOsNotification,
} from './push-handlers';

describe('shouldShowOsNotification (same-device dedup)', () => {
  it('skips the OS notification when a visible app window exists', async () => {
    const show = await shouldShowOsNotification(async () => [
      { visibilityState: 'visible' },
    ]);
    expect(show).toBe(false);
  });

  it('shows when all windows are hidden', async () => {
    const show = await shouldShowOsNotification(async () => [
      { visibilityState: 'hidden' },
      { visibilityState: 'hidden' },
    ]);
    expect(show).toBe(true);
  });

  it('shows when there are no clients at all (app closed)', async () => {
    const show = await shouldShowOsNotification(async () => []);
    expect(show).toBe(true);
  });

  it('skips when at least one of several windows is visible', async () => {
    const show = await shouldShowOsNotification(async () => [
      { visibilityState: 'hidden' },
      { visibilityState: 'visible' },
    ]);
    expect(show).toBe(false);
  });

  it('shows on errors: never skip on uncertainty (silent-push quota)', async () => {
    const show = await shouldShowOsNotification(async () => {
      throw new Error('clients.matchAll failed');
    });
    expect(show).toBe(true);
  });

  it('shows when visibilityState is missing (treated as not visible)', async () => {
    const show = await shouldShowOsNotification(async () => [{}]);
    expect(show).toBe(true);
  });
});

describe('buildOsNotification', () => {
  it('maps the full FCM data payload', () => {
    const spec = buildOsNotification({
      notificationId: 'n-1',
      type: 'budget_invite',
      title: 'Budget invitation',
      body: 'Sam invited you to "Home".',
      tag: 'budget-invite',
      url: '/user/notifications',
    });
    expect(spec.title).toBe('Budget invitation');
    expect(spec.options.body).toBe('Sam invited you to "Home".');
    expect(spec.options.tag).toBe('budget-invite');
    expect(spec.options.data).toEqual({
      url: '/user/notifications',
      notificationId: 'n-1',
    });
  });

  it('falls back to the type as collapse tag, then a generic tag', () => {
    expect(buildOsNotification({ type: 'bill_due_digest' }).options.tag).toBe(
      'bill_due_digest',
    );
    expect(buildOsNotification({}).options.tag).toBe('eb-notification');
  });

  it('defaults the tap URL to the notifications page', () => {
    expect(buildOsNotification({}).options.data.url).toBe(
      '/user/notifications',
    );
  });
});

describe('resolveClickUrl', () => {
  it('uses the url from the notification data', () => {
    expect(resolveClickUrl({ url: '/budget/abc' })).toBe('/budget/abc');
  });

  it('falls back to /notifications for missing or malformed data', () => {
    expect(resolveClickUrl(undefined)).toBe('/user/notifications');
    expect(resolveClickUrl(null)).toBe('/user/notifications');
    expect(resolveClickUrl({})).toBe('/user/notifications');
    expect(resolveClickUrl({ url: '' })).toBe('/user/notifications');
    expect(resolveClickUrl('nonsense')).toBe('/user/notifications');
  });
});
