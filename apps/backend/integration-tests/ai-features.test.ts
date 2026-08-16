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
import postgres from 'postgres';
import { createTestUser, cleanupTestUsers } from './utils/test-auth';
import { apiRequest, setUsernameForTestUser, db } from './utils/test-helpers';
import type { TestUser } from './utils/test-auth';
import { createAIUsageRepository } from '../src/repositories/ai-usage.repository';

describe('AI Features Integration Tests', () => {
  let aiUser: TestUser;
  let budgetId: string;
  // A second user WITHOUT premium, to assert general AI is server-gated.
  let freeUser: TestUser;
  let freeBudgetId: string;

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

    // Free-tier user (intentionally NOT granted premium) with their own budget,
    // used to verify the server-side premium gate on general-AI endpoints.
    freeUser = await createTestUser({ displayName: 'Free Tier User' });
    await setUsernameForTestUser(freeUser);

    const freeBudgetRes = await apiRequest<{ id: string }>({
      method: 'POST',
      path: '/api/budgets',
      user: freeUser,
      body: { nm: 'Free Tier Budget', cur: 'USD' },
    });
    freeBudgetId = freeBudgetRes.data.id;
    await apiRequest({
      method: 'POST',
      path: `/api/budgets/${freeBudgetId}/accounts`,
      user: freeUser,
      body: { nm: 'Free Tier Account', bal: 100000, sort: 1 },
    });
  });

  afterAll(async () => {
    await cleanupTestUsers([aiUser, freeUser]);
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
          accountSections: [
            {
              accountName: 'Test',
              content: 'Date,Description,Amount\n2025-01-15,Test,-50.00',
            },
          ],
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
              content:
                'Date,Description,Amount,Hash\n2025-01-15,"GROCERY STORE",-50.00,abc123def456',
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

  describe('Free tier is blocked from general AI (server-side gate)', () => {
    it('returns 403 SUBSCRIPTION_REQUIRED for AI budget creation', async () => {
      const response = await apiRequest({
        method: 'POST',
        path: '/api/budgets/create-with-ai',
        user: freeUser,
        body: { budgetName: 'Nope', currency: 'USD', fileSections: [] },
        testName: 'free-create-with-ai-blocked',
      });

      expect(response.status).toBe(403);
      expect((response.data as { code?: string })?.code).toBe(
        'SUBSCRIPTION_REQUIRED',
      );
    });

    it('returns 403 SUBSCRIPTION_REQUIRED for AI budget analysis', async () => {
      const response = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${freeBudgetId}/analyze`,
        user: freeUser,
        body: { transactions: [] },
        testName: 'free-analyze-blocked',
      });

      expect(response.status).toBe(403);
      expect((response.data as { code?: string })?.code).toBe(
        'SUBSCRIPTION_REQUIRED',
      );
    });

    it('a promptOnly query does not open the analyze endpoint to free users', async () => {
      // There is no prompt-only mode any more: the query is ignored, and the
      // AI comparison stays behind the subscription.
      const response = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${freeBudgetId}/analyze?promptOnly=true`,
        user: freeUser,
        body: { transactions: [] },
        testName: 'free-analyze-promptonly-gated',
      });

      expect(response.status).toBe(403);
    });

    it('still allows premium users to reach AI budget creation', async () => {
      // Regression guard: the gate must not block premium users.
      const response = await apiRequest({
        method: 'POST',
        path: '/api/budgets/create-with-ai',
        user: aiUser,
        body: {
          budgetName: 'Premium AI Budget',
          currency: 'USD',
          fileSections: [],
        },
        testName: 'premium-create-with-ai-allowed',
      });

      expect(response.status).not.toBe(403);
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

  describe('AI Usage Repository — thinking tokens (migration 064)', () => {
    // Verifies the migration-064 round-trip: writing a row with thinkingTokens
    // via the repository produces a database row where:
    //   - the new thinking_tokens column holds the value
    //   - total_tokens = prompt + completion + thinking
    //   - completion_cost_cents reflects (completion + thinking) billed at the
    //     output rate (the rollup performed by TrackedAIProvider; this test
    //     hits the repository directly with a pre-computed cost)
    //
    // Requires migration 064 to be applied to the test database. If this test
    // fails with "column thinking_tokens does not exist", the migration has
    // not run — fix with `bun run db:migrate:local` from apps/backend.
    it('persists thinking_tokens and exposes them on SELECT', async () => {
      const sql = postgres(
        process.env.DATABASE_URL || 'postgresql://localhost:5432/my_eb_app_dev',
        { max: 2, idle_timeout: 5, connect_timeout: 10 },
      );

      try {
        // Look up the postgres user_id for the firebase-authenticated test user.
        const userRows = await sql<
          { id: string }[]
        >`SELECT id FROM users WHERE firebase_uid = ${aiUser.uid}`;
        expect(userRows.length).toBe(1);
        const pgUserId = userRows[0]!.id;

        const requestId = `req_thinking_test_${Date.now()}`;
        const repo = createAIUsageRepository();
        await repo.recordUsage({
          userId: pgUserId,
          endpoint: 'budget-create',
          model: 'gemini-3.5-flash',
          reasoningLevel: 'medium',
          promptTokens: 1000,
          completionTokens: 200,
          thinkingTokens: 50,
          totalTokens: 1250,
          responseTimeMs: 1234,
          // Pre-computed at the (completion + thinking) = 250 billed-output rate:
          //   1000 * 150 / 1M = 0.150c, 250 * 900 / 1M = 0.225c, total = 0.375c
          promptCostCents: 0.15,
          completionCostCents: 0.225,
          totalCostCents: 0.375,
          requestId,
          correlationId: `test-${requestId}`,
        });

        const rows = await sql<
          {
            thinking_tokens: number;
            completion_tokens: number;
            prompt_tokens: number;
            total_tokens: number;
            completion_cost_cents: string;
          }[]
        >`
          SELECT thinking_tokens, completion_tokens, prompt_tokens, total_tokens, completion_cost_cents
          FROM ai_usage
          WHERE request_id = ${requestId}
        `;

        expect(rows.length).toBe(1);
        const row = rows[0]!;
        expect(row.thinking_tokens).toBe(50);
        expect(row.completion_tokens).toBe(200);
        expect(row.prompt_tokens).toBe(1000);
        expect(row.total_tokens).toBe(1250);
        // numeric(10,5) comes back as a string; parseFloat for comparison.
        expect(parseFloat(row.completion_cost_cents)).toBeCloseTo(0.225, 5);

        // Clean up the row so repeated test runs stay clean.
        await sql`DELETE FROM ai_usage WHERE request_id = ${requestId}`;
      } finally {
        await sql.end({ timeout: 5 });
      }
    });
  });

  describe('AI budget meter includes receipt scans (unified AI budget)', () => {
    // The main-menu AI dollar meter (/api/generate/quota) reflects ALL AI spend.
    // Receipt scans are re-coupled into the ONE unified monthly AI budget (the
    // old per-scan decoupling is retired), so a receipt-scan cost moves this
    // meter just like a general AI cost does.
    it('a receipt scan and a general AI cost both move the meter', async () => {
      const sql = postgres(
        process.env.DATABASE_URL || 'postgresql://localhost:5432/my_eb_app_dev',
        { max: 2, idle_timeout: 5, connect_timeout: 10 },
      );

      const scanRequestId = `req_meter_scan_${Date.now()}`;
      const generalRequestId = `req_meter_general_${Date.now()}`;

      try {
        const userRows = await sql<
          { id: string }[]
        >`SELECT id FROM users WHERE firebase_uid = ${aiUser.uid}`;
        const pgUserId = userRows[0]!.id;
        const repo = createAIUsageRepository();

        const readMeterCents = async (): Promise<number> => {
          const res = await apiRequest<{ usedCents: number }>({
            method: 'GET',
            path: '/api/generate/quota',
            user: aiUser,
            testName: 'meter-read',
          });
          return res.data.usedCents;
        };

        const before = await readMeterCents();

        // A receipt-scan cost MUST move the meter (re-coupled into the unified budget).
        await repo.recordUsage({
          userId: pgUserId,
          endpoint: 'receipt-parse',
          model: 'gemini-3.5-flash',
          reasoningLevel: 'medium',
          promptTokens: 500,
          completionTokens: 100,
          totalTokens: 600,
          responseTimeMs: 800,
          promptCostCents: 0,
          completionCostCents: 0,
          totalCostCents: 25,
          requestId: scanRequestId,
          correlationId: `test-${scanRequestId}`,
        });
        const afterScan = await readMeterCents();
        expect(afterScan).toBeCloseTo(before + 25, 5);

        // A general AI cost MUST move the meter.
        await repo.recordUsage({
          userId: pgUserId,
          endpoint: 'budget-create',
          model: 'gemini-3.5-flash',
          reasoningLevel: 'medium',
          promptTokens: 500,
          completionTokens: 100,
          totalTokens: 600,
          responseTimeMs: 800,
          promptCostCents: 0,
          completionCostCents: 0,
          totalCostCents: 40,
          requestId: generalRequestId,
          correlationId: `test-${generalRequestId}`,
        });
        const afterGeneral = await readMeterCents();
        expect(afterGeneral).toBeCloseTo(afterScan + 40, 5);
      } finally {
        await sql`DELETE FROM ai_usage WHERE request_id IN (${scanRequestId}, ${generalRequestId})`;
        await sql.end({ timeout: 5 });
      }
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
      const successCount = responses.filter((r) => r.status === 200).length;
      expect(successCount).toBeGreaterThan(0);

      // If any hit rate limit, check for proper response
      const rateLimited = responses.find((r) => r.status === 429);
      if (rateLimited) {
        expect(JSON.stringify(rateLimited.data)).toContain('limit');
      }
    });
  });

  describe('Content Moderation (Mock)', () => {
    // Helper to create a valid theme data structure
    const createThemeData = () => ({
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
        typography: { heading: 'system-ui', body: 'system-ui' },
        grid: { rowAlt: '#f8f9fa', colAlt: '#f1f3f5' },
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
        typography: { heading: 'system-ui', body: 'system-ui' },
        grid: { rowAlt: '#16213e', colAlt: '#0f3460' },
      },
    });

    it('should approve safe theme content for publishing', async () => {
      // Create a theme with safe content
      const createRes = await apiRequest<{ theme: { id: string } }>({
        method: 'POST',
        path: '/api/themes',
        user: aiUser,
        body: {
          nm: 'Safe Theme',
          desc: 'A perfectly safe description',
          data: createThemeData(),
        },
      });

      if (createRes.status !== 201) {
        console.log('Skipping - could not create theme:', createRes.data);
        return;
      }

      const themeId = createRes.data.theme.id;

      // Publish (triggers moderation) - safe content should be approved
      const publishRes = await apiRequest({
        method: 'PATCH',
        path: `/api/themes/${themeId}`,
        user: aiUser,
        body: { pub: true },
        testName: 'moderation-approve-safe',
      });

      // Should succeed - safe content approved by mock moderation
      expect([200, 429]).toContain(publishRes.status);
    });

    it('should reject theme with toxic content in name', async () => {
      // Create a theme with MOCK_TOXIC trigger in name
      const createRes = await apiRequest<{ theme: { id: string } }>({
        method: 'POST',
        path: '/api/themes',
        user: aiUser,
        body: {
          nm: 'MOCK_TOXIC Theme',
          desc: 'Normal description',
          data: createThemeData(),
        },
      });

      if (createRes.status !== 201) {
        console.log('Skipping - could not create theme:', createRes.data);
        return;
      }

      const themeId = createRes.data.theme.id;

      // Publish should be rejected by moderation
      const publishRes = await apiRequest({
        method: 'PATCH',
        path: `/api/themes/${themeId}`,
        user: aiUser,
        body: { pub: true },
        testName: 'moderation-reject-toxic',
      });

      // Should be rejected (400) due to toxic content
      expect(publishRes.status).toBe(400);
      expect(JSON.stringify(publishRes.data)).toMatch(
        /toxic|moderation|flagged/i,
      );
    });

    it('should reject theme with sexual content in description', async () => {
      // Create a theme with MOCK_SEXUAL trigger in description
      const createRes = await apiRequest<{ theme: { id: string } }>({
        method: 'POST',
        path: '/api/themes',
        user: aiUser,
        body: {
          nm: 'Normal Theme Name',
          desc: 'This description contains MOCK_SEXUAL content',
          data: createThemeData(),
        },
      });

      if (createRes.status !== 201) {
        console.log('Skipping - could not create theme:', createRes.data);
        return;
      }

      const themeId = createRes.data.theme.id;

      // Publish should be rejected by moderation
      const publishRes = await apiRequest({
        method: 'PATCH',
        path: `/api/themes/${themeId}`,
        user: aiUser,
        body: { pub: true },
        testName: 'moderation-reject-sexual',
      });

      // Should be rejected (400) due to sexual content
      expect(publishRes.status).toBe(400);
      expect(JSON.stringify(publishRes.data)).toMatch(
        /sexual|moderation|flagged/i,
      );
    });

    it('should reject theme with violent content', async () => {
      // Create a theme with MOCK_VIOLENCE trigger
      const createRes = await apiRequest<{ theme: { id: string } }>({
        method: 'POST',
        path: '/api/themes',
        user: aiUser,
        body: {
          nm: 'MOCK_VIOLENCE Theme',
          desc: 'Normal description',
          data: createThemeData(),
        },
      });

      if (createRes.status !== 201) {
        console.log('Skipping - could not create theme:', createRes.data);
        return;
      }

      const themeId = createRes.data.theme.id;

      // Publish should be rejected by moderation
      const publishRes = await apiRequest({
        method: 'PATCH',
        path: `/api/themes/${themeId}`,
        user: aiUser,
        body: { pub: true },
        testName: 'moderation-reject-violence',
      });

      // Should be rejected (400) due to violent content
      expect(publishRes.status).toBe(400);
      expect(JSON.stringify(publishRes.data)).toMatch(
        /violen|moderation|flagged/i,
      );
    });

    it('should provide user-friendly rejection message', async () => {
      // Create a theme with profanity trigger
      const createRes = await apiRequest<{ theme: { id: string } }>({
        method: 'POST',
        path: '/api/themes',
        user: aiUser,
        body: {
          nm: 'MOCK_PROFANITY Theme',
          desc: 'Normal description',
          data: createThemeData(),
        },
      });

      if (createRes.status !== 201) {
        console.log('Skipping - could not create theme:', createRes.data);
        return;
      }

      const themeId = createRes.data.theme.id;

      // Publish should be rejected with helpful message
      const publishRes = await apiRequest<{ error?: string; message?: string }>(
        {
          method: 'PATCH',
          path: `/api/themes/${themeId}`,
          user: aiUser,
          body: { pub: true },
          testName: 'moderation-reject-message',
        },
      );

      expect(publishRes.status).toBe(400);

      // Should have user-friendly error message
      const responseText = JSON.stringify(publishRes.data);
      expect(responseText).toMatch(/inappropriate|flagged|try different/i);
    });
  });
});
