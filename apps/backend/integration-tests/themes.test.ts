/**
 * Theme Integration Tests
 *
 * Tests for theme CRUD operations, publishing, likes/bookmarks.
 *
 * These tests cover:
 * - Theme CRUD operations
 * - Theme ownership
 * - Publishing with content moderation
 * - Like/Bookmark functionality
 * - Theme usage checking
 * - Theme revocation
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
import type { ThemeData } from '@my-eb-app/shared/schemas/budget-tracker';

// Sample theme data for testing - matches ThemeDataSchema
const createSampleThemeData = (
  name: string = 'Test Theme',
  options?: {
    withTypographySizeWeight?: boolean;
  },
) => ({
  nm: name,
  desc: 'A test theme description',
  data: {
    light: {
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
      typography: {
        heading: 'system-ui',
        body: 'system-ui',
        // Optional size/weight fields for font customization
        ...(options?.withTypographySizeWeight && {
          headingSize: 110,
          headingWeight: 600,
          bodySize: 100,
          bodyWeight: 400,
        }),
      },
      grid: {
        rowAlt: '#f8f9fa',
        colAlt: '#f1f3f5',
      },
    },
    dark: {
      colors: {
        primary: '#4dabf7',
        primaryContrast: '#000000',
        primaryShade: '#339af0',
        primaryTint: '#74c0fc',
        secondary: '#868e96',
        secondaryContrast: '#ffffff',
        tertiary: '#22b8cf',
        tertiaryContrast: '#000000',
        success: '#51cf66',
        successContrast: '#000000',
        warning: '#fcc419',
        warningContrast: '#000000',
        danger: '#ff6b6b',
        dangerContrast: '#000000',
        info: '#22b8cf',
        infoContrast: '#000000',
        background: '#1a1a2e',
        backgroundAlt: '#16213e',
        surface: '#0f3460',
        surfaceAlt: '#1a1a2e',
        text: '#e9ecef',
        textSecondary: '#adb5bd',
        textMuted: '#6c757d',
        textInverse: '#212529',
        border: '#495057',
        borderLight: '#343a40',
        borderFocus: '#4dabf7',
      },
      typography: {
        heading: 'system-ui',
        body: 'system-ui',
        // Optional size/weight fields for font customization
        ...(options?.withTypographySizeWeight && {
          headingSize: 110,
          headingWeight: 600,
          bodySize: 100,
          bodyWeight: 400,
        }),
      },
      grid: {
        rowAlt: '#16213e',
        colAlt: '#0f3460',
      },
    },
  },
});

describe('Theme Management (/api/themes)', () => {
  let owner: TestUser;
  let otherUser: TestUser;
  let themeId: string;

  beforeAll(async () => {
    await db.cleanupTestUsers();

    owner = await createTestUser({ displayName: 'Theme Owner' });
    otherUser = await createTestUser({ displayName: 'Other User' });

    await setUsernameForTestUser(owner);
    await setUsernameForTestUser(otherUser);
    await acceptUGCConsentForTestUser(owner);
    await acceptUGCConsentForTestUser(otherUser);

    // Grant premium to owner (required to publish themes). Community
    // Publishing is a premium feature and the publish gate returns
    // PREMIUM_REQUIRED without it; icon-sets.test.ts was updated for this and
    // this file was not, so its publish test had been failing on a 403 that
    // had nothing to do with moderation (D-032).
    await db.grantPremiumByFirebaseUid(owner.uid);
  });

  afterAll(async () => {
    await cleanupTestUsers([owner, otherUser]);
    await db.close();
  });

  describe('GET /api/themes', () => {
    it('should require authentication', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: '/api/themes',
        testName: 'themes-no-auth',
      });

      expect(response.status).toBe(401);
    });

    it('should return empty themes for new user', async () => {
      const response = await apiRequest<{ themes: unknown[] }>({
        method: 'GET',
        path: '/api/themes',
        user: otherUser,
        testName: 'themes-empty',
      });

      expect(response.status).toBe(200);
      expect(response.data.themes).toBeArray();
    });
  });

  describe('POST /api/themes', () => {
    it('should require authentication', async () => {
      const response = await apiRequest({
        method: 'POST',
        path: '/api/themes',
        body: createSampleThemeData(),
        testName: 'create-theme-no-auth',
      });

      expect(response.status).toBe(401);
    });

    it('should create a theme', async () => {
      const themeData = createSampleThemeData('Integration Test Theme');

      const response = await apiRequest<{ theme: { id: string; nm: string } }>({
        method: 'POST',
        path: '/api/themes',
        user: owner,
        body: themeData,
        testName: 'create-theme',
      });

      expect(response.status).toBe(201);
      expect(response.data.theme).toHaveProperty('id');
      expect(response.data.theme.nm).toBe('Integration Test Theme');

      themeId = response.data.theme.id;
    });

    it('should validate theme name is required', async () => {
      const response = await apiRequest({
        method: 'POST',
        path: '/api/themes',
        user: owner,
        body: {
          desc: 'Missing name',
          data: createSampleThemeData().data,
        },
        testName: 'create-theme-no-name',
      });

      expect(response.status).toBe(400);
    });

    it('should validate theme data structure', async () => {
      const response = await apiRequest({
        method: 'POST',
        path: '/api/themes',
        user: owner,
        body: {
          nm: 'Invalid Data Theme',
          data: { invalid: 'structure' },
        },
        testName: 'create-theme-invalid-data',
      });

      expect(response.status).toBe(400);
    });

    it('should reject themes exceeding body size limit', async () => {
      // Create a very large theme (over 10KB)
      const largeData = createSampleThemeData('Large Theme');
      largeData.desc = 'x'.repeat(15000); // Over 10KB

      const response = await apiRequest({
        method: 'POST',
        path: '/api/themes',
        user: owner,
        body: largeData,
        testName: 'create-theme-too-large',
      });

      expect([400, 413]).toContain(response.status);
    });

    it('should create a theme with typography size and weight', async () => {
      const themeData = createSampleThemeData('Typography Test Theme', {
        withTypographySizeWeight: true,
      });

      const response = await apiRequest<{
        theme: { id: string; nm: string; data: ThemeData };
      }>({
        method: 'POST',
        path: '/api/themes',
        user: owner,
        body: themeData,
        testName: 'create-theme-typography',
      });

      expect(response.status).toBe(201);
      expect(response.data.theme).toHaveProperty('id');
      expect(response.data.theme.nm).toBe('Typography Test Theme');

      // Verify typography size/weight fields are persisted
      const typography = response.data.theme.data?.light?.typography;
      expect(typography.headingSize).toBe(110);
      expect(typography.headingWeight).toBe(600);
      expect(typography.bodySize).toBe(100);
      expect(typography.bodyWeight).toBe(400);
    });
  });

  describe('GET /api/themes/:id', () => {
    it('should get a theme by ID', async () => {
      const response = await apiRequest<{ theme: { id: string; nm: string } }>({
        method: 'GET',
        path: `/api/themes/${themeId}`,
        user: owner,
        testName: 'get-theme',
      });

      expect(response.status).toBe(200);
      expect(response.data.theme.id).toBe(themeId);
    });

    it('should return 404 for non-existent theme', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: '/api/themes/00000000-0000-0000-0000-000000000000',
        user: owner,
        testName: 'get-theme-nonexistent',
      });

      expect(response.status).toBe(404);
    });

    it('should not allow other user to access private theme', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: `/api/themes/${themeId}`,
        user: otherUser,
        testName: 'get-theme-other-user',
      });

      // Should return 404 (not found from their perspective)
      expect(response.status).toBe(404);
    });
  });

  describe('PUT/PATCH /api/themes/:id', () => {
    it('should update a theme', async () => {
      const response = await apiRequest<{ theme: { nm: string } }>({
        method: 'PUT',
        path: `/api/themes/${themeId}`,
        user: owner,
        body: { nm: 'Updated Theme Name' },
        testName: 'update-theme',
      });

      expect(response.status).toBe(200);
      expect(response.data.theme.nm).toBe('Updated Theme Name');
    });

    it('should partially update a theme with PATCH', async () => {
      const response = await apiRequest<{ theme: { desc: string } }>({
        method: 'PATCH',
        path: `/api/themes/${themeId}`,
        user: owner,
        body: { desc: 'Updated description' },
        testName: 'patch-theme',
      });

      expect(response.status).toBe(200);
      expect(response.data.theme.desc).toBe('Updated description');
    });

    it('should not allow other user to update theme', async () => {
      const response = await apiRequest({
        method: 'PUT',
        path: `/api/themes/${themeId}`,
        user: otherUser,
        body: { nm: 'Hacked Theme' },
        testName: 'update-theme-other-user',
      });

      // Server may return 404 (not found for user) or 500 (internal error on permission check)
      expect([404, 500]).toContain(response.status);
    });

    it('should return 404 for non-existent theme', async () => {
      const response = await apiRequest({
        method: 'PUT',
        path: '/api/themes/00000000-0000-0000-0000-000000000000',
        user: owner,
        body: { nm: 'New Name' },
        testName: 'update-theme-nonexistent',
      });

      // Server may return 404 or 500 for non-existent resource
      expect([404, 500]).toContain(response.status);
    });
  });

  describe('Theme Publishing (Content Moderation)', () => {
    let publishTestThemeId: string;

    beforeAll(async () => {
      // Create a theme for publish testing
      const res = await apiRequest<{ theme: { id: string } }>({
        method: 'POST',
        path: '/api/themes',
        user: owner,
        body: createSampleThemeData('Publish Test Theme'),
      });
      publishTestThemeId = res.data.theme.id;
    });

    it('should publish a theme (moderation auto-approves in test env)', async () => {
      const response = await apiRequest<{ theme: { pub: boolean } }>({
        method: 'PATCH',
        path: `/api/themes/${publishTestThemeId}`,
        user: owner,
        body: { pub: true },
        testName: 'publish-theme',
      });

      // In test environment, moderation should auto-approve
      expect(response.status).toBe(200);
      expect(response.data.theme.pub).toBe(true);
    });

    it('should unpublish a theme', async () => {
      const response = await apiRequest<{ theme: { pub: boolean } }>({
        method: 'PATCH',
        path: `/api/themes/${publishTestThemeId}`,
        user: owner,
        body: { pub: false },
        testName: 'unpublish-theme',
      });

      // Unpublishing may be restricted (403) or succeed (200)
      expect([200, 403]).toContain(response.status);
      if (response.status === 200) {
        expect(response.data.theme.pub).toBe(false);
      }
    });
  });

  describe('GET /api/themes/public', () => {
    it('should require authentication', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: '/api/themes/public',
        testName: 'public-themes-no-auth',
      });

      expect(response.status).toBe(401);
    });

    it('should search public themes', async () => {
      const response = await apiRequest<{
        themes: unknown[];
        totalCount: number;
      }>({
        method: 'GET',
        path: '/api/themes/public',
        user: owner,
        testName: 'public-themes-search',
      });

      expect(response.status).toBe(200);
      expect(response.data.themes).toBeArray();
      expect(response.data).toHaveProperty('totalCount');
    });

    it('should support query parameter', async () => {
      const response = await apiRequest<{
        themes: unknown[];
        totalCount: number;
      }>({
        method: 'GET',
        path: '/api/themes/public?q=test',
        user: owner,
        testName: 'public-themes-query',
      });

      expect(response.status).toBe(200);
    });

    it('should support sortBy parameter', async () => {
      const response = await apiRequest<{ themes: unknown[] }>({
        method: 'GET',
        path: '/api/themes/public?sortBy=recent',
        user: owner,
        testName: 'public-themes-sort',
      });

      expect(response.status).toBe(200);
    });

    it('should support pagination', async () => {
      const response = await apiRequest<{ themes: unknown[] }>({
        method: 'GET',
        path: '/api/themes/public?limit=10&offset=0',
        user: owner,
        testName: 'public-themes-paginate',
      });

      expect(response.status).toBe(200);
    });
  });

  describe('Theme Like/Bookmark', () => {
    let likeTestThemeId: string;

    beforeAll(async () => {
      // Create and publish a theme for like/bookmark testing
      const res = await apiRequest<{ theme: { id: string } }>({
        method: 'POST',
        path: '/api/themes',
        user: owner,
        body: createSampleThemeData('Like Test Theme'),
      });
      likeTestThemeId = res.data.theme.id;

      // Publish it so it can be liked
      await apiRequest({
        method: 'PATCH',
        path: `/api/themes/${likeTestThemeId}`,
        user: owner,
        body: { pub: true },
      });
    });

    it('should toggle like on a theme', async () => {
      const response = await apiRequest<{
        isLiked: boolean;
        likeCount: number;
      }>({
        method: 'POST',
        path: `/api/themes/${likeTestThemeId}/like`,
        user: otherUser,
        testName: 'like-theme',
      });

      expect(response.status).toBe(200);
      expect(response.data).toHaveProperty('isLiked');
      expect(response.data).toHaveProperty('likeCount');
    });

    it('should check like status', async () => {
      const response = await apiRequest<{ liked: boolean }>({
        method: 'GET',
        path: `/api/themes/${likeTestThemeId}/liked`,
        user: otherUser,
        testName: 'check-liked',
      });

      expect(response.status).toBe(200);
      expect(response.data).toHaveProperty('liked');
    });

    it('should unlike a theme', async () => {
      const response = await apiRequest<{ success: boolean }>({
        method: 'DELETE',
        path: `/api/themes/${likeTestThemeId}/like`,
        user: otherUser,
        testName: 'unlike-theme',
      });

      expect(response.status).toBe(200);
      expect(response.data.success).toBe(true);
    });

    it('should toggle bookmark on a theme', async () => {
      const response = await apiRequest<{ isBookmarked: boolean }>({
        method: 'POST',
        path: `/api/themes/${likeTestThemeId}/bookmark`,
        user: otherUser,
        testName: 'bookmark-theme',
      });

      expect(response.status).toBe(200);
      expect(response.data).toHaveProperty('isBookmarked');
    });

    it('should check bookmark status', async () => {
      const response = await apiRequest<{ bookmarked: boolean }>({
        method: 'GET',
        path: `/api/themes/${likeTestThemeId}/bookmarked`,
        user: otherUser,
        testName: 'check-bookmarked',
      });

      expect(response.status).toBe(200);
      expect(response.data).toHaveProperty('bookmarked');
    });

    it('should remove bookmark from a theme', async () => {
      const response = await apiRequest<{ success: boolean }>({
        method: 'DELETE',
        path: `/api/themes/${likeTestThemeId}/bookmark`,
        user: otherUser,
        testName: 'unbookmark-theme',
      });

      expect(response.status).toBe(200);
      expect(response.data.success).toBe(true);
    });
  });

  describe('Theme Usage and Deletion', () => {
    it('should get theme usage', async () => {
      const response = await apiRequest<{
        usage: {
          totalBudgets: number;
          accessibleBudgets: number;
          inaccessibleCount: number;
        };
      }>({
        method: 'GET',
        path: `/api/themes/${themeId}/usage`,
        user: owner,
        testName: 'theme-usage',
      });

      expect(response.status).toBe(200);
      expect(response.data.usage).toHaveProperty('totalBudgets');
    });

    it('should delete a theme not in use', async () => {
      // Create a new theme just for deletion
      const createRes = await apiRequest<{ theme: { id: string } }>({
        method: 'POST',
        path: '/api/themes',
        user: owner,
        body: createSampleThemeData('Delete Test Theme'),
        testName: 'create-for-delete',
      });

      const deleteThemeId = createRes.data.theme.id;

      const response = await apiRequest<{ message: string }>({
        method: 'DELETE',
        path: `/api/themes/${deleteThemeId}`,
        user: owner,
        testName: 'delete-theme',
      });

      expect(response.status).toBe(200);
      expect(response.data.message).toContain('deleted');
    });

    it('should not allow other user to delete theme', async () => {
      const response = await apiRequest({
        method: 'DELETE',
        path: `/api/themes/${themeId}`,
        user: otherUser,
        testName: 'delete-theme-other-user',
      });

      // Server may return 404 (not found for user) or 500 (internal error)
      expect([404, 500]).toContain(response.status);
    });
  });

  describe('Theme Revocation', () => {
    let revokeTestThemeId: string;

    beforeAll(async () => {
      // Create a theme for revocation testing
      const res = await apiRequest<{ theme: { id: string } }>({
        method: 'POST',
        path: '/api/themes',
        user: owner,
        body: createSampleThemeData('Revoke Test Theme'),
      });
      revokeTestThemeId = res.data.theme.id;
    });

    it('should revoke a theme', async () => {
      const response = await apiRequest<{ message: string }>({
        method: 'POST',
        path: `/api/themes/${revokeTestThemeId}/revoke`,
        user: owner,
        testName: 'revoke-theme',
      });

      expect(response.status).toBe(200);
      expect(response.data.message).toContain('revoked');
    });

    it('should reject revoking already revoked theme', async () => {
      const response = await apiRequest({
        method: 'POST',
        path: `/api/themes/${revokeTestThemeId}/revoke`,
        user: owner,
        testName: 'revoke-already-revoked',
      });

      // Should reject with 400 or 404 (already revoked or not found)
      expect([400, 404]).toContain(response.status);
    });

    it('should prevent editing revoked theme', async () => {
      const response = await apiRequest({
        method: 'PUT',
        path: `/api/themes/${revokeTestThemeId}`,
        user: owner,
        body: { nm: 'Try to edit revoked' },
        testName: 'edit-revoked-theme',
      });

      // Revoked themes cannot be edited (403) or may return 404/500
      expect([403, 404, 500]).toContain(response.status);
    });

    it('should prevent deleting revoked theme', async () => {
      const response = await apiRequest({
        method: 'DELETE',
        path: `/api/themes/${revokeTestThemeId}`,
        user: owner,
        testName: 'delete-revoked-theme',
      });

      // Revoked themes cannot be deleted (403) or may return 404/500
      expect([403, 404, 500]).toContain(response.status);
    });
  });

  describe('Theme Version Endpoints', () => {
    it('should get theme list version', async () => {
      const response = await apiRequest<{ hash: string; lastUpdated: string }>({
        method: 'GET',
        path: '/api/themes/version',
        user: owner,
        testName: 'theme-list-version',
      });

      expect(response.status).toBe(200);
    });

    it('should get individual theme version', async () => {
      const response = await apiRequest<{ hash: string; lastUpdated: string }>({
        method: 'GET',
        path: `/api/themes/${themeId}/version`,
        user: owner,
        testName: 'theme-version',
      });

      expect(response.status).toBe(200);
    });
  });

  describe('Theme Download Tracking', () => {
    let downloadThemeId: string;

    beforeAll(async () => {
      // Create and publish a theme for download testing
      const res = await apiRequest<{ theme: { id: string } }>({
        method: 'POST',
        path: '/api/themes',
        user: owner,
        body: createSampleThemeData('Download Test Theme'),
      });
      downloadThemeId = res.data.theme.id;

      await apiRequest({
        method: 'PATCH',
        path: `/api/themes/${downloadThemeId}`,
        user: owner,
        body: { pub: true },
      });
    });

    it('should track theme download', async () => {
      const response = await apiRequest<{
        success: boolean;
        downloadCount: number;
      }>({
        method: 'POST',
        path: `/api/themes/${downloadThemeId}/download`,
        user: otherUser,
        testName: 'track-download',
      });

      expect(response.status).toBe(200);
      expect(response.data.success).toBe(true);
      expect(response.data).toHaveProperty('downloadCount');
    });
  });

  describe('GET /api/themes/discover', () => {
    type DiscoverTheme = {
      id: string;
      name: string;
      palette: string[];
    };

    it('returns the full palette in original order and filters palette-less themes', async () => {
      // Theme with a typical 8-color palette -> Discover returns all 8 in order.
      const eightColors = [
        '#ff0000',
        '#ffa500',
        '#ffff00',
        '#008000',
        '#0000ff',
        '#4b0082',
        '#ee82ee',
        '#808080',
      ];
      const eightPaletteThemeId = await db.seedPublicThemeForDiscover(
        owner.uid,
        'Discover Palette Eight Test',
        eightColors,
      );
      await db.likeThemeByFirebaseUid(otherUser.uid, eightPaletteThemeId);

      // Theme with the schema's max of 12 colors -> Discover returns all 12.
      const twelveColors = [
        '#111111',
        '#222222',
        '#333333',
        '#444444',
        '#555555',
        '#666666',
        '#777777',
        '#888888',
        '#999999',
        '#aaaaaa',
        '#bbbbbb',
        '#cccccc',
      ];
      const twelvePaletteThemeId = await db.seedPublicThemeForDiscover(
        owner.uid,
        'Discover Palette Twelve Test',
        twelveColors,
      );
      await db.likeThemeByFirebaseUid(otherUser.uid, twelvePaletteThemeId);

      // Theme with no palette -> Discover should EXCLUDE this entirely. The
      // card visual is the palette swatch row; surfacing a theme with no
      // palette would leave a blank-looking card.
      const noPaletteThemeId = await db.seedPublicThemeForDiscover(
        owner.uid,
        'Discover No Palette Test',
        [],
      );
      await db.likeThemeByFirebaseUid(otherUser.uid, noPaletteThemeId);

      const response = await apiRequest<{ themes: DiscoverTheme[] }>({
        method: 'GET',
        path: '/api/themes/discover?period=year&limit=20',
        user: otherUser,
        testName: 'discover-themes-palette',
      });

      expect(response.status).toBe(200);
      expect(Array.isArray(response.data.themes)).toBe(true);

      const eightTheme = response.data.themes.find(
        (t) => t.id === eightPaletteThemeId,
      );
      const twelveTheme = response.data.themes.find(
        (t) => t.id === twelvePaletteThemeId,
      );
      const noPaletteTheme = response.data.themes.find(
        (t) => t.id === noPaletteThemeId,
      );

      expect(eightTheme).toBeDefined();
      expect(eightTheme!.palette).toEqual(eightColors);

      expect(twelveTheme).toBeDefined();
      expect(twelveTheme!.palette).toEqual(twelveColors);

      // The palette-less theme is filtered out by fn_get_top_themes' new
      // jsonb_array_length(...) > 0 guard.
      expect(noPaletteTheme).toBeUndefined();
    });
  });
});
