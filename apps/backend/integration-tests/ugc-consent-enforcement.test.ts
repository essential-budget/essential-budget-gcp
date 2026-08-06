/**
 * UGC consent enforcement (D-040)
 *
 * The account-wide UGC consent must cover CONSUMING community content, not
 * just browsing the lists. These tests pin the deep endpoints:
 *
 *  - fetching someone else's public theme / icon set by id -> 403 without
 *    consent, while a user's OWN content stays reachable (budget theming
 *    loads own themes by id pre-consent);
 *  - theme downloads, likes, and bookmarks (and icon-set siblings) -> 403;
 *  - the onboarding lists degrade to EMPTY for consent-less users instead of
 *    serving community content or breaking the wizard;
 *  - granting consent unlocks the same endpoints.
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { createTestUser, cleanupTestUsers } from './utils/test-auth';
import {
  acceptUGCConsentForTestUser,
  apiRequest,
  setUsernameForTestUser,
  db,
} from './utils/test-helpers';
import type { TestUser } from './utils/test-auth';

/** Minimal valid ThemeDataSchema payload (both variants identical). */
const themeVariant = {
  colors: {
    primary: '#007bff',
    primaryContrast: '#ffffff',
    primaryShade: '#0056b3',
    primaryTint: '#4dabf7',
    secondary: '#6c757d',
    secondaryContrast: '#ffffff',
    tertiary: '#17a2b8',
    tertiaryContrast: '#ffffff',
    success: '#28a745',
    successContrast: '#ffffff',
    warning: '#ffc107',
    warningContrast: '#000000',
    danger: '#dc3545',
    dangerContrast: '#ffffff',
    info: '#17a2b8',
    infoContrast: '#ffffff',
    background: '#ffffff',
    backgroundAlt: '#f8f9fa',
    surface: '#ffffff',
    surfaceAlt: '#f1f3f5',
    text: '#212529',
    textSecondary: '#6c757d',
    textMuted: '#adb5bd',
    textInverse: '#ffffff',
    border: '#dee2e6',
    borderLight: '#e9ecef',
    borderFocus: '#80bdff',
  },
  typography: { heading: 'system-ui', body: 'system-ui' },
  grid: { rowAlt: '#f8f9fa', colAlt: '#f1f3f5' },
};

const themeBody = (name: string) => ({
  nm: name,
  desc: 'Consent enforcement test theme',
  data: { light: themeVariant, dark: themeVariant },
});

