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
  // Transaction matching response (hierarchical format)
  // The itemId/eventPos must match items created from budget-create mock
  'transaction-match': JSON.stringify({
    matches: {
      'Mock Checking': [
        {
          itemId: 'mock-salary-item',
          itemName: 'Salary',
          eventPos: 1,
          isTracking: false,
          matches: [
            {
              hash: 'abc123def456789012345678901234567890123456789012345678901234',
              date: '2025-01-15',
              description: 'ACME INC DIRECT DEPOSIT',
              amount: 2500.0,
            },
          ],
        },
        {
          itemId: 'mock-streaming-item',
          itemName: 'Streaming Service',
          eventPos: 1,
          isTracking: true,
          matches: [
            {
              hash: 'def456abc789012345678901234567890123456789012345678901234567',
              date: '2025-01-10',
              description: 'STREAMINGCO.COM MONTHLY',
              amount: -15.99,
            },
          ],
        },
      ],
    },
    unmatchedTransactions: [],
    confidence: 0.95,
  }),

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
        clr: '#FFFFFF',
        bg: '#2196F3',
        icn: 'wallet',
      },
      {
        nm: 'Mock Savings',
        des: 'Emergency fund',
        bal: 1000000, // $10,000.00 in cents
        clr: '#FFFFFF',
        bg: '#4CAF50',
        icn: 'piggy-bank',
      },
    ],
    categories: [
      {
        nm: 'Income',
        des: 'All income sources',
        typ: 'I',
        clr: '#FFFFFF',
        bg: '#4CAF50',
        icn: 'cash',
      },
      {
        nm: 'Subscriptions',
        des: 'Monthly subscriptions',
        typ: 'E',
        clr: '#FFFFFF',
        bg: '#9C27B0',
        icn: 'tv',
      },
      {
        nm: 'Utilities',
        des: 'Utility bills',
        typ: 'E',
        clr: '#FFFFFF',
        bg: '#FF9800',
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
        trk: true, // Track actual spending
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
