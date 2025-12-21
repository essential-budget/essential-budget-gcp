/* global fetch, Headers, RequestInit */
/**
 * Integration Test Helpers
 *
 * Common utilities for API integration testing
 */

import { TestUser } from './test-auth';
import type {
  Budget,
  Category,
  Item,
  Account,
  Schedule
} from '@my-eb-app/shared';

/**
 * Set username for a test user
 *
 * Required before the user can share budgets (business rule: username required for sharing).
 * This calls the real API endpoint but moderation will auto-approve in test environment
 * when Google Cloud credentials are not available.
 */
export async function setUsernameForTestUser(
  user: TestUser,
  username?: string
): Promise<boolean> {
  // Generate a unique username if not provided
  // Format: alphanumeric with hyphens only, start/end with letter or number
  const timestamp = Date.now().toString(36);
  const finalUsername = username || `u${user.uid.slice(-6)}-${timestamp}`;

  // First ensure the user exists in PostgreSQL by logging in
  await apiRequest({
    method: 'POST',
    path: '/api/users/login',
    user,
    headers: { 'X-Client-Region': 'US' },
    testName: 'user-login-for-username',
  });

  const response = await apiRequest<{ success?: boolean; error?: string }>({
    method: 'PUT',
    path: '/api/users/username',
    user,
    body: { username: finalUsername },
    testName: 'set-username',
  });

  if (response.status !== 200) {
    console.error(`Failed to set username for ${user.email}: ${response.status}`, response.data);
  }

  return response.status === 200;
}

/**
 * Accept a pending budget invite for a test user
 *
 * Must be called after the budget is shared with the user.
 * Returns true if successful, false otherwise.
 */
export async function acceptBudgetInvite(
  user: TestUser,
  budgetId: string
): Promise<boolean> {
  // Get pending invites for this user
  const invitesResponse = await apiRequest<{ invites: Array<{ inviteId: string; budgetId: string }> }>({
    method: 'GET',
    path: '/api/invites',
    user,
    testName: 'get-pending-invites',
  });

  if (invitesResponse.status !== 200) {
    console.error(`Failed to get pending invites: ${invitesResponse.status}`);
    return false;
  }

  // Find the invite for this budget
  const invite = invitesResponse.data.invites?.find(inv => inv.budgetId === budgetId);
  if (!invite) {
    console.error(`No pending invite found for budget ${budgetId}`);
    return false;
  }

  // Accept the invite
  const acceptResponse = await apiRequest<{ success?: boolean; error?: string }>({
    method: 'POST',
    path: `/api/invites/${invite.inviteId}/respond`,
    user,
    body: { action: 'accept' },
    testName: 'accept-invite',
  });

  if (acceptResponse.status !== 200) {
    console.error(`Failed to accept invite: ${acceptResponse.status}`, acceptResponse.data);
    return false;
  }

  return true;
}

import type {
  CreateCategory,
  CreateItem,
  CreateAccount
} from '@my-eb-app/shared/schemas/budget-tracker';

export const TEST_BASE_URL = process.env.API_URL || `http://localhost:${process.env.TEST_PORT || process.env.PORT || 3456}`;

/**
 * Generate a correlation ID for test requests
 */
function generateTestCorrelationId(testName?: string): string {
  const timestamp = Date.now();
  const random = Math.random().toString(36).substring(7);
  const prefix = testName ? testName.replace(/\s+/g, '-').toLowerCase() : 'test';
  return `${prefix}-${timestamp}-${random}`;
}

/**
 * API Request wrapper with better error handling
 */
export async function apiRequest<T = unknown>(options: {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  body?: unknown;
  headers?: Record<string, string>;
  user?: TestUser;
  correlationId?: string;
  testName?: string;
}): Promise<{
  status: number;
  data: T;
  headers: Headers;
  correlationId: string;
}> {
  const url = `${TEST_BASE_URL}${options.path}`;

  // Generate or use provided correlation ID
  const correlationId = options.correlationId || generateTestCorrelationId(options.testName);

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Correlation-Id': correlationId,
    ...options.headers,
  };

  if (options.user) {
    headers['Authorization'] = `Bearer ${options.user.token}`;
  }

  const requestInit: RequestInit = {
    method: options.method,
    headers,
  };

  if (options.body && options.method !== 'GET') {
    requestInit.body = JSON.stringify(options.body);
  }

  const response = await fetch(url, requestInit);

  let data: unknown;
  const contentType = response.headers.get('content-type');

  if (contentType?.includes('application/json')) {
    data = await response.json();
  } else {
    // Default to text for all other content types (including errors without content-type)
    // This ensures error messages are readable instead of returning [object Blob]
    data = await response.text();
  }

  // Get the correlation ID from response headers
  const responseCorrelationId = response.headers.get('x-correlation-id');

  return {
    status: response.status,
    data: data as T,
    headers: response.headers,
    correlationId: responseCorrelationId || correlationId,
  };
}

