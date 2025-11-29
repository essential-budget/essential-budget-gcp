#!/usr/bin/env bun
/**
 * Custom Icons Integration Tests
 *
 * Tests for custom icon CRUD operations:
 * - GET /api/budgets/:budgetId/custom-icons - List custom icons
 * - GET /api/budgets/:budgetId/custom-icons/:key - Get specific icon
 * - POST /api/budgets/:budgetId/custom-icons - Create custom icon
 * - PUT /api/budgets/:budgetId/custom-icons/:id - Update custom icon
 * - DELETE /api/budgets/:budgetId/custom-icons/:id - Delete custom icon
 * - GET /api/budgets/:budgetId/custom-icons-limit - Get user's icon limit
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'bun:test';
import { createTestUser, cleanupTestUsers } from './utils/test-auth';
import { apiRequest } from './utils/test-helpers';
import type { TestUser } from './utils/test-auth';

interface CustomIcon {
  id: string;
  key: string;
  nm: string;
  svg?: string;
  category?: string;
}

describe('Custom Icons', () => {
  console.log('\n========================================');
  console.log('Custom Icons Tests');
  console.log('========================================\n');

  let testUser: TestUser;
  let testUser2: TestUser;
  let budgetId: string;
  let sharedBudgetId: string;

  const testSvg = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="12" cy="12" r="10"/></svg>';

  beforeAll(async () => {
    console.log('\x1b[34mCreating test users...\x1b[0m');
    testUser = await createTestUser({ displayName: 'Icon Test User' });
    testUser2 = await createTestUser({ displayName: 'Icon Test User 2' });
    console.log('\x1b[32m✓ Created test users\x1b[0m');

    // Login users
    await apiRequest({
      method: 'POST',
      path: '/api/users/login',
      user: testUser,
      headers: { 'X-Client-Region': 'US' },
    });
    await apiRequest({
      method: 'POST',
      path: '/api/users/login',
      user: testUser2,
      headers: { 'X-Client-Region': 'US' },
    });
  });

  afterAll(async () => {
    console.log('\x1b[34mCleaning up test users...\x1b[0m');
    await cleanupTestUsers([testUser, testUser2]);
    console.log('\x1b[32m✓ Cleanup complete\x1b[0m');
  });

  beforeEach(async () => {
    // Create a fresh budget for each test
    const budgetRes = await apiRequest<{ id: string }>({
      method: 'POST',
      path: '/api/budgets',
      user: testUser,
      body: { nm: 'Custom Icons Test Budget' },
    });
    budgetId = budgetRes.data.id;

    // Create a shared budget
    const sharedRes = await apiRequest<{ id: string }>({
      method: 'POST',
      path: '/api/budgets',
      user: testUser,
      body: { nm: 'Shared Icons Budget' },
    });
    sharedBudgetId = sharedRes.data.id;

    // Share with testUser2 as editor
    await apiRequest({
      method: 'POST',
      path: `/api/budgets/${sharedBudgetId}/share`,
      user: testUser,
      body: { email: testUser2.email, permission: 'edit' },
    });
  });

  describe('GET /api/budgets/:budgetId/custom-icons', () => {
    it('should return all custom icons for budget', async () => {
      // First create some icons
      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/custom-icons`,
        user: testUser,
        body: { nm: 'Icon 1', svg: testSvg },
      });

      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/custom-icons`,
        user: testUser,
        body: { nm: 'Icon 2', svg: testSvg },
      });

      const response = await apiRequest<{ icons: CustomIcon[] }>({
        method: 'GET',
        path: `/api/budgets/${budgetId}/custom-icons`,
        user: testUser,
      });

      expect(response.status).toBe(200);
      expect(response.data.icons).toBeArray();
      expect(response.data.icons.length).toBe(2);
    });

    it('should return empty array for budget with no icons', async () => {
      const response = await apiRequest<{ icons: CustomIcon[] }>({
        method: 'GET',
        path: `/api/budgets/${budgetId}/custom-icons`,
        user: testUser,
      });

      expect(response.status).toBe(200);
      expect(response.data.icons).toBeArray();
      expect(response.data.icons.length).toBe(0);
    });

    it('should require budget access', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}/custom-icons`,
        user: testUser2, // Not shared with this user
      });

      expect(response.status).toBe(403);
    });

    it('should allow shared users to view icons', async () => {
      // Create icon in shared budget
      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${sharedBudgetId}/custom-icons`,
        user: testUser,
        body: { nm: 'Shared Icon', svg: testSvg },
      });

      // testUser2 (editor) should be able to view
      const response = await apiRequest<{ icons: CustomIcon[] }>({
        method: 'GET',
        path: `/api/budgets/${sharedBudgetId}/custom-icons`,
        user: testUser2,
      });

      expect(response.status).toBe(200);
      expect(response.data.icons.length).toBe(1);
    });
  });

  describe('GET /api/budgets/:budgetId/custom-icons/:key', () => {
    it('should return specific icon by key', async () => {
      // Create an icon
      const createRes = await apiRequest<CustomIcon>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/custom-icons`,
        user: testUser,
        body: { nm: 'Specific Icon', svg: testSvg, key: 'specific-icon' },
      });

      expect(createRes.status).toBe(201);

      const response = await apiRequest<CustomIcon>({
        method: 'GET',
        path: `/api/budgets/${budgetId}/custom-icons/${createRes.data.key}`,
        user: testUser,
      });

      expect(response.status).toBe(200);
      expect(response.data.key).toBe(createRes.data.key);
      expect(response.data.nm).toBe('Specific Icon');
    });

    it('should return 404 for non-existent key', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}/custom-icons/non-existent-key`,
        user: testUser,
      });

      expect(response.status).toBe(404);
    });
  });

  describe('POST /api/budgets/:budgetId/custom-icons', () => {
    it('should create custom icon with svg data', async () => {
      const response = await apiRequest<CustomIcon>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/custom-icons`,
        user: testUser,
        body: {
          nm: 'My Custom Icon',
          svg: testSvg,
        },
      });

      expect(response.status).toBe(201);
      expect(response.data.id).toBeDefined();
      expect(response.data.key).toBeDefined();
      expect(response.data.nm).toBe('My Custom Icon');
    });

    it('should auto-generate key from name if not provided', async () => {
      const response = await apiRequest<CustomIcon>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/custom-icons`,
        user: testUser,
        body: {
          nm: 'Auto Key Icon',
          svg: testSvg,
        },
      });

      expect(response.status).toBe(201);
      expect(response.data.key).toBeDefined();
      // Key should be derived from name (kebab-case)
      expect(response.data.key).toMatch(/^auto-key-icon/);
    });

    it('should generate unique key if duplicate exists', async () => {
      // Create first icon with specific key
      const first = await apiRequest<CustomIcon>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/custom-icons`,
        user: testUser,
        body: { nm: 'Duplicate Key', svg: testSvg, key: 'my-key' },
      });

      expect(first.status).toBe(201);
      expect(first.data.key).toBe('my-key');

      // Create second icon with same key - should get unique key
      const second = await apiRequest<CustomIcon>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/custom-icons`,
        user: testUser,
        body: { nm: 'Duplicate Key 2', svg: testSvg, key: 'my-key' },
      });

      expect(second.status).toBe(201);
      expect(second.data.key).not.toBe('my-key'); // Should be different
    });

    it('should require edit permission', async () => {
      // Share budget with testUser2 as viewer
      const viewerBudget = await apiRequest<{ id: string }>({
        method: 'POST',
        path: '/api/budgets',
        user: testUser,
        body: { nm: 'Viewer Budget' },
      });

      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${viewerBudget.data.id}/share`,
        user: testUser,
        body: { email: testUser2.email, permission: 'view' },
      });

      // Viewer should not be able to create icons
      const response = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${viewerBudget.data.id}/custom-icons`,
        user: testUser2,
        body: { nm: 'Viewer Icon', svg: testSvg },
      });

      expect(response.status).toBe(403);
    });

    it('should allow editor to create icons', async () => {
      const response = await apiRequest<CustomIcon>({
        method: 'POST',
        path: `/api/budgets/${sharedBudgetId}/custom-icons`,
        user: testUser2, // Editor
        body: { nm: 'Editor Icon', svg: testSvg },
      });

      expect(response.status).toBe(201);
      expect(response.data.nm).toBe('Editor Icon');
    });

    it('should validate input', async () => {
      const response = await apiRequest<{ error: string }>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/custom-icons`,
        user: testUser,
        body: {
          // Missing required 'nm' field
          svg: testSvg,
        },
      });

      expect(response.status).toBe(400);
    });
  });

  describe('PUT /api/budgets/:budgetId/custom-icons/:id', () => {
    let iconId: string;

    beforeEach(async () => {
      const createRes = await apiRequest<CustomIcon>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/custom-icons`,
        user: testUser,
        body: { nm: 'Update Test Icon', svg: testSvg },
      });
      iconId = createRes.data.id;
    });

    it('should update icon name', async () => {
      const response = await apiRequest<CustomIcon>({
        method: 'PUT',
        path: `/api/budgets/${budgetId}/custom-icons/${iconId}`,
        user: testUser,
        body: { nm: 'Updated Name' },
      });

      expect(response.status).toBe(200);
      expect(response.data.nm).toBe('Updated Name');
    });

    it('should update icon svg', async () => {
      const newSvg = '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16"/></svg>';

      const response = await apiRequest<CustomIcon>({
        method: 'PUT',
        path: `/api/budgets/${budgetId}/custom-icons/${iconId}`,
        user: testUser,
        body: { svg: newSvg },
      });

      expect(response.status).toBe(200);
      expect(response.data.svg).toBe(newSvg);
    });

    it('should return 404 for non-existent icon', async () => {
      const response = await apiRequest({
        method: 'PUT',
        path: `/api/budgets/${budgetId}/custom-icons/00000000-0000-0000-0000-000000000000`,
        user: testUser,
        body: { nm: 'Updated' },
      });

      expect(response.status).toBe(404);
    });

    it('should require edit permission', async () => {
      // Create icon in viewer budget
      const viewerBudget = await apiRequest<{ id: string }>({
        method: 'POST',
        path: '/api/budgets',
        user: testUser,
        body: { nm: 'Viewer Update Budget' },
      });

      const icon = await apiRequest<CustomIcon>({
        method: 'POST',
        path: `/api/budgets/${viewerBudget.data.id}/custom-icons`,
        user: testUser,
        body: { nm: 'To Update', svg: testSvg },
      });

      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${viewerBudget.data.id}/share`,
        user: testUser,
        body: { email: testUser2.email, permission: 'view' },
      });

      // Viewer should not be able to update
      const response = await apiRequest({
        method: 'PUT',
        path: `/api/budgets/${viewerBudget.data.id}/custom-icons/${icon.data.id}`,
        user: testUser2,
        body: { nm: 'Hacked Name' },
      });

      expect(response.status).toBe(403);
    });
  });

  describe('DELETE /api/budgets/:budgetId/custom-icons/:id', () => {
    let iconId: string;

    beforeEach(async () => {
      const createRes = await apiRequest<CustomIcon>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/custom-icons`,
        user: testUser,
        body: { nm: 'Delete Test Icon', svg: testSvg },
      });
      iconId = createRes.data.id;
    });

    it('should delete custom icon', async () => {
      const response = await apiRequest<{ success: boolean }>({
        method: 'DELETE',
        path: `/api/budgets/${budgetId}/custom-icons/${iconId}`,
        user: testUser,
      });

      expect(response.status).toBe(200);
      expect(response.data.success).toBe(true);

      // Verify icon is gone
      const getResponse = await apiRequest<{ icons: CustomIcon[] }>({
        method: 'GET',
        path: `/api/budgets/${budgetId}/custom-icons`,
        user: testUser,
      });

      expect(getResponse.data.icons.length).toBe(0);
    });

    it('should return 404 for non-existent icon', async () => {
      const response = await apiRequest({
        method: 'DELETE',
        path: `/api/budgets/${budgetId}/custom-icons/00000000-0000-0000-0000-000000000000`,
        user: testUser,
      });

      expect(response.status).toBe(404);
    });

    it('should require edit permission', async () => {
      // Create a new budget with viewer permission for this test
      const viewerBudget = await apiRequest<{ id: string }>({
        method: 'POST',
        path: '/api/budgets',
        user: testUser,
        body: { nm: 'Viewer Delete Budget' },
      });

      const viewerIcon = await apiRequest<CustomIcon>({
        method: 'POST',
        path: `/api/budgets/${viewerBudget.data.id}/custom-icons`,
        user: testUser,
        body: { nm: 'Viewer Delete Icon', svg: testSvg },
      });

      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${viewerBudget.data.id}/share`,
        user: testUser,
        body: { email: testUser2.email, permission: 'view' },
      });

      const response = await apiRequest({
        method: 'DELETE',
        path: `/api/budgets/${viewerBudget.data.id}/custom-icons/${viewerIcon.data.id}`,
        user: testUser2,
      });

      expect(response.status).toBe(403);
    });
  });

  describe('GET /api/budgets/:budgetId/custom-icons-limit', () => {
    it('should return icon limit info', async () => {
      const response = await apiRequest<{
        current: number;
        limit: number;
        remaining: number;
        isPremium: boolean;
      }>({
        method: 'GET',
        path: `/api/budgets/${budgetId}/custom-icons-limit`,
        user: testUser,
      });

      expect(response.status).toBe(200);
      expect(response.data.current).toBeDefined();
      expect(response.data.limit).toBeDefined();
      expect(response.data.remaining).toBeDefined();
      expect(typeof response.data.isPremium).toBe('boolean');
    });

    it('should update current count after creating icons', async () => {
      // Get initial count
      const before = await apiRequest<{ current: number }>({
        method: 'GET',
        path: `/api/budgets/${budgetId}/custom-icons-limit`,
        user: testUser,
      });

      // Create an icon
      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/custom-icons`,
        user: testUser,
        body: { nm: 'Count Test Icon', svg: testSvg },
      });

      // Get new count
      const after = await apiRequest<{ current: number }>({
        method: 'GET',
        path: `/api/budgets/${budgetId}/custom-icons-limit`,
        user: testUser,
      });

      expect(after.data.current).toBe(before.data.current + 1);
    });
  });

  describe('Access Control', () => {
    it('should not allow outsiders to view icons', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}/custom-icons`,
        user: testUser2, // Not shared
      });

      expect(response.status).toBe(403);
    });

    it('should require authentication', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}/custom-icons`,
      });

      expect(response.status).toBe(401);
    });
  });

  console.log('\n========================================');
  console.log('Custom Icons Tests Complete');
  console.log('========================================\n');
});
