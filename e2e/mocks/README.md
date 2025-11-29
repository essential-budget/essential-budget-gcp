# E2E Test Mocks

This directory contains mock responses for AI endpoints used in E2E tests.

## Purpose

E2E tests mock AI endpoints to:
1. **Speed**: Avoid slow AI API calls during testing
2. **Determinism**: Get consistent, predictable responses
3. **Cost**: Avoid AI API costs during test runs
4. **Offline**: Run tests without AI service availability

## Mock Files

### `ai-budget-creation-response.json`
Mock response for the AI-assisted budget creation flow.
- Used when uploading bank statements to create a new budget
- Contains complete budget structure with accounts, categories, and items
- Includes sample schedule configurations

### `ai-reconciliation-response.json`
Mock response for the AI-assisted transaction reconciliation flow.
- Used when matching bank transactions to budget items
- Contains various match types: exact, actual tracking, new suggestions, ignored
- Demonstrates confidence scoring

## Usage in Tests

```typescript
import { test, expect } from '@playwright/test';

test('should create budget with AI', async ({ page }) => {
  // Mock the AI endpoint
  await page.route('**/api/ai/analyze-budget', async (route) => {
    const mockResponse = await import('../mocks/ai-budget-creation-response.json');
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(mockResponse),
    });
  });

  // Now test the AI budget creation flow
  await page.goto('/tracker/budgets');
  await page.getByRole('button', { name: 'Add Budget' }).click();
  await page.getByRole('button', { name: 'AI Assistant' }).click();
  // ...
});
```

## Adding New Mocks

When adding new AI endpoint mocks:
1. Create a JSON file matching the expected API response schema
2. Use realistic data that exercises all code paths
3. Include edge cases (empty arrays, null values, etc.)
4. Document the mock in this README
5. Update tests to use the new mock

## Schema Validation

Mock responses should match the Zod schemas in `packages/shared/schemas/`.
This ensures mocks stay in sync with the actual API contract.