/**
 * Assert helpers for common test scenarios
 */
export const assert = {
  /**
   * Assert response status
   */
  status(actual: number, expected: number, message?: string) {
    if (actual !== expected) {
      throw new Error(
        message || `Expected status ${expected}, got ${actual}`
      );
    }
  },

  /**
   * Assert response contains expected data
   */
  contains(data: unknown, expected: unknown, message?: string) {
    const dataStr = JSON.stringify(data);
    const expectedStr = JSON.stringify(expected);

    if (!dataStr.includes(expectedStr)) {
      throw new Error(
        message || `Data does not contain expected value.\nData: ${dataStr}\nExpected: ${expectedStr}`
      );
    }
  },

  /**
   * Assert object has expected properties
   */
  hasProperties(obj: unknown, properties: string[], message?: string) {
    const record = obj as Record<string, unknown>;
    for (const prop of properties) {
      if (!(prop in record)) {
        throw new Error(
          message || `Object missing property: ${prop}`
        );
      }
    }
  },

  /**
   * Assert arrays are equal (ignoring order)
   */
  arrayEquals(actual: unknown[], expected: unknown[], message?: string) {
    if (actual.length !== expected.length) {
      throw new Error(
        message || `Array length mismatch. Expected ${expected.length}, got ${actual.length}`
      );
    }

    const sortedActual = [...actual].sort();
    const sortedExpected = [...expected].sort();

    for (let i = 0; i < sortedActual.length; i++) {
      if (JSON.stringify(sortedActual[i]) !== JSON.stringify(sortedExpected[i])) {
        throw new Error(
          message || `Arrays are not equal at index ${i}`
        );
      }
    }
  },

  /**
   * Assert that an error response has the expected structure
   */
  errorResponse(data: unknown, expectedMessage?: string) {
    const errorData = data as { error?: string };
    if (!errorData.error) {
      throw new Error('Response is not an error response');
    }

    if (expectedMessage && !errorData.error.includes(expectedMessage)) {
      throw new Error(
        `Error message "${errorData.error}" does not contain "${expectedMessage}"`
      );
    }
  },

  /**
   * Assert access denied (403)
   */
  accessDenied(status: number, data: unknown) {
    this.status(status, 403, 'Expected access denied (403)');
    this.errorResponse(data, 'Access denied');
  },

  /**
   * Assert not found (404)
   */
  notFound(status: number, data: unknown) {
    this.status(status, 404, 'Expected not found (404)');
    this.errorResponse(data);
  },

  /**
   * Assert unauthorized (401)
   */
  unauthorized(status: number, data: unknown) {
    this.status(status, 401, 'Expected unauthorized (401)');
    this.errorResponse(data);
  },
};

/**
 * Wait for a condition to be true
 */
export async function waitFor(
  condition: () => Promise<boolean>,
  timeout: number = 5000,
  interval: number = 100
): Promise<void> {
  const start = Date.now();

  while (Date.now() - start < timeout) {
    if (await condition()) {
      return;
    }
    await new Promise(resolve => setTimeout(resolve, interval));
  }

  throw new Error('Timeout waiting for condition');
}

/**
 * Generate test data
 */
export const testData = {
  /**
   * Generate a random budget name
   */
  budgetName(): string {
    return `Test Budget ${Date.now()}`;
  },

  /**
   * Generate a random category
   */
  category(type: 'I' | 'E' = 'E'): Partial<CreateCategory> {
    const timestamp = Date.now();
    return {
      nm: `Category ${timestamp}`,
      typ: type,
      des: `Test category ${timestamp}`,
    };
  },

  /**
   * Generate a random item
   */
  item(): Partial<CreateItem> {
    const timestamp = Date.now();
    return {
      nm: `Item ${timestamp}`,
      des: `Test item ${timestamp}`,
      auto: false,
      sort: 0
    };
  },

  /**
   * Generate a random account
   */
  account(): Partial<CreateAccount> {
    const timestamp = Date.now();
    return {
      nm: `Account ${timestamp}`,
      des: `Test account ${timestamp}`,
      bal: Math.floor(Math.random() * 100000) / 100,
      sort: 0,
    };
  },

  /**
   * Generate a schedule
   */
  schedule(): Partial<Schedule> {
    return {
      amt: Math.floor(Math.random() * 10000) / 100,
      rep: true,
      weekly: false,
      evy: 1,
      beg: new Date(),
      dts: [1, 15],
    };
  },
};

/**
 * Database test utilities
 */
