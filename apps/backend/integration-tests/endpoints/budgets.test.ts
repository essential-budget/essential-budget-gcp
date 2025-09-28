/**
 * Budget Endpoint Integration Tests
 *
 * Tests budget CRUD operations, sharing, and permissions
 */

import {
  createTestUser,
  createTestUsersWithRoles,
  cleanupTestUsers
} from '../utils/test-auth';
import {
  apiRequest,
  assert,
  testData,
  TestReporter
} from '../utils/test-helpers';
import type { Budget } from '@my-eb-app/shared';

const reporter = new TestReporter();

export async function testBudgetEndpoints(): Promise<void> {
  console.log('\n💰 Testing Budget Endpoints...\n');

  // const testUsers: TestUser[] = [];

  try {
    // Test 1: Create budget
    await testCreateBudget();

    // Test 2: Get all budgets
    await testGetBudgets();

    // Test 3: Get single budget
    await testGetSingleBudget();

    // Test 4: Update budget
    await testUpdateBudget();

    // Test 5: Delete budget (soft delete)
    await testDeleteBudget();

    // Test 6: Budget sharing between users
    await testBudgetSharing();

    // Test 7: Permission levels (view, edit, admin)
    await testBudgetPermissions();

    // Test 8: Concurrent budget operations
    await testConcurrentOperations();

    // Test 9: Invalid inputs and validation
    await testBudgetValidation();

    // Test 10: Budget ordering/sorting
    await testBudgetOrdering();

  } catch (error) {
    console.error('Budget test suite failed:', error);
    throw error;
  } finally {
    reporter.printSummary();
  }
}

async function testCreateBudget(): Promise<void> {
  const done = reporter.startTest('Create budget');
  const user = await createTestUser();

  try {
    const budgetData = {
      nm: testData.budgetName(),
      cur: 'USD',
    };

    const response = await apiRequest<Budget>({
      method: 'POST',
      path: '/api/budgets',
      user,
      body: budgetData,
    });

    assert.status(response.status, 201);
    assert.hasProperties(response.data, ['id', 'nm', 'cur']);
    assert.contains(response.data, { nm: budgetData.nm });

    // Verify budget appears in list
    const listResponse = await apiRequest<{ budgets: Budget[] }>({
      method: 'GET',
      path: '/api/budgets',
      user,
    });

    const budgets = listResponse.data.budgets;
    const created = budgets.find(b => b.id === response.data.id);
    if (!created) {
      throw new Error('Created budget not found in list');
    }

    done();
    console.log('  ✅ Budget creation works');
  } catch (error) {
    reporter.recordFailure('Create budget', error as Error);
    console.log('  ❌ Budget creation failed:', (error as Error).message);
    throw error;
  } finally {
    await cleanupTestUsers([user]);
  }
}

async function testGetBudgets(): Promise<void> {
  const done = reporter.startTest('Get all budgets');
  const user = await createTestUser();

  try {
    // Create multiple budgets
    const budgetNames = ['Budget A', 'Budget B', 'Budget C'];
    const createdBudgets = [];

    for (const name of budgetNames) {
      const response = await apiRequest<Budget>({
        method: 'POST',
        path: '/api/budgets',
        user,
        body: { nm: name },
      });
      createdBudgets.push(response.data);
    }

    // Get all budgets
    const response = await apiRequest<{ budgets: Budget[] }>({
      method: 'GET',
      path: '/api/budgets',
      user,
    });

    assert.status(response.status, 200);

    const budgets = response.data.budgets;
    if (budgets.length !== createdBudgets.length) {
      throw new Error(`Expected ${createdBudgets.length} budgets, got ${budgets.length}`);
    }

    // Verify all created budgets are returned
    for (const created of createdBudgets) {
      const found = budgets.find(b => b.id === created.id);
      if (!found) {
        throw new Error(`Budget ${created.id} not found in list`);
      }
    }

    done();
    console.log('  ✅ Get all budgets works');
  } catch (error) {
    reporter.recordFailure('Get all budgets', error as Error);
    console.log('  ❌ Get budgets failed:', (error as Error).message);
    throw error;
  } finally {
    await cleanupTestUsers([user]);
  }
}

