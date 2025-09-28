#!/usr/bin/env bun
/* global fetch */
/* eslint-disable @typescript-eslint/no-unused-vars */

/**
 * REAL Integration Test with Firebase Emulator
 *
 * This test:
 * 1. Uses real Firebase emulator tokens
 * 2. Creates a fresh test database
 * 3. Tests the complete API flow
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import type { Budget, Account } from '@my-eb-app/shared';

const BASE_URL = 'http://localhost:3456'; // Test server port
const AUTH_EMULATOR_HOST = 'localhost:9099';

interface TestUser {
  email: string;
  password: string;
  uid?: string;
  idToken?: string;
}

// Create a user in Firebase emulator
async function createEmulatorUser(email: string, password: string): Promise<TestUser> {
  const url = `http://${AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-api-key`;

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email,
      password,
      returnSecureToken: true
    })
  });

  if (!response.ok) {
    throw new Error(`Failed to create user: ${response.statusText}`);
  }

  const data = await response.json() as { localId: string; idToken: string };
  return {
    email,
    password,
    uid: data.localId,
    idToken: data.idToken
  };
}

// Sign in to get fresh token
async function signIn(email: string, password: string): Promise<string> {
  const url = `http://${AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key`;

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email,
      password,
      returnSecureToken: true
    })
  });

  if (!response.ok) {
    throw new Error(`Failed to sign in: ${response.statusText}`);
  }

  const data = await response.json() as { idToken: string };
  return data.idToken;
}

// API call helper
async function apiRequest<T = unknown>(options: {
  method: string;
  path: string;
  token?: string;
  body?: unknown;
  expectedStatus?: number;
}): Promise<{ status: number; data: T }> {
  const response = await fetch(`${BASE_URL}${options.path}`, {
    method: options.method,
    headers: {
      'Content-Type': 'application/json',
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  let data;
  try {
    data = await response.json();
  } catch {
    data = await response.text();
  }

  if (options.expectedStatus !== undefined && response.status !== options.expectedStatus) {
    console.error(`Expected status ${options.expectedStatus} but got ${response.status}`);
    console.error('Response:', data);
  }

  return { status: response.status, data: data as T };
}

describe('Firebase Emulator Integration Tests', () => {
  let user1: TestUser;
  let user2: TestUser;
  let budgetId: string;

  beforeAll(async () => {
    console.log('\n🚀 Setting up Firebase Emulator Integration Tests\n');

    // Create test users in Firebase emulator
    console.log('Creating test users in Firebase emulator...');
    user1 = await createEmulatorUser('test1@example.com', 'password123');
    user2 = await createEmulatorUser('test2@example.com', 'password456');

    console.log(`✅ User 1 created: ${user1.email} (UID: ${user1.uid})`);
    console.log(`✅ User 2 created: ${user2.email} (UID: ${user2.uid})\n`);
  });

  describe('Authentication', () => {
    it('should reject unauthenticated requests', async () => {
      const response = await apiRequest<{ error: string }>({
        method: 'GET',
        path: '/api/budgets',
        expectedStatus: 401
      });

      expect(response.status).toBe(401);
      expect(response.data.error).toBe('Authentication required');
    });

    it('should accept valid Firebase emulator tokens', async () => {
      const response = await apiRequest<{ budgets: unknown[] }>({
        method: 'GET',
        path: '/api/budgets',
        token: user1.idToken,
        expectedStatus: 200
      });

      expect(response.status).toBe(200);
      expect(response.data).toHaveProperty('budgets');
    });
  });

  describe('Budget Operations', () => {
    it('should create a budget', async () => {
      const response = await apiRequest<{ id: string; nm: string }>({
        method: 'POST',
        path: '/api/budgets',
        token: user1.idToken,
        body: {
          nm: 'Test Budget',
          curr: 'USD'
        },
        expectedStatus: 201
      });

      expect(response.status).toBe(201);
      expect(response.data).toHaveProperty('id');
      expect(response.data.nm).toBe('Test Budget');

      budgetId = response.data.id;
      console.log(`✅ Created budget: ${budgetId}`);
    });

    it('should retrieve the budget', async () => {
      const response = await apiRequest<{ id: string; nm: string }>({
        method: 'GET',
        path: `/api/budgets/${budgetId}`,
        token: user1.idToken,
        expectedStatus: 200
      });

      expect(response.status).toBe(200);
      expect(response.data.id).toBe(budgetId);
      expect(response.data.nm).toBe('Test Budget');
    });

    it('should update the budget', async () => {
      const response = await apiRequest<{ nm: string }>({
        method: 'PATCH',
        path: `/api/budgets/${budgetId}`,
        token: user1.idToken,
        body: {
          nm: 'Updated Budget Name'
        },
        expectedStatus: 200
      });

      expect(response.status).toBe(200);
      expect(response.data.nm).toBe('Updated Budget Name');
    });

    it('should list user budgets', async () => {
      const response = await apiRequest<{ budgets: Array<{ id: string }> }>({
        method: 'GET',
        path: '/api/budgets',
        token: user1.idToken,
        expectedStatus: 200
      });

      expect(response.status).toBe(200);
      expect(response.data.budgets).toBeArray();
      expect(response.data.budgets.length).toBeGreaterThan(0);
      expect(response.data.budgets[0].id).toBe(budgetId);
    });
  });

  describe('User Isolation', () => {
    it('should prevent user2 from accessing user1 budget', async () => {
      const response = await apiRequest<unknown>({
        method: 'GET',
        path: `/api/budgets/${budgetId}`,
        token: user2.idToken,
        expectedStatus: 403
      });

      expect(response.status).toBe(403);
    });

    it('should prevent user2 from updating user1 budget', async () => {
      const response = await apiRequest<unknown>({
        method: 'PATCH',
        path: `/api/budgets/${budgetId}`,
        token: user2.idToken,
        body: { nm: 'Hacked!' },
        expectedStatus: 403
      });

      expect(response.status).toBe(403);
    });

    it('should show empty budgets for user2', async () => {
      const response = await apiRequest<{ budgets: Array<unknown> }>({
        method: 'GET',
        path: '/api/budgets',
        token: user2.idToken,
        expectedStatus: 200
      });

      expect(response.status).toBe(200);
      expect(response.data.budgets).toBeArray();
      expect(response.data.budgets.length).toBe(0);
    });
  });

  describe('Validation', () => {
    it('should reject invalid budget data', async () => {
      const response = await apiRequest<unknown>({
        method: 'POST',
        path: '/api/budgets',
        token: user1.idToken,
        body: {
          // Missing required 'nm' field
          curr: 'USD'
        },
        expectedStatus: 400
      });

      expect(response.status).toBe(400);
    });

    it('should reject invalid data types', async () => {
      const response = await apiRequest<unknown>({
        method: 'POST',
        path: '/api/budgets',
        token: user1.idToken,
        body: {
          nm: 123, // Should be string
          curr: 'USD'
        },
        expectedStatus: 400
      });

      expect(response.status).toBe(400);
    });
  });

  describe('Account Operations', () => {
    let accountId: string;

    it('should create an account', async () => {
      const response = await apiRequest<{ id: string }>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/accounts`,
        token: user1.idToken,
        body: {
          nm: 'Checking',
          tp: 'checking',
          bal: 100000 // $1000
        },
        expectedStatus: 201
      });

      expect(response.status).toBe(201);
      expect(response.data).toHaveProperty('id');
      accountId = response.data.id;
      console.log(`✅ Created account: ${accountId}`);
    });

    it('should update account balance', async () => {
      const response = await apiRequest<{ bal: number }>({
        method: 'PATCH',
        path: `/api/budgets/${budgetId}/accounts/${accountId}`,
        token: user1.idToken,
        body: {
          bal: 150000 // $1500
        },
        expectedStatus: 200
      });

      expect(response.status).toBe(200);
      expect(response.data.bal).toBe(150000);
    });
  });

  console.log('\n✅ All tests use real Firebase emulator tokens!');
});