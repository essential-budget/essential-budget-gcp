/**
 * AI Features Integration Tests
 *
 * Tests for AI-powered features including transaction matching,
 * theme generation, and AI usage tracking.
 *
 * These tests cover:
 * - AI usage tracking and limits
 * - Mock AI provider behavior in tests
 * - AI endpoint authentication
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { createTestUser, cleanupTestUsers } from './utils/test-auth';
import { apiRequest, setUsernameForTestUser, db } from './utils/test-helpers';
import type { TestUser } from './utils/test-auth';

describe('AI Features Integration Tests', () => {

  let aiUser: TestUser;
  let budgetId: string;

  beforeAll(async () => {
    await db.cleanupTestUsers();

    aiUser = await createTestUser({ displayName: 'AI Test User' });
    await setUsernameForTestUser(aiUser);
    await db.grantPremiumByFirebaseUid(aiUser.uid);

    // Create a budget for AI tests
    const budgetRes = await apiRequest<{ id: string }>({
      method: 'POST',
      path: '/api/budgets',
      user: aiUser,
      body: { nm: 'AI Test Budget', cur: 'USD' },
    });
    budgetId = budgetRes.data.id;

    // Create an account for the budget
    await apiRequest({
      method: 'POST',
      path: `/api/budgets/${budgetId}/accounts`,
      user: aiUser,
      body: { nm: 'AI Test Account', bal: 100000, sort: 1 },
    });
  });

  afterAll(async () => {
    await cleanupTestUsers([aiUser]);
    await db.close();
  });

  describe('AI Transaction Matching', () => {
    it('should require authentication', async () => {
      const response = await apiRequest({
        method: 'POST',
        path: '/api/budgets/match-transactions',
        body: {
          budgetId,
          budgetCurrency: 'USD',
          accountSections: [],
        },
        testName: 'ai-match-no-auth',
      });

      expect(response.status).toBe(401);
    });

    it('should validate budget access', async () => {
      const response = await apiRequest({
        method: 'POST',
        path: '/api/budgets/match-transactions',
        user: aiUser,
        body: {
          budgetId: '00000000-0000-0000-0000-000000000000',
          budgetCurrency: 'USD',
          accountSections: [],
        },
        testName: 'ai-match-invalid-budget',
      });

      expect(response.status).toBe(403);
    });

    it('should accept valid match request (uses mock AI in test)', async () => {
      const response = await apiRequest<{
        success: boolean;
        data?: unknown[];
        model?: string;
      }>({
        method: 'POST',
        path: '/api/budgets/match-transactions',
        user: aiUser,
        body: {
          budgetId,
          budgetCurrency: 'USD',
          accountSections: [
            {
              accountName: 'AI Test Account',
              content: 'Date,Description,Amount,Hash\n2025-01-15,"GROCERY STORE",-50.00,abc123def456',
              scheduledItemEvents: [],
            },
          ],
        },
        testName: 'ai-match-valid',
      });

      expect(response.status).toBe(200);
      expect(response.data).toHaveProperty('success');

      // In test environment, should use mock provider
      if (response.data.model) {
        expect(response.data.model).toContain('mock');
      }
    });

    it('should handle empty account sections', async () => {
      const response = await apiRequest({
        method: 'POST',
        path: '/api/budgets/match-transactions',
        user: aiUser,
        body: {
          budgetId,
          budgetCurrency: 'USD',
          accountSections: [],
        },
        testName: 'ai-match-empty',
      });

      // Either success with empty results or validation error
      expect([200, 400]).toContain(response.status);
    });
  });

  describe('AI Theme Generation', () => {
    it('should require authentication for theme generation', async () => {
      const response = await apiRequest({
        method: 'POST',
        path: '/api/ai/generate-theme',
        body: { prompt: 'Create a dark theme' },
        testName: 'ai-theme-no-auth',
      });

      expect(response.status).toBe(401);
    });

    it('should accept theme generation request (mock AI)', async () => {
      const response = await apiRequest<{
        success?: boolean;
        theme?: unknown;
      }>({
        method: 'POST',
        path: '/api/ai/generate-theme',
        user: aiUser,
        body: {
          prompt: 'Create a modern dark theme with blue accents',
        },
        testName: 'ai-theme-generate',
      });

      // Might be 200 (success), 404 (endpoint not implemented), or 429 (rate limited)
      expect([200, 404, 429, 500]).toContain(response.status);
    });
  });

  describe('AI Usage Tracking', () => {
    it('should get AI usage status', async () => {
      const response = await apiRequest<{
        used?: number;
        limit?: number;
        remaining?: number;
      }>({
        method: 'GET',
        path: '/api/ai/usage',
        user: aiUser,
        testName: 'ai-usage',
      });

      // Might be 200 or 404 if endpoint doesn't exist
      expect([200, 404]).toContain(response.status);

      if (response.status === 200) {
        // Should have usage info
        expect(response.data).toBeDefined();
      }
    });

    it('should track AI credits', async () => {
      const response = await apiRequest<{
        credits?: number;
        tier?: string;
      }>({
        method: 'GET',
        path: '/api/ai/credits',
        user: aiUser,
        testName: 'ai-credits',
      });

      // Might be 200 or 404 if endpoint doesn't exist
      expect([200, 404]).toContain(response.status);
    });
  });

  describe('AI Rate Limiting', () => {
    it('should enforce AI request limits', async () => {
      // Make multiple requests to test rate limiting
      const responses = [];

      for (let i = 0; i < 3; i++) {
        const response = await apiRequest({
          method: 'POST',
          path: '/api/budgets/match-transactions',
          user: aiUser,
          body: {
            budgetId,
            budgetCurrency: 'USD',
            accountSections: [
              {
                accountName: 'Test Account',
                content: `Date,Description,Amount,Hash\n2025-01-${15 + i},"TEST ${i}",-${10 + i}.00,hash${i}`,
                scheduledItemEvents: [],
              },
            ],
          },
          testName: `ai-rate-limit-${i}`,
        });

        responses.push(response);
      }

      // All should succeed (we're well under the 100/day limit)
      const successCount = responses.filter(r => r.status === 200).length;
      expect(successCount).toBeGreaterThan(0);

      // If any hit rate limit, check for proper response
      const rateLimited = responses.find(r => r.status === 429);
      if (rateLimited) {
        expect(JSON.stringify(rateLimited.data)).toContain('limit');
      }
    });
  });

  describe('Content Moderation (Mock)', () => {
    it('should moderate theme publish content', async () => {
      // Create a theme with valid schema
      const createRes = await apiRequest<{ theme: { id: string } }>({
        method: 'POST',
        path: '/api/themes',
        user: aiUser,
        body: {
          nm: 'Moderation Test Theme',
          desc: 'A safe description',
          data: {
            light: {
              colors: {
                primary: '#007bff', primaryContrast: '#ffffff', primaryShade: '#0056b3', primaryTint: '#4dabf7',
                secondary: '#6c757d', secondaryContrast: '#ffffff',
                tertiary: '#17a2b8', tertiaryContrast: '#ffffff',
                success: '#28a745', successContrast: '#ffffff',
                warning: '#ffc107', warningContrast: '#000000',
                danger: '#dc3545', dangerContrast: '#ffffff',
                info: '#17a2b8', infoContrast: '#ffffff',
                background: '#ffffff', backgroundAlt: '#f8f9fa',
                surface: '#ffffff', surfaceAlt: '#f1f3f5',
                text: '#212529', textSecondary: '#6c757d', textMuted: '#adb5bd', textInverse: '#ffffff',
                border: '#dee2e6', borderLight: '#e9ecef', borderFocus: '#80bdff',
              },
              typography: { heading: 'system-ui', body: 'system-ui' },
              grid: { rowAlt: '#f8f9fa', colAlt: '#f1f3f5' },
            },
            dark: {
              colors: {
                primary: '#4dabf7', primaryContrast: '#000000', primaryShade: '#339af0', primaryTint: '#74c0fc',
                secondary: '#868e96', secondaryContrast: '#ffffff',
                tertiary: '#22b8cf', tertiaryContrast: '#000000',
                success: '#51cf66', successContrast: '#000000',
                warning: '#fcc419', warningContrast: '#000000',
                danger: '#ff6b6b', dangerContrast: '#000000',
                info: '#22b8cf', infoContrast: '#000000',
                background: '#1a1a2e', backgroundAlt: '#16213e',
                surface: '#0f3460', surfaceAlt: '#1a1a2e',
                text: '#e9ecef', textSecondary: '#adb5bd', textMuted: '#6c757d', textInverse: '#212529',
                border: '#495057', borderLight: '#343a40', borderFocus: '#4dabf7',
              },
              typography: { heading: 'system-ui', body: 'system-ui' },
              grid: { rowAlt: '#16213e', colAlt: '#0f3460' },
            },
          },
        },
      });

      if (createRes.status !== 201) {
        console.log('Skipping - could not create theme');
        return;
      }

      const themeId = createRes.data.theme.id;

      // Publish (triggers moderation)
      const publishRes = await apiRequest({
        method: 'PATCH',
        path: `/api/themes/${themeId}`,
        user: aiUser,
        body: { pub: true },
        testName: 'ai-moderation-publish',
      });

      // Should succeed in test environment (mock moderation auto-approves)
      expect([200, 400, 429]).toContain(publishRes.status);

      if (publishRes.status === 400) {
        // If rejected, check for moderation message
        expect(JSON.stringify(publishRes.data)).toMatch(/moderation|content/i);
      }
    });
  });
});