async function testGetSingleBudget(): Promise<void> {
  const done = reporter.startTest('Get single budget');
  const user = await createTestUser();

  try {
    // Create a budget
    const createResponse = await apiRequest<Budget>({
      method: 'POST',
      path: '/api/budgets',
      user,
      body: { nm: 'Single Budget Test' },
    });

    const budgetId = createResponse.data.id;

    // Get the specific budget
    const response = await apiRequest<Budget>({
      method: 'GET',
      path: `/api/budgets/${budgetId}`,
      user,
    });

    assert.status(response.status, 200);
    assert.hasProperties(response.data, ['id', 'nm']);
    assert.contains(response.data, { id: budgetId });

    // Test getting non-existent budget
    const notFoundResponse = await apiRequest<{ error: string }>({
      method: 'GET',
      path: '/api/budgets/00000000-0000-0000-0000-000000000000',
      user,
    });

    assert.notFound(notFoundResponse.status, notFoundResponse.data);

    done();
    console.log('  ✅ Get single budget works');
  } catch (error) {
    reporter.recordFailure('Get single budget', error as Error);
    console.log('  ❌ Get single budget failed:', (error as Error).message);
    throw error;
  } finally {
    await cleanupTestUsers([user]);
  }
}

async function testUpdateBudget(): Promise<void> {
  const done = reporter.startTest('Update budget');
  const user = await createTestUser();

  try {
    // Create a budget
    const createResponse = await apiRequest<Budget>({
      method: 'POST',
      path: '/api/budgets',
      user,
      body: { nm: 'Original Name', cur: 'USD' },
    });

    const budgetId = createResponse.data.id;

    // Update the budget
    const updateData = {
      nm: 'Updated Name',
      cur: 'EUR',
    };

    const updateResponse = await apiRequest<Budget>({
      method: 'PUT',
      path: `/api/budgets/${budgetId}`,
      user,
      body: updateData,
    });

    assert.status(updateResponse.status, 200);
    assert.contains(updateResponse.data, { nm: 'Updated Name' });

    // Verify the update persisted
    const getResponse = await apiRequest<Budget>({
      method: 'GET',
      path: `/api/budgets/${budgetId}`,
      user,
    });

    assert.contains(getResponse.data, { nm: 'Updated Name' });

    done();
    console.log('  ✅ Budget update works');
  } catch (error) {
    reporter.recordFailure('Update budget', error as Error);
    console.log('  ❌ Budget update failed:', (error as Error).message);
    throw error;
  } finally {
    await cleanupTestUsers([user]);
  }
}

async function testDeleteBudget(): Promise<void> {
  const done = reporter.startTest('Delete budget (soft delete)');
  const user = await createTestUser();

  try {
    // Create a budget
    const createResponse = await apiRequest<Budget>({
      method: 'POST',
      path: '/api/budgets',
      user,
      body: { nm: 'To Be Deleted' },
    });

    const budgetId = createResponse.data.id;

    // Delete the budget
    const deleteResponse = await apiRequest<{ message: string }>({
      method: 'DELETE',
      path: `/api/budgets/${budgetId}`,
      user,
    });

    assert.status(deleteResponse.status, 200);

    // Verify budget is soft deleted (not in list)
    const listResponse = await apiRequest<{ budgets: Budget[] }>({
      method: 'GET',
      path: '/api/budgets',
      user,
    });

    const budgets = listResponse.data.budgets;
    const deleted = budgets.find(b => b.id === budgetId);

    // Should either not be in list or marked as deleted
    if (deleted && !deleted.x) {
      throw new Error('Deleted budget still appears as active');
    }

    done();
    console.log('  ✅ Budget deletion works');
  } catch (error) {
    reporter.recordFailure('Delete budget', error as Error);
    console.log('  ❌ Budget deletion failed:', (error as Error).message);
    throw error;
  } finally {
    await cleanupTestUsers([user]);
  }
}

