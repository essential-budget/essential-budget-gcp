/**
 * Mock AI Provider for Testing
 *
 * Returns predefined responses for integration tests without calling external AI APIs.
 * Enabled via TEST_AI_MOCK=true environment variable.
 */

import {
  AIProvider,
  type AIMessage,
  type AIResponse,
  type CompletionConfig,
  type ReasoningLevel,
} from './base.provider';

/**
 * Mock AI response templates for different operations
 *
 * Budget creation must match aiBudgetDataSchema from packages/shared.
 * Transaction matching must return hierarchical format with matches by account.
 */
const MOCK_RESPONSES: Record<string, string> = {
  // Transaction matching response - new schema format
  // Returns array of account events with abbreviated field names:
  // [{ actId, events: [{ flowId, pos, rng, matches: [{ hash }] }] }]
  // Using mock UUIDs - in real usage these would be actual item/account UUIDs
  'transaction-match': JSON.stringify([
    {
      actId: 'mock-account-uuid-0000-0000-000000000001',
      events: [
        {
          flowId: 'mock-item-uuid-0000-0000-000000000001',
          pos: 0,
          rng: false,
          matches: [
            {
              hash: 'abc123def456789012345678901234567890123456789012345678901234',
            },
          ],
        },
        {
          flowId: 'mock-item-uuid-0000-0000-000000000002',
          pos: 0,
          rng: true,
          matches: [
            {
              hash: 'def456abc789012345678901234567890123456789012345678901234567',
            },
          ],
        },
      ],
    },
  ]),

  // Budget creation response - matches aiBudgetDataSchema
  // Includes items with bnk field for transaction matching
  'budget-create': JSON.stringify({
    backupDate: '2025-01-15',
    backupType: 'complete',
    budget: {
      nm: 'Mock Test Budget',
      cur: 'USD',
    },
    accounts: [
      {
        nm: 'Mock Checking',
        des: 'Primary checking account',
        bal: 250000, // $2500.00 in cents
        icn: 'wallet',
      },
      {
        nm: 'Mock Savings',
        des: 'Emergency fund',
        bal: 1000000, // $10,000.00 in cents
        icn: 'piggy-bank',
      },
    ],
    categories: [
      {
        nm: 'Income',
        des: 'All income sources',
        typ: 'I',
        icn: 'cash',
      },
      {
        nm: 'Subscriptions',
        des: 'Monthly subscriptions',
        typ: 'E',
        icn: 'tv',
      },
      {
        nm: 'Utilities',
        des: 'Utility bills',
        typ: 'E',
        icn: 'flash',
      },
    ],
    items: [
      {
        nm: 'Salary',
        des: 'Monthly paycheck from ACME Inc',
        act: 'Mock Checking',
        cat: 'Income',
        auto: true,
        bnk: 'ACME INC DIRECT DEPOSIT', // Bank statement pattern for matching
        trk: false,
        sch: [
          {
            amt: 250000, // $2500.00 in cents
            rep: true,
            weekly: false,
            dts: [1], // 1st of month
            beg: '2025-01-01',
          },
        ],
      },
      {
        nm: 'Streaming Service',
        des: 'Monthly streaming subscription',
        act: 'Mock Checking',
        cat: 'Subscriptions',
        auto: true,
        bnk: 'STREAMINGCO.COM', // Bank statement pattern for matching
        trk: true, // AI wire: variable spending -> maps to prg+rng on import
        sch: [
          {
            amt: 1599, // $15.99 in cents
            rep: true,
            weekly: false,
            dts: [10], // 10th of month
            beg: '2025-01-10',
          },
        ],
      },
      {
        nm: 'Electric Bill',
        des: 'Monthly electricity',
        act: 'Mock Checking',
        cat: 'Utilities',
        auto: false,
        bnk: 'CITY POWER CO', // Bank statement pattern for matching
        trk: true,
        sch: [
          {
            amt: 12500, // $125.00 in cents
            rep: true,
            weekly: false,
            dts: [15], // 15th of month
            beg: '2025-01-15',
          },
        ],
      },
    ],
  }),

  // Budget analysis response - matches BudgetAnalysisResponseSchema
  // Uses mock UUIDs that tests can create items with to validate post-processing
  'budget-analyze': JSON.stringify({
    newFlows: [
      {
        nm: 'Streaming Service',
        bnk: 'STREAMINGCO.COM',
        act: 'Checking',
        amt: 1599,
        freq: 'monthly',
        trk: false,
        typ: 'E',
        reason: 'Recurring monthly charge detected',
      },
    ],
    updates: [
      {
        flowId: '00000000-0000-4000-a000-000000000001',
        currentAmt: 120000,
        suggestedAmt: 135000,
        reason: 'Spending increased over last 3 months',
      },
      {
        flowId: '00000000-0000-4000-a000-000000000099',
        currentAmt: 5000,
        suggestedAmt: 7500,
        reason: 'This should be filtered out',
      },
    ],
    removals: [
      {
        flowId: '00000000-0000-4000-a000-000000000002',
        reason: 'No matching transactions in last 90 days',
      },
      {
        flowId: '00000000-0000-4000-a000-000000000098',
        reason: 'This should also be filtered out',
      },
    ],
    summary: 'Found 1 new charge, 1 amount increase, 1 inactive flow',
  }),

  // Default fallback
  default: JSON.stringify({ success: true }),
};

export class MockAIProvider extends AIProvider {
  readonly providerId = 'mock';

  /**
   * Detect the operation type from the messages
   */
  private detectOperation(messages: AIMessage[]): string {
    const content = messages.map((m) => m.content.toLowerCase()).join(' ');

    // Budget analyze must be checked before transaction-match because
    // the analysis prompt also contains "match" and "transaction".
    // Accept both the Flow-worded header (slice 3.3) and the legacy one.
    if (
      content.includes('analyze') &&
      content.includes('budget') &&
      (content.includes('current budget flows') ||
        content.includes('current budget items'))
    ) {
      return 'budget-analyze';
    }
    if (
      content.includes('match') &&
      (content.includes('transaction') || content.includes('csv'))
    ) {
      return 'transaction-match';
    }
    if (content.includes('create') && content.includes('budget')) {
      return 'budget-create';
    }

    return 'default';
  }

  async getCompletion(
    messages: AIMessage[],
    level: ReasoningLevel,
    _config?: CompletionConfig,
  ): Promise<AIResponse> {
    const operation = this.detectOperation(messages);
    const responseContent = MOCK_RESPONSES[operation] || MOCK_RESPONSES.default;

    // Calculate mock token counts
    const promptTokens = messages.reduce(
      (sum, m) => sum + this.estimateTokens(m.content),
      0,
    );
    const completionTokens = this.estimateTokens(responseContent);

    console.log(
      `[MockAIProvider] Returning mock response for operation: ${operation}`,
    );

    return {
      content: responseContent,
      tokens: {
        prompt: promptTokens,
        completion: completionTokens,
        thinking: 0,
        total: promptTokens + completionTokens,
      },
      provider: 'mock',
      model: `mock-${level}`,
      temperature: 0,
    };
  }

  getModelForLevel(level: ReasoningLevel): string {
    return `mock-${level}`;
  }
}