describe('UGC consent enforcement (D-040)', () => {
  let publisher: TestUser;
  let noConsentUser: TestUser;
  let publicThemeId: string;
  let publicIconSetId: string;
  let ownThemeId: string;

  beforeAll(async () => {
    await db.cleanupTestUsers();

    publisher = await createTestUser({ displayName: 'Consent Publisher' });
    noConsentUser = await createTestUser({ displayName: 'No Consent Yet' });

    await setUsernameForTestUser(publisher);
    await setUsernameForTestUser(noConsentUser);
    // Publisher consents and gets premium (publishing is premium-gated).
    await acceptUGCConsentForTestUser(publisher);
    await db.grantPremiumByFirebaseUid(publisher.uid);
    // noConsentUser deliberately NEVER accepts in setup.

    // A public theme owned by the publisher.
    const themeRes = await apiRequest<{ theme: { id: string } }>({
      method: 'POST',
      path: '/api/themes',
      user: publisher,
      body: themeBody('Consent Gate Theme'),
      testName: 'consent-create-public-theme',
    });
    publicThemeId = themeRes.data.theme.id;
    await apiRequest({
      method: 'PATCH',
      path: `/api/themes/${publicThemeId}`,
      user: publisher,
      body: { pub: true },
      testName: 'consent-publish-theme',
    });

    // A public icon set owned by the publisher (made public directly; the
    // publish endpoint requires generated icons the test does not need).
    const setRes = await apiRequest<{ iconSet: { id: string } }>({
      method: 'POST',
      path: '/api/icon-sets',
      user: publisher,
      body: { nm: 'Consent Gate Icon Set', desc: 'test' },
      testName: 'consent-create-icon-set',
    });
    publicIconSetId = setRes.data.iconSet.id;
    await db.makeIconSetPublic(publicIconSetId);

    // The consent-less user's OWN private theme.
    const ownRes = await apiRequest<{ theme: { id: string } }>({
      method: 'POST',
      path: '/api/themes',
      user: noConsentUser,
      body: themeBody('Own Theme No Consent'),
      testName: 'consent-create-own-theme',
    });
    ownThemeId = ownRes.data.theme.id;
  });

  afterAll(async () => {
    await cleanupTestUsers([publisher, noConsentUser]);
    await db.close();
  });

  describe('without consent', () => {
    it("blocks fetching someone else's public theme by id", async () => {
      const response = await apiRequest<{ code?: string }>({
        method: 'GET',
        path: `/api/themes/${publicThemeId}`,
        user: noConsentUser,
        testName: 'consent-fetch-public-theme',
      });
      expect(response.status).toBe(403);
      expect(response.data.code).toBe('UGC_CONSENT_REQUIRED');
    });

    it('still serves the user their OWN theme by id', async () => {
      const response = await apiRequest<{ theme: { id: string } }>({
        method: 'GET',
        path: `/api/themes/${ownThemeId}`,
        user: noConsentUser,
        testName: 'consent-fetch-own-theme',
      });
      expect(response.status).toBe(200);
      expect(response.data.theme.id).toBe(ownThemeId);
    });

    it('blocks theme downloads', async () => {
      const response = await apiRequest<{ code?: string }>({
        method: 'POST',
        path: `/api/themes/${publicThemeId}/download`,
        user: noConsentUser,
        testName: 'consent-download-theme',
      });
      expect(response.status).toBe(403);
      expect(response.data.code).toBe('UGC_CONSENT_REQUIRED');
    });

    it('blocks theme likes and bookmarks', async () => {
      for (const [method, path] of [
        ['POST', `/api/themes/${publicThemeId}/like`],
        ['POST', `/api/themes/${publicThemeId}/bookmark`],
        ['GET', `/api/themes/${publicThemeId}/liked`],
        ['GET', `/api/themes/${publicThemeId}/bookmarked`],
      ] as const) {
        const response = await apiRequest<{ code?: string }>({
          method,
          path,
          user: noConsentUser,
          testName: `consent-${method}-${path.split('/').pop()}`,
        });
        expect(response.status).toBe(403);
        expect(response.data.code).toBe('UGC_CONSENT_REQUIRED');
      }
    });

    it("blocks fetching someone else's public icon set by id", async () => {
      const response = await apiRequest<{ code?: string }>({
        method: 'GET',
        path: `/api/icon-sets/${publicIconSetId}`,
        user: noConsentUser,
        testName: 'consent-fetch-public-icon-set',
      });
      expect(response.status).toBe(403);
      expect(response.data.code).toBe('UGC_CONSENT_REQUIRED');
    });

    it('blocks icon-set likes and bookmarks', async () => {
      for (const [method, path] of [
        ['POST', `/api/icon-sets/${publicIconSetId}/like`],
        ['POST', `/api/icon-sets/${publicIconSetId}/bookmark`],
        ['GET', `/api/icon-sets/${publicIconSetId}/liked`],
        ['GET', `/api/icon-sets/${publicIconSetId}/bookmarked`],
      ] as const) {
        const response = await apiRequest<{ code?: string }>({
          method,
          path,
          user: noConsentUser,
          testName: `consent-iconset-${method}-${path.split('/').pop()}`,
        });
        expect(response.status).toBe(403);
        expect(response.data.code).toBe('UGC_CONSENT_REQUIRED');
      }
    });

    it('returns EMPTY onboarding lists instead of community content', async () => {
      const themes = await apiRequest<{
        themes: unknown[];
        defaultThemeId: string | null;
      }>({
        method: 'GET',
        path: '/api/onboarding/themes',
        user: noConsentUser,
        testName: 'consent-onboarding-themes',
      });
      expect(themes.status).toBe(200);
      expect(themes.data.themes).toEqual([]);
      expect(themes.data.defaultThemeId).toBeNull();

      const iconSets = await apiRequest<{
        iconSets: unknown[];
        defaultIconSetId: string | null;
      }>({
        method: 'GET',
        path: '/api/onboarding/icon-sets',
        user: noConsentUser,
        testName: 'consent-onboarding-icon-sets',
      });
      expect(iconSets.status).toBe(200);
      expect(iconSets.data.iconSets).toEqual([]);
      expect(iconSets.data.defaultIconSetId).toBeNull();
    });
  });

  describe('after granting consent', () => {
    beforeAll(async () => {
      const accepted = await acceptUGCConsentForTestUser(noConsentUser);
      expect(accepted).toBe(true);
    });

    it('unlocks fetching the public theme and liking it', async () => {
      const fetchResponse = await apiRequest<{ theme: { id: string } }>({
        method: 'GET',
        path: `/api/themes/${publicThemeId}`,
        user: noConsentUser,
        testName: 'consented-fetch-public-theme',
      });
      expect(fetchResponse.status).toBe(200);
      expect(fetchResponse.data.theme.id).toBe(publicThemeId);

      const likeResponse = await apiRequest<{ isLiked: boolean }>({
        method: 'POST',
        path: `/api/themes/${publicThemeId}/like`,
        user: noConsentUser,
        testName: 'consented-like-theme',
      });
      expect(likeResponse.status).toBe(200);
    });

    it('unlocks the public icon set', async () => {
      const response = await apiRequest<{ iconSet: { id: string } }>({
        method: 'GET',
        path: `/api/icon-sets/${publicIconSetId}`,
        user: noConsentUser,
        testName: 'consented-fetch-icon-set',
      });
      expect(response.status).toBe(200);
      expect(response.data.iconSet.id).toBe(publicIconSetId);
    });
  });
});
