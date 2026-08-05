/**
 * PromptGenerationService Tests
 *
 * Tests prompt generation for AI transaction matching, ensuring:
 * - No `undefined` values appear in generated prompts
 * - Both raw FlowEvent and transformed formats are supported
 * - Edge cases are handled gracefully
 */

import { describe, it, expect } from 'vitest';
import {
  PromptGenerationService,
  type PlannerFileSection,
} from './PromptGenerationService';

describe('PromptGenerationService', () => {
  describe('generatePlannerMatchingPrompt', () => {
    describe('with raw FlowEvent format', () => {
      /**
       * Raw FlowEvent objects have:
       * - nm (name)
       * - amt (amount in cents)
       * - dueOn (Date object)
       * - id (event ID)
       * - pos (position)
       * - item.id (the actual item ID)
       * - item.bnk (bank merchant pattern)
       * - item.rng (tracking flag)
       */
      const createRawItemEvent = (overrides: Record<string, any> = {}) => ({
        header: false,
        id: 'event-123',
        nm: 'Test Item',
        amt: 15000, // $150.00
        pos: 1,
        dueOn: new Date('2025-01-15'),
        item: {
          id: 'item-uuid-456',
          bnk: 'ACME CORP',
          rng: false,
        },
        ...overrides,
      });

      it('should extract name from nm field', () => {
        const sections: PlannerFileSection[] = [
          {
            accountName: 'Checking',
            content:
              'Date,Description,Amount,Hash\n2025-01-15,"Test",-150,"hash123"',
            scheduledItemEvents: [
              createRawItemEvent({ nm: 'Electricity Bill' }),
            ],
          },
        ];

        const prompt =
          PromptGenerationService.generatePlannerMatchingPrompt(sections);
        expect(prompt).toContain('Electricity Bill');
        expect(prompt).not.toContain('undefined');
      });

      it('should extract amount from amt field', () => {
        const sections: PlannerFileSection[] = [
          {
            accountName: 'Checking',
            content: '',
            scheduledItemEvents: [createRawItemEvent({ amt: 45678 })], // $456.78
          },
        ];

        const prompt =
          PromptGenerationService.generatePlannerMatchingPrompt(sections);
        expect(prompt).toContain('$456.78');
        expect(prompt).not.toContain('undefined');
      });

      it('should extract date from dueOn Date object', () => {
        const sections: PlannerFileSection[] = [
          {
            accountName: 'Checking',
            content: '',
            scheduledItemEvents: [
              createRawItemEvent({ dueOn: new Date('2025-03-20') }),
            ],
          },
        ];

        const prompt =
          PromptGenerationService.generatePlannerMatchingPrompt(sections);
        expect(prompt).toContain('2025-03-20');
        expect(prompt).not.toContain('undefined');
      });

      it('should extract date from dueOn ISO string', () => {
        const sections: PlannerFileSection[] = [
          {
            accountName: 'Checking',
            content: '',
            scheduledItemEvents: [
              createRawItemEvent({ dueOn: '2025-06-15T12:00:00.000Z' }),
            ],
          },
        ];

        const prompt =
          PromptGenerationService.generatePlannerMatchingPrompt(sections);
        expect(prompt).toContain('2025-06-15');
        expect(prompt).not.toContain('undefined');
      });

      it('should extract itemId from nested item.id', () => {
        const sections: PlannerFileSection[] = [
          {
            accountName: 'Checking',
            content: '',
            scheduledItemEvents: [
              createRawItemEvent({ item: { id: 'nested-item-id-789' } }),
            ],
          },
        ];

        const prompt =
          PromptGenerationService.generatePlannerMatchingPrompt(sections);
        expect(prompt).toContain('flowId:nested-item-id-789');
        expect(prompt).not.toContain('flowId:undefined');
      });

      it('should extract bnk from nested item.bnk', () => {
        const sections: PlannerFileSection[] = [
          {
            accountName: 'Checking',
            content: '',
            scheduledItemEvents: [
              createRawItemEvent({ item: { id: 'id', bnk: 'NETFLIX.COM' } }),
            ],
          },
        ];

        const prompt =
          PromptGenerationService.generatePlannerMatchingPrompt(sections);
        expect(prompt).toContain('BNK:NETFLIX.COM');
      });

      it('should extract rng from nested item.rng', () => {
        const sections: PlannerFileSection[] = [
          {
            accountName: 'Checking',
            content: '',
            scheduledItemEvents: [
              createRawItemEvent({ item: { id: 'id', rng: true } }),
            ],
          },
        ];

        const prompt =
          PromptGenerationService.generatePlannerMatchingPrompt(sections);
        expect(prompt).toContain('DATE-RANGE');
      });

      it('should not include BNK when item.bnk is undefined', () => {
        const sections: PlannerFileSection[] = [
          {
            accountName: 'Checking',
            content: '',
            scheduledItemEvents: [
              createRawItemEvent({ item: { id: 'id', bnk: undefined } }),
            ],
          },
        ];

        const prompt =
          PromptGenerationService.generatePlannerMatchingPrompt(sections);
        expect(prompt).not.toContain('BNK:');
        expect(prompt).not.toContain('undefined');
      });

      it('should handle pos field correctly', () => {
        const sections: PlannerFileSection[] = [
          {
            accountName: 'Checking',
            content: '',
            scheduledItemEvents: [createRawItemEvent({ pos: 3 })],
          },
        ];

        const prompt =
          PromptGenerationService.generatePlannerMatchingPrompt(sections);
        expect(prompt).toContain('pos:3');
      });
    });

    describe('with transformed format (from usePlannerMode)', () => {
      /**
       * Transformed format has:
       * - itemName (name)
       * - amount (amount in cents)
       * - date (ISO date string)
       * - itemId (the item ID)
       * - pos (position)
       * - bnk (bank merchant pattern)
       * - rng (tracking flag)
       * - periodStart, periodEnd (for tracking items)
       */
      const createTransformedEvent = (overrides: Record<string, any> = {}) => ({
        itemName: 'Transformed Item',
        nm: 'Transformed Item',
        amount: 20000, // $200.00
        amt: 20000,
        date: '2025-02-01',
        itemId: 'transformed-item-id',
        pos: 2,
        bnk: 'SPOTIFY',
        rng: false,
        ...overrides,
      });

      it('should use itemName field', () => {
        const sections: PlannerFileSection[] = [
          {
            accountName: 'Checking',
            content: '',
            scheduledItemEvents: [
              createTransformedEvent({ itemName: 'Monthly Rent' }),
            ],
          },
        ];

        const prompt =
          PromptGenerationService.generatePlannerMatchingPrompt(sections);
        expect(prompt).toContain('Monthly Rent');
      });

      it('should use amount field', () => {
        const sections: PlannerFileSection[] = [
          {
            accountName: 'Checking',
            content: '',
            scheduledItemEvents: [createTransformedEvent({ amount: 185200 })], // $1,852.00
          },
        ];

        const prompt =
          PromptGenerationService.generatePlannerMatchingPrompt(sections);
        expect(prompt).toContain('$1852.00');
      });

      it('should use date field directly', () => {
        const sections: PlannerFileSection[] = [
          {
            accountName: 'Checking',
            content: '',
            scheduledItemEvents: [
              createTransformedEvent({ date: '2025-12-25' }),
            ],
          },
        ];

        const prompt =
          PromptGenerationService.generatePlannerMatchingPrompt(sections);
        expect(prompt).toContain('2025-12-25');
      });

      it('should use itemId field directly', () => {
        const sections: PlannerFileSection[] = [
          {
            accountName: 'Checking',
            content: '',
            scheduledItemEvents: [
              createTransformedEvent({ itemId: 'direct-item-id' }),
            ],
          },
        ];

        const prompt =
          PromptGenerationService.generatePlannerMatchingPrompt(sections);
        expect(prompt).toContain('flowId:direct-item-id');
      });

      it('should use bnk field directly', () => {
        const sections: PlannerFileSection[] = [
          {
            accountName: 'Checking',
            content: '',
            scheduledItemEvents: [
              createTransformedEvent({ bnk: 'AMAZON PRIME' }),
            ],
          },
        ];

        const prompt =
          PromptGenerationService.generatePlannerMatchingPrompt(sections);
        expect(prompt).toContain('BNK:AMAZON PRIME');
      });

      it('should use rng field directly', () => {
        const sections: PlannerFileSection[] = [
          {
            accountName: 'Checking',
            content: '',
            scheduledItemEvents: [createTransformedEvent({ rng: true })],
          },
        ];

        const prompt =
          PromptGenerationService.generatePlannerMatchingPrompt(sections);
        expect(prompt).toContain('DATE-RANGE');
      });

      it('should include period for tracking items', () => {
        const sections: PlannerFileSection[] = [
          {
            accountName: 'Checking',
            content: '',
            scheduledItemEvents: [
              createTransformedEvent({
                rng: true,
                periodStart: '2025-01-01',
                periodEnd: '2025-01-07',
              }),
            ],
          },
        ];

        const prompt =
          PromptGenerationService.generatePlannerMatchingPrompt(sections);
        expect(prompt).toContain('Period:2025-01-01-2025-01-07');
      });
    });

    describe('edge cases', () => {
      it('should handle missing dueOn with fallback to "Unknown"', () => {
        const sections: PlannerFileSection[] = [
          {
            accountName: 'Checking',
            content: '',
            scheduledItemEvents: [
              {
                nm: 'No Date Item',
                amt: 1000,
                pos: 1,
                item: { id: 'item-id' },
                // No dueOn or date
              },
            ],
          },
        ];

        const prompt =
          PromptGenerationService.generatePlannerMatchingPrompt(sections);
        expect(prompt).toContain('Unknown');
        expect(prompt).not.toContain('undefined');
      });

      it('should fallback to event.id when item.id is missing', () => {
        const sections: PlannerFileSection[] = [
          {
            accountName: 'Checking',
            content: '',
            scheduledItemEvents: [
              {
                id: 'fallback-event-id',
                nm: 'Test',
                amt: 1000,
                pos: 1,
                dueOn: new Date(),
                // No item or itemId
              },
            ],
          },
        ];

        const prompt =
          PromptGenerationService.generatePlannerMatchingPrompt(sections);
        expect(prompt).toContain('flowId:fallback-event-id');
      });

      it('should default pos to 0 when missing', () => {
        const sections: PlannerFileSection[] = [
          {
            accountName: 'Checking',
            content: '',
            scheduledItemEvents: [
              {
                nm: 'No Pos Item',
                amt: 1000,
                dueOn: new Date(),
                item: { id: 'id' },
                // No pos
              },
            ],
          },
        ];

        const prompt =
          PromptGenerationService.generatePlannerMatchingPrompt(sections);
        expect(prompt).toContain('pos:0');
      });

      it('should handle empty scheduledItemEvents array', () => {
        const sections: PlannerFileSection[] = [
          {
            accountName: 'Checking',
            content: 'some transactions',
            scheduledItemEvents: [],
          },
        ];

        const prompt =
          PromptGenerationService.generatePlannerMatchingPrompt(sections);
        expect(prompt).toContain(
          'SCHEDULED FLOWS (use flowId and pos values exactly as shown):\nNone',
        );
      });

      it('should handle undefined scheduledItemEvents', () => {
        const sections: PlannerFileSection[] = [
          {
            accountName: 'Checking',
            content: 'some transactions',
            // scheduledItemEvents is undefined
          } as PlannerFileSection,
        ];

        const prompt =
          PromptGenerationService.generatePlannerMatchingPrompt(sections);
        expect(prompt).toContain(
          'SCHEDULED FLOWS (use flowId and pos values exactly as shown):\nNone',
        );
      });

      it('should handle multiple accounts', () => {
        const sections: PlannerFileSection[] = [
          {
            accountName: 'Checking',
            content: 'checking transactions',
            scheduledItemEvents: [
              {
                nm: 'Rent',
                amt: 150000,
                pos: 1,
                dueOn: new Date(),
                item: { id: 'rent-id' },
              },
            ],
          },
          {
            accountName: 'Savings',
            content: 'savings transactions',
            scheduledItemEvents: [
              {
                nm: 'Interest',
                amt: 500,
                pos: 1,
                dueOn: new Date(),
                item: { id: 'int-id' },
              },
            ],
          },
        ];

        const prompt =
          PromptGenerationService.generatePlannerMatchingPrompt(sections);
        expect(prompt).toContain('ACCOUNT 1: "Checking"');
        expect(prompt).toContain('ACCOUNT 2: "Savings"');
        expect(prompt).toContain('Rent');
        expect(prompt).toContain('Interest');
      });

      it('should not include currency section when not provided', () => {
        const sections: PlannerFileSection[] = [
          { accountName: 'Test', content: '', scheduledItemEvents: [] },
        ];

        const prompt =
          PromptGenerationService.generatePlannerMatchingPrompt(sections);
        expect(prompt).not.toContain('Currency mismatch');
      });
    });

    describe('no undefined values regression test', () => {
      /**
       * This test ensures that the bug where raw FlowEvent objects
       * produced undefined values in the prompt doesn't regress.
       */
      it('should never output "undefined" string for any field combination', () => {
        // Test various combinations of missing/present fields
        const testCases = [
          // Raw FlowEvent with all fields
          {
            nm: 'Full Event',
            amt: 10000,
            pos: 1,
            dueOn: new Date('2025-01-15'),
            item: { id: 'item-1', bnk: 'MERCHANT', rng: true },
            periodStart: '2025-01-01',
            periodEnd: '2025-01-07',
          },
          // Raw FlowEvent with minimal fields
          {
            nm: 'Minimal',
            amt: 5000,
            pos: 0,
            dueOn: new Date(),
            item: { id: 'item-2' },
          },
          // Missing item entirely
          {
            id: 'event-only',
            nm: 'No Item',
            amt: 1000,
            pos: 0,
            dueOn: new Date(),
          },
          // Transformed format
          {
            itemName: 'Transformed',
            amount: 20000,
            date: '2025-02-01',
            itemId: 'trans-1',
            pos: 1,
            bnk: 'BNK_PATTERN',
            rng: false,
          },
          // Mixed - some fields from both formats
          {
            nm: 'Mixed',
            itemName: 'Mixed Name',
            amt: 3000,
            amount: 3000,
            dueOn: new Date(),
            date: '2025-03-01',
            item: { id: 'mixed-id' },
            itemId: 'direct-id',
          },
        ];

        testCases.forEach((testEvent, index) => {
          const sections: PlannerFileSection[] = [
            {
              accountName: 'Test Account',
              content: 'Date,Desc,Amt,Hash',
              scheduledItemEvents: [testEvent],
            },
          ];

          const prompt =
            PromptGenerationService.generatePlannerMatchingPrompt(sections);

          // The prompt should NEVER contain the literal string "undefined"
          expect(prompt).not.toContain('undefined');
          // Additional check: should not have empty ID
          expect(prompt).not.toMatch(/ID:\s*\|/);
          expect(prompt).not.toMatch(/ID:\s*$/m);
        });
      });
    });
  });

  describe('generatePlannerMatchingPromptWithContext', () => {
    it('should include system context, base prompt, and JSON schema', () => {
      const sections: PlannerFileSection[] = [
        {
          accountName: 'Checking',
          content: 'transactions',
          scheduledItemEvents: [],
        },
      ];

      const fullPrompt =
        PromptGenerationService.generatePlannerMatchingPromptWithContext(
          sections,
          'USD',
        );

      // Should include system context
      expect(fullPrompt).toContain('expert at matching bank transactions');
      // Should include base prompt with account header
      expect(fullPrompt).toContain('actId:');
      // Should include JSON schema
      expect(fullPrompt).toContain('JSON SCHEMA');
      expect(fullPrompt).toContain('"$schema"');
    });
  });

  describe('getTransactionMatchingSystemContext', () => {
    it('should return expert persona description', () => {
      const context =
        PromptGenerationService.getTransactionMatchingSystemContext();
      expect(context).toContain('expert at matching bank transactions');
      expect(context).toContain('Pattern recognition');
      expect(context).toContain('Merchant name normalization');
    });
  });

  describe('getPlannerJsonSchema', () => {
    it('should return valid JSON schema string', () => {
      const schemaString = PromptGenerationService.getPlannerJsonSchema();
      expect(schemaString).toContain('JSON SCHEMA');

      // Extract JSON from the string and verify it's valid
      // Schema is now an array, so look for array pattern
      const jsonMatch = schemaString.match(/\{[\s\S]*\}/);
      expect(jsonMatch).not.toBeNull();

      const schema = JSON.parse(jsonMatch![0]);
      expect(schema).toHaveProperty('$schema');
      // New schema is an array with items
      expect(schema).toHaveProperty('type', 'array');
      expect(schema).toHaveProperty('items');
      expect(schema.items).toHaveProperty('properties');
      expect(schema.items.properties).toHaveProperty('actId');
      expect(schema.items.properties).toHaveProperty('events');
    });
  });

  describe('generateBudgetPrompt with preCreatedItems', () => {
    const sampleFileSections = [
      {
        accountName: 'Chase Checking',
        content:
          '2026-01-15,NETFLIX,-15.99\n2026-02-15,NETFLIX,-15.99\n2026-03-15,NETFLIX,-15.99',
      },
    ];

    const samplePreCreated = [
      {
        nm: 'SparkFun',
        act: 'Chase Checking',
        cat: 'Food & Drink',
        bnk: 'FUN',
      },
    ];

    it('should include pre-created items in prompt', () => {
      const prompt = PromptGenerationService.generateBudgetPrompt(
        '',
        'Test Budget',
        'USD',
        sampleFileSections,
        samplePreCreated,
      );
      expect(prompt).toContain('SparkFun');
      expect(prompt).toContain('Chase Checking');
      expect(prompt).toContain('Food & Drink');
    });

    it('should instruct AI not to duplicate pre-created items', () => {
      const prompt = PromptGenerationService.generateBudgetPrompt(
        '',
        'Test Budget',
        'USD',
        sampleFileSections,
        samplePreCreated,
      );
      expect(prompt).toContain('DO NOT create duplicate');
      expect(prompt).toContain('PRE-CREATED ITEMS');
    });

    it('should tell AI to reuse categories', () => {
      const prompt = PromptGenerationService.generateBudgetPrompt(
        '',
        'Test Budget',
        'USD',
        sampleFileSections,
        samplePreCreated,
      );
      expect(prompt).toContain('reuse');
    });

    it('should not include pre-created section when no items', () => {
      const prompt = PromptGenerationService.generateBudgetPrompt(
        '',
        'Test Budget',
        'USD',
        sampleFileSections,
      );
      expect(prompt).not.toContain('PRE-CREATED ITEMS');
    });

    it('should not contain undefined values', () => {
      const prompt = PromptGenerationService.generateBudgetPrompt(
        '',
        'Test Budget',
        'USD',
        sampleFileSections,
        samplePreCreated,
      );
      expect(prompt).not.toContain('undefined');
    });

    it('should include bnk field in pre-created items list', () => {
      const prompt = PromptGenerationService.generateBudgetPrompt(
        '',
        'Test Budget',
        'USD',
        sampleFileSections,
        samplePreCreated,
      );
      expect(prompt).toContain('FUN');
    });
  });

  describe('generateBudgetAnalysisPrompt', () => {
    const sampleItems = [
      {
        flowId: 'item-1',
        name: 'Netflix',
        amount: 1599,
        frequency: 'monthly',
        accountName: 'Checking',
        bnk: 'NETFLIX',
        isTracking: false,
      },
      {
        flowId: 'item-2',
        name: 'Groceries',
        amount: 40000,
        frequency: 'weekly',
        accountName: 'Checking',
        bnk: undefined,
        isTracking: true,
      },
    ];

    const sampleSections = [
      {
        accountName: 'Checking',
        transactions: '2026-01-15,NETFLIX,-15.99\n2026-02-15,NETFLIX,-15.99',
      },
    ];

    const sampleStreams = [
      {
        streamId: 'stream-abc',
        merchant: 'Spotify',
        frequency: 'MONTHLY',
        amount: 999,
        accountName: 'Checking',
      },
    ];

    const sampleCategories: Array<{
      name: string;
      parentName?: string | null;
      type: 'I' | 'E' | 'T';
    }> = [
      { name: 'Subscriptions', type: 'E' },
      { name: 'Streaming', parentName: 'Subscriptions', type: 'E' },
      { name: 'Salary', type: 'I' },
    ];

    it('should include budget flows with flowId', () => {
      const prompt = PromptGenerationService.generateBudgetAnalysisPrompt(
        sampleItems,
        sampleSections,
        sampleStreams,
        sampleCategories,
      );
      expect(prompt).toContain('item-1');
      expect(prompt).toContain('Netflix');
      expect(prompt).toContain('$15.99');
    });

    it('should include recurring streams with streamId', () => {
      const prompt = PromptGenerationService.generateBudgetAnalysisPrompt(
        sampleItems,
        sampleSections,
        sampleStreams,
        sampleCategories,
      );
      expect(prompt).toContain('stream-abc');
      expect(prompt).toContain('Spotify');
    });

    it('should include transaction data', () => {
      const prompt = PromptGenerationService.generateBudgetAnalysisPrompt(
        sampleItems,
        sampleSections,
        sampleStreams,
        sampleCategories,
      );
      expect(prompt).toContain('NETFLIX');
      expect(prompt).toContain('-15.99');
    });

    it('should include all frequency types in rules', () => {
      const prompt = PromptGenerationService.generateBudgetAnalysisPrompt(
        sampleItems,
        sampleSections,
        sampleStreams,
        sampleCategories,
      );
      expect(prompt).toContain('Weekly');
      expect(prompt).toContain('Biweekly');
      expect(prompt).toContain('Monthly');
      expect(prompt).toContain('Quarterly');
      expect(prompt).toContain('Annually');
    });

    it('should include the date-range flag', () => {
      const prompt = PromptGenerationService.generateBudgetAnalysisPrompt(
        sampleItems,
        sampleSections,
        sampleStreams,
        sampleCategories,
      );
      expect(prompt).toContain('rng');
      expect(prompt).not.toContain('"auto"');
    });

    it('should include bnk field when present', () => {
      const prompt = PromptGenerationService.generateBudgetAnalysisPrompt(
        sampleItems,
        sampleSections,
        sampleStreams,
        sampleCategories,
      );
      expect(prompt).toContain('bnk: "NETFLIX"');
    });

    it('should describe the expected JSON structure', () => {
      const prompt = PromptGenerationService.generateBudgetAnalysisPrompt(
        sampleItems,
        sampleSections,
        sampleStreams,
        sampleCategories,
      );
      expect(prompt).toContain('"newFlows"');
      expect(prompt).toContain('"updates"');
      expect(prompt).toContain('"removals"');
      expect(prompt).toContain('"summary"');
    });

    it('should not contain undefined values', () => {
      const prompt = PromptGenerationService.generateBudgetAnalysisPrompt(
        sampleItems,
        sampleSections,
        sampleStreams,
        sampleCategories,
      );
      expect(prompt).not.toContain('undefined');
    });

    it('should handle empty inputs gracefully', () => {
      const prompt = PromptGenerationService.generateBudgetAnalysisPrompt(
        [],
        [],
        [],
        [],
      );
      expect(prompt).toContain('(no flows)');
      expect(prompt).toContain('(none detected)');
      expect(prompt).toContain('(no transactions)');
      expect(prompt).not.toContain('undefined');
    });

    it('should include the AVAILABLE CATEGORIES section with each category and its parent', () => {
      const prompt = PromptGenerationService.generateBudgetAnalysisPrompt(
        sampleItems,
        sampleSections,
        sampleStreams,
        sampleCategories,
      );
      expect(prompt).toContain('=== AVAILABLE CATEGORIES ===');
      expect(prompt).toContain('"Subscriptions" [expense] (top-level)');
      expect(prompt).toContain('"Streaming" [expense] (under "Subscriptions")');
      expect(prompt).toContain('"Salary" [income] (top-level)');
    });

    it('should describe the cat field in the JSON example and category-selection rule', () => {
      const prompt = PromptGenerationService.generateBudgetAnalysisPrompt(
        sampleItems,
        sampleSections,
        sampleStreams,
        sampleCategories,
      );
      expect(prompt).toContain('"cat":');
      expect(prompt).toContain('CATEGORY ("cat"');
      expect(prompt).toContain('OMIT the "cat" field');
    });

    it('should fall back gracefully when no categories are provided', () => {
      const prompt = PromptGenerationService.generateBudgetAnalysisPrompt(
        sampleItems,
        sampleSections,
        sampleStreams,
        [],
      );
      expect(prompt).toContain('=== AVAILABLE CATEGORIES ===');
      expect(prompt).toContain('(none)');
    });
  });

  // Flow terminology (Item -> Flow rename): the model-facing language says
  // Flow (slice 3.3) and the OUTPUT protocol keys renamed with the wire in
  // slice 5.1 (newFlows/flowId).
  describe('Flow terminology in prompts', () => {
    it('budget analysis prompt speaks Flow and keeps the legacy output keys', () => {
      const prompt = PromptGenerationService.generateBudgetAnalysisPrompt(
        [
          {
            flowId: 'flow-uuid-1',
            name: 'Netflix',
            amount: 1599,
            frequency: 'monthly',
            accountName: 'Checking',
            bnk: 'NETFLIX',
          },
        ],
        [],
        [],
        [],
      );
      expect(prompt).toContain('=== CURRENT BUDGET FLOWS ===');
      expect(prompt).toContain('NEW FLOWS (the "newFlows" array)');
      expect(prompt).toContain('FLOWS TO REVIEW (the "removals" array)');
      expect(prompt).toContain(
        '"summary": "Found 2 new charges, 1 amount increase, 1 inactive flow"',
      );
      // Output protocol keys renamed with the wire (slice 5.1)
      expect(prompt).toContain('"newFlows"');
      expect(prompt).toContain('"flowId"');
      expect(prompt).toContain('flowId: flow-uuid-1');
      expect(prompt).not.toContain('"newItems"');
      expect(prompt).not.toContain('"itemId"');
      // No budget-parent Item language remains in the analysis prompt
      expect(prompt).not.toMatch(/BUDGET ITEMS|NEW ITEMS:|ITEMS TO REVIEW/);
      expect(prompt).not.toMatch(/budget item\b/i);
    });

    it('planner matching prompt speaks Flow with the flowId output key', () => {
      const prompt = PromptGenerationService.generatePlannerMatchingPrompt([
        {
          accountName: 'Checking',
          content: 'Date,Description,Amount,Hash',
          scheduledItemEvents: [],
        },
      ]);
      expect(prompt).toContain(
        'TASK: Match bank transactions to scheduled budget flows.',
      );
      expect(prompt).toContain('SCHEDULED FLOWS');
      expect(prompt).toContain('=== FLOW TYPES ===');
      expect(prompt).toContain('FIXED FLOWS (no rng flag)');
      expect(prompt).toContain('DATE-RANGE FLOWS (rng=true)');
      expect(prompt).toContain('flowId=flow ID');
      expect(prompt).toContain('"flowId": "flow_uuid_from_scheduled_flow"');
      expect(prompt).not.toContain('itmId');
      expect(prompt).toContain(
        'resolve older scheduled flows before newer ones',
      );
      expect(prompt).not.toMatch(
        /scheduled budget items|ITEM TYPES|FIXED ITEMS|TRACKING ITEMS/,
      );
    });

    it('transaction matching system context speaks Flow', () => {
      const context =
        PromptGenerationService.getTransactionMatchingSystemContext();
      expect(context).toContain(
        'matching bank transactions to scheduled budget flows',
      );
      expect(context).not.toMatch(/budget items/i);
    });
  });

  describe('generateThemePrompt', () => {
    it('prioritizes user details and requires objective accessibility checks', () => {
      const prompt = PromptGenerationService.generateThemePrompt(
        'Warm ledger with navy and copper accents',
        'rustic',
      );

      expect(prompt).toContain(
        "Warm ledger with navy and copper accents. Treat the user's request as the priority. Preset guidance: Earthy browns and greens",
      );
      expect(prompt).toContain(
        'use the first accent as primary and the second as secondary',
      );
      expect(prompt).toContain('must meet WCAG AA contrast of at least 4.5:1');
      expect(prompt).toContain('with no near-duplicates');
    });
  });
});