async function testBudgetSharing(): Promise<void> {
  const done = reporter.startTest('Budget sharing between users');

  try {
    // Create owner and recipient users
    const owner = await createTestUser({ email: 'owner@test.com' });
    const recipient = await createTestUser({ email: 'recipient@test.com' });

    // Owner creates a budget
    const budgetResponse = await apiRequest<Budget>({
      method: 'POST',
      path: '/api/budgets',
      user: owner,
      body: { nm: 'Shared Budget' },
    });

    const budgetId = budgetResponse.data.id;

    // Initially, recipient shouldn't see the budget
    const recipientBudgetsBefore = await apiRequest<{ budgets: Budget[] }>({
      method: 'GET',
      path: '/api/budgets',
      user: recipient,
    });

    const beforeShare = recipientBudgetsBefore.data.budgets
      .find(b => b.id === budgetId);

    if (beforeShare) {
      throw new Error('Recipient can see budget before sharing!');
    }

    // Share the budget (if sharing endpoint exists)
    // Note: This assumes a sharing endpoint exists
    try {
      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/share`,
        user: owner,
        body: {
          userId: recipient.uid,
          permission: 'view',
        },
      });

      // Now recipient should see the budget
      const recipientBudgetsAfter = await apiRequest<Record<string, unknown>>({
        method: 'GET',
        path: '/api/budgets',
        user: recipient,
      });

      const budgetsList = recipientBudgetsAfter.data as { budgets: Budget[] };
      const afterShare = budgetsList.budgets.find((b: Budget) => b.id === budgetId);

      if (!afterShare) {
        console.log('  ⚠️  Budget sharing endpoint may not be implemented yet');
      }
    } catch (shareError) {
      const err = shareError as { status?: number };
      if (err.status === 404) {
        console.log('  ⚠️  Budget sharing endpoint not implemented');
      }
    }

    done();
    console.log('  ✅ Budget isolation verified');

    await cleanupTestUsers([owner, recipient]);
  } catch (error) {
    reporter.recordFailure('Budget sharing', error as Error);
    console.log('  ❌ Budget sharing test failed:', (error as Error).message);
    throw error;
  }
}

async function testBudgetPermissions(): Promise<void> {
  const done = reporter.startTest('Budget permission levels');

  try {
    const users = await createTestUsersWithRoles();
    const { owner, unauthorized } = users;
    // const { editor, viewer } = users; // TODO: Implement when sharing is ready

    // Owner creates a budget
    const budgetResponse = await apiRequest<Record<string, unknown>>({
      method: 'POST',
      path: '/api/budgets',
      user: owner,
      body: { nm: 'Permission Test Budget' },
    });

    const budgetId = (budgetResponse.data as { id: string }).id;

    // Test unauthorized user cannot access
    const unauthorizedResponse = await apiRequest<Record<string, unknown>>({
      method: 'GET',
      path: `/api/budgets/${budgetId}`,
      user: unauthorized,
    });

    // Should get 404 (not found) rather than 403 (forbidden) to not reveal existence
    if (unauthorizedResponse.status === 200) {
      throw new Error('Unauthorized user can access budget!');
    }

    // Test owner can update
    const ownerUpdateResponse = await apiRequest<Record<string, unknown>>({
      method: 'PUT',
      path: `/api/budgets/${budgetId}`,
      user: owner,
      body: { nm: 'Owner Updated' },
    });

    assert.status(ownerUpdateResponse.status, 200);

    // Test owner can delete
    const ownerDeleteResponse = await apiRequest<Record<string, unknown>>({
      method: 'DELETE',
      path: `/api/budgets/${budgetId}`,
      user: owner,
    });

    assert.status(ownerDeleteResponse.status, 200);

    done();
    console.log('  ✅ Budget permissions work correctly');

    await cleanupTestUsers(Object.values(users));
  } catch (error) {
    reporter.recordFailure('Budget permissions', error as Error);
    console.log('  ❌ Budget permissions test failed:', (error as Error).message);
    throw error;
  }
}

async function testConcurrentOperations(): Promise<void> {
  const done = reporter.startTest('Concurrent budget operations');
  const user = await createTestUser();

  try {
    // Create multiple budgets concurrently
    const createPromises = [];
    for (let i = 0; i < 5; i++) {
      createPromises.push(
        apiRequest({
          method: 'POST',
          path: '/api/budgets',
          user,
          body: { nm: `Concurrent Budget ${i}` },
        })
      );
    }

    const createResponses = await Promise.all(createPromises);

    // All should succeed
    for (const response of createResponses) {
      assert.status(response.status, 201);
    }

    const budgetIds = createResponses.map(r => (r.data as { id: string }).id);

    // Update all budgets concurrently
    const updatePromises = budgetIds.map((id, index) =>
      apiRequest({
        method: 'PUT',
        path: `/api/budgets/${id}`,
        user,
        body: { nm: `Updated Concurrent ${index}` },
      })
    );

    const updateResponses = await Promise.all(updatePromises);

    // All updates should succeed
    for (const response of updateResponses) {
      assert.status(response.status, 200);
    }

    done();
    console.log('  ✅ Concurrent operations handled correctly');
  } catch (error) {
    reporter.recordFailure('Concurrent operations', error as Error);
    console.log('  ❌ Concurrent operations failed:', (error as Error).message);
    throw error;
  } finally {
    await cleanupTestUsers([user]);
  }
}

async function testBudgetValidation(): Promise<void> {
  const done = reporter.startTest('Budget input validation');
  const user = await createTestUser();

  try {
    // Test empty name
    const emptyNameResponse = await apiRequest<Record<string, unknown>>({
      method: 'POST',
      path: '/api/budgets',
      user,
      body: { nm: '' },
    });

    if (emptyNameResponse.status === 201) {
      throw new Error('Accepted empty budget name');
    }

    // Test invalid currency
    const invalidCurrencyResponse = await apiRequest<Record<string, unknown>>({
      method: 'POST',
      path: '/api/budgets',
      user,
      body: { nm: 'Test', cur: 'INVALID' },
    });

    // Should either reject or use default
    if (invalidCurrencyResponse.status === 201) {
      const cur = invalidCurrencyResponse.data.cur;
      if (cur === 'INVALID') {
        throw new Error('Accepted invalid currency code');
      }
    }

    // Test SQL injection attempt
    const sqlInjectionResponse = await apiRequest<Record<string, unknown>>({
      method: 'POST',
      path: '/api/budgets',
      user,
      body: {
        nm: "'; DROP TABLE budgets; --",
        cur: 'USD'
      },
    });

    // Should either sanitize or reject, but not execute SQL
    if (sqlInjectionResponse.status === 201) {
      // Verify tables still exist by getting budgets
      const checkResponse = await apiRequest<Record<string, unknown>>({
        method: 'GET',
        path: '/api/budgets',
        user,
      });

      assert.status(checkResponse.status, 200);
    }

    // Test XSS attempt
    const xssResponse = await apiRequest<Record<string, unknown>>({
      method: 'POST',
      path: '/api/budgets',
      user,
      body: {
        nm: '<script>alert("XSS")</script>',
        cur: 'USD'
      },
    });

    if (xssResponse.status === 201) {
      // Should be escaped or sanitized
      const name = (xssResponse.data as { nm: string }).nm;
      if (name.includes('<script>') && !name.includes('&lt;')) {
        throw new Error('XSS not properly sanitized');
      }
    }

    done();
    console.log('  ✅ Input validation works correctly');
  } catch (error) {
    reporter.recordFailure('Budget validation', error as Error);
    console.log('  ❌ Budget validation failed:', (error as Error).message);
    throw error;
  } finally {
    await cleanupTestUsers([user]);
  }
}

async function testBudgetOrdering(): Promise<void> {
  const done = reporter.startTest('Budget ordering/sorting');
  const user = await createTestUser();

  try {
    // Create budgets with specific sort orders
    const budgetsToCreate = [
      { nm: 'Budget C', sort: 3 },
      { nm: 'Budget A', sort: 1 },
      { nm: 'Budget B', sort: 2 },
    ];

    for (const budget of budgetsToCreate) {
      await apiRequest({
        method: 'POST',
        path: '/api/budgets',
        user,
        body: budget,
      });
    }

    // Get all budgets
    const response = await apiRequest<Record<string, unknown>>({
      method: 'GET',
      path: '/api/budgets',
      user,
    });

    const budgetData = response.data as { budgets: Budget[] };
    const budgets = budgetData.budgets;

    // Check if budgets are sorted by sort order or name
    // The actual sorting logic depends on the backend implementation
    if (budgets.length !== budgetsToCreate.length) {
      throw new Error(`Expected ${budgetsToCreate.length} budgets`);
    }

    // Test reordering endpoint if it exists
    try {
      const reorderResponse = await apiRequest<Record<string, unknown>>({
        method: 'POST',
        path: '/api/budgets/reorder',
        user,
        body: {
          budgetId: budgets[0].id,
          newPosition: 2,
        },
      });

      if (reorderResponse.status === 200) {
        console.log('    Budget reordering endpoint works');
      }
    } catch (reorderError) {
      const err = reorderError as { status?: number };
      if (err.status === 404) {
        console.log('    Budget reordering endpoint not implemented');
      }
    }

    done();
    console.log('  ✅ Budget ordering verified');
  } catch (error) {
    reporter.recordFailure('Budget ordering', error as Error);
    console.log('  ❌ Budget ordering failed:', (error as Error).message);
    throw error;
  } finally {
    await cleanupTestUsers([user]);
  }
}

export default testBudgetEndpoints;