export const db = {
  /**
   * Clear all test data from database (for test users only)
   */
  async clearTestData(testUserIds: string[]): Promise<void> {
    // This would connect directly to test database and clean up
    // For now, we'll rely on the test database being recreated
    console.log(`Would clear data for test users: ${testUserIds.join(', ')}`);
  },

  /**
   * Verify database state
   */
  async verifyDatabaseState(_checks: Array<{
    table: string;
    condition: string;
    expected: number;
  }>): Promise<void> {
    // This would query the test database directly
    // For now, we'll rely on API responses
    console.log('Database state verification not yet implemented');
  },
};

/**
 * Test scenario builders
 */
export const scenarios = {
  /**
   * Create a budget with categories and items
   */
  async createFullBudget(user: TestUser): Promise<{
    budget: Budget;
    categories: Category[];
    items: Item[];
    accounts: Account[];
  }> {
    // Create budget
    const budgetRes = await apiRequest<Budget>({
      method: 'POST',
      path: '/api/budgets',
      user,
      body: { nm: testData.budgetName() },
    });

    const budget = budgetRes.data;

    // Create accounts
    const accounts = [];
    for (let i = 0; i < 2; i++) {
      const accountRes = await apiRequest<Account>({
        method: 'POST',
        path: '/api/accounts',
        user,
        body: { ...testData.account(), bgt: budget.id },
      });
      accounts.push(accountRes.data);
    }

    // Create categories
    const categories = [];
    for (let i = 0; i < 3; i++) {
      const categoryRes = await apiRequest<Category>({
        method: 'POST',
        path: '/api/categories',
        user,
        body: { ...testData.category(), bgt: budget.id },
      });
      categories.push(categoryRes.data);
    }

    // Create items
    const items = [];
    for (let i = 0; i < 5; i++) {
      const itemData = {
        ...testData.item(),
        bgt: budget.id,
        cat: categories[i % categories.length].id,
        act: accounts[i % accounts.length].id,
        sch: [testData.schedule()],
      };

      const itemRes = await apiRequest<Item>({
        method: 'POST',
        path: '/api/items',
        user,
        body: itemData,
      });
      items.push(itemRes.data);
    }

    return { budget, categories, items, accounts };
  },

  /**
   * Share a budget between users
   */
  async shareBudget(owner: TestUser, budgetId: string, shareWith: TestUser, permission: 'view' | 'edit' | 'admin'): Promise<void> {
    await apiRequest({
      method: 'POST',
      path: `/api/budgets/${budgetId}/share`,
      user: owner,
      body: {
        userId: shareWith.uid,
        permission,
      },
    });
  },
};

/**
 * Test result reporter
 */
interface TestResult {
  name: string;
  status: 'passed' | 'failed' | 'skipped';
  duration: number;
  error?: string;
}

export class TestReporter {
  private tests: TestResult[] = [];

  startTest(name: string): () => void {
    const start = Date.now();

    return () => {
      const duration = Date.now() - start;
      this.tests.push({ name, status: 'passed', duration });
    };
  }

  recordFailure(name: string, error: Error): void {
    const existing = this.tests.find(t => t.name === name);
    if (existing) {
      existing.status = 'failed';
      existing.error = error.message;
    } else {
      this.tests.push({
        name,
        status: 'failed',
        duration: 0,
        error: error.message,
      });
    }
  }

  skip(name: string): void {
    this.tests.push({
      name,
      status: 'skipped',
      duration: 0,
    });
  }

  getSummary(): {
    total: number;
    passed: number;
    failed: number;
    skipped: number;
    tests: TestResult[];
  } {
    return {
      total: this.tests.length,
      passed: this.tests.filter(t => t.status === 'passed').length,
      failed: this.tests.filter(t => t.status === 'failed').length,
      skipped: this.tests.filter(t => t.status === 'skipped').length,
      tests: this.tests,
    };
  }

  printSummary(): void {
    const summary = this.getSummary();

    console.log('\n========== Test Results ==========');
    console.log(`Total: ${summary.total}`);
    console.log(`✅ Passed: ${summary.passed}`);
    console.log(`❌ Failed: ${summary.failed}`);
    console.log(`⏭️  Skipped: ${summary.skipped}`);

    if (summary.failed > 0) {
      console.log('\nFailed Tests:');
      this.tests
        .filter(t => t.status === 'failed')
        .forEach(t => {
          console.log(`  ❌ ${t.name}`);
          if (t.error) {
            console.log(`     Error: ${t.error}`);
          }
        });
    }

    console.log('==================================\n');
  }
}

export default {
  apiRequest,
  assert,
  waitFor,
  testData,
  db,
  scenarios,
  TestReporter,
  TEST_BASE_URL,
  setUsernameForTestUser,
  acceptBudgetInvite,
};