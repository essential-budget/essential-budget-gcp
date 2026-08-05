/**
 * AI Transaction Matching Schema - Tests
 *
 * Tests the simplified array-based schema for AI transaction matching.
 * Schema only requires hash field - app looks up transaction details by hash.
 */

import { describe, it, expect } from 'vitest';
import { toJSONSchema } from 'zod';
import {
  aiTransactionMatchingResponseSchema,
  aiTransactionMatchingRawSchema,
  type AITransactionMatchingResponse,
  type AIFlowEventMatch,
  type AIAccountEvents,
} from './ai-transaction-matching.schema';

describe('AI Transaction Matching Schema', () => {
  // Valid base objects using abbreviated field names
  const validTransactionMatch = {
    hash: 'abc123def456789012345678901234567890123456789012345678901234',
  };

  const validItemEventMatch = {
    flowId: '550e8400-e29b-41d4-a716-446655440000',
    pos: 0,
    rng: false,
    matches: [validTransactionMatch],
  };

  const validAccountEvents = {
    actId: '660e8400-e29b-41d4-a716-446655440001',
    events: [validItemEventMatch],
  };

  const validResponse = [validAccountEvents];

  describe('Transaction Match Schema', () => {
    it('should parse valid transaction with hash only', () => {
      const response = aiTransactionMatchingResponseSchema.parse(validResponse);
      const transaction = response[0].events[0].matches[0];

      expect(transaction.hash).toBe(
        'abc123def456789012345678901234567890123456789012345678901234',
      );
    });

    it('should trim hash whitespace', () => {
      const response = aiTransactionMatchingResponseSchema.parse([
        {
          actId: 'uuid-1',
          events: [
            {
              ...validItemEventMatch,
              matches: [{ hash: '  abc123  ' }],
            },
          ],
        },
      ]);

      expect(response[0].events[0].matches[0].hash).toBe('abc123');
    });

    it('should reject empty hash', () => {
      expect(() =>
        aiTransactionMatchingResponseSchema.parse([
          {
            actId: 'uuid-1',
            events: [
              {
                ...validItemEventMatch,
                matches: [{ hash: '' }],
              },
            ],
          },
        ]),
      ).toThrow();
    });

    it('should passthrough extra fields AI might include', () => {
      const response = aiTransactionMatchingResponseSchema.parse([
        {
          actId: 'uuid-1',
          events: [
            {
              ...validItemEventMatch,
              matches: [
                {
                  hash: 'abc123',
                  date: '2025-01-15', // Extra field - ignored
                  description: 'ACME Corp', // Extra field - ignored
                  amount: -50.99, // Extra field - ignored
                },
              ],
            },
          ],
        },
      ]);

      expect(response[0].events[0].matches[0].hash).toBe('abc123');
    });
  });

  describe('Flow Event Match Schema', () => {
    it('should parse valid flow event with abbreviated fields', () => {
      const response = aiTransactionMatchingResponseSchema.parse(validResponse);
      const flowEventMatch = response[0].events[0];

      expect(flowEventMatch.flowId).toBe(
        '550e8400-e29b-41d4-a716-446655440000',
      );
      expect(flowEventMatch.pos).toBe(0);
      expect(flowEventMatch.rng).toBe(false);
    });

    it('should coerce pos from string', () => {
      const response = aiTransactionMatchingResponseSchema.parse([
        {
          actId: 'uuid-1',
          events: [
            {
              ...validItemEventMatch,
              pos: '5',
            },
          ],
        },
      ]);

      const pos = response[0].events[0].pos;
      expect(pos).toBe(5);
      expect(typeof pos).toBe('number');
      expect(Number.isInteger(pos)).toBe(true);
    });

    it('should default rng to false when null', () => {
      const response = aiTransactionMatchingResponseSchema.parse([
        {
          actId: 'uuid-1',
          events: [
            {
              ...validItemEventMatch,
              rng: null,
            },
          ],
        },
      ]);

      expect(response[0].events[0].rng).toBe(false);
    });

    it('should default rng to false when undefined', () => {
      const { rng: _, ...withoutRng } = validItemEventMatch;
      const response = aiTransactionMatchingResponseSchema.parse([
        {
          actId: 'uuid-1',
          events: [withoutRng],
        },
      ]);

      expect(response[0].events[0].rng).toBe(false);
    });

    it('should pass through rng: true', () => {
      const response = aiTransactionMatchingResponseSchema.parse([
        {
          actId: 'uuid-1',
          events: [
            {
              ...validItemEventMatch,
              rng: true,
            },
          ],
        },
      ]);

      expect(response[0].events[0].rng).toBe(true);
    });

    it('should trim flowId whitespace', () => {
      const response = aiTransactionMatchingResponseSchema.parse([
        {
          actId: 'uuid-1',
          events: [
            {
              ...validItemEventMatch,
              flowId: '  550e8400-e29b-41d4-a716-446655440000  ',
            },
          ],
        },
      ]);

      expect(response[0].events[0].flowId).toBe(
        '550e8400-e29b-41d4-a716-446655440000',
      );
    });

    it('should reject negative pos', () => {
      expect(() =>
        aiTransactionMatchingResponseSchema.parse([
          {
            actId: 'uuid-1',
            events: [
              {
                ...validItemEventMatch,
                pos: -1,
              },
            ],
          },
        ]),
      ).toThrow();
    });

    it('should filter out events with empty matches array (via account transform)', () => {
      // Empty matches don't throw - they're filtered out by the account-level transform
      // This allows AI to return events that don't have matches yet
      const response = aiTransactionMatchingResponseSchema.parse([
        {
          actId: 'uuid-1',
          events: [
            {
              ...validItemEventMatch,
              matches: [], // Empty - will be filtered out
            },
            {
              ...validItemEventMatch,
              flowId: 'uuid-2',
              pos: 1,
              matches: [{ hash: 'valid-hash' }], // Valid - will be kept
            },
          ],
        },
      ]);

      // The account should still exist, but the event with empty matches should be filtered
      expect(response).toHaveLength(1);
      expect(response[0].events).toHaveLength(1);
      expect(response[0].events[0].flowId).toBe('uuid-2'); // Only the valid one remains
    });

    it('should passthrough extra fields like itemName, period', () => {
      const response = aiTransactionMatchingResponseSchema.parse([
        {
          actId: 'uuid-1',
          events: [
            {
              ...validItemEventMatch,
              itemName: 'Electricity Bill', // Extra field - ignored
              period: '2025-01', // Extra field - ignored
            },
          ],
        },
      ]);

      expect(response[0].events[0].flowId).toBeDefined();
    });
  });

  describe('Account Events Schema', () => {
    it('should parse valid account with events', () => {
      const response = aiTransactionMatchingResponseSchema.parse(validResponse);
      expect(response[0].actId).toBe('660e8400-e29b-41d4-a716-446655440001');
      expect(response[0].events).toHaveLength(1);
    });

    it('should trim actId whitespace', () => {
      const response = aiTransactionMatchingResponseSchema.parse([
        {
          actId: '  uuid-1  ',
          events: [validItemEventMatch],
        },
      ]);

      expect(response[0].actId).toBe('uuid-1');
    });

    it('should handle empty events array', () => {
      const response = aiTransactionMatchingResponseSchema.parse([
        {
          actId: 'uuid-1',
          events: [],
        },
      ]);

      expect(response[0].events).toEqual([]);
    });
  });

  describe('Response Schema (Array)', () => {
    it('should parse valid array response', () => {
      const response = aiTransactionMatchingResponseSchema.parse(validResponse);
      expect(Array.isArray(response)).toBe(true);
      expect(response).toHaveLength(1);
    });

    it('should handle multiple accounts', () => {
      const response = aiTransactionMatchingResponseSchema.parse([
        { actId: 'checking-uuid', events: [validItemEventMatch] },
        { actId: 'savings-uuid', events: [validItemEventMatch] },
        { actId: 'credit-uuid', events: [validItemEventMatch] },
      ]);

      expect(response).toHaveLength(3);
      expect(response[0].actId).toBe('checking-uuid');
      expect(response[1].actId).toBe('savings-uuid');
      expect(response[2].actId).toBe('credit-uuid');
    });

    it('should handle multiple events per account', () => {
      const response = aiTransactionMatchingResponseSchema.parse([
        {
          actId: 'uuid-1',
          events: [
            validItemEventMatch,
            { ...validItemEventMatch, pos: 1 },
            { ...validItemEventMatch, pos: 2 },
          ],
        },
      ]);

      expect(response[0].events).toHaveLength(3);
    });

    it('should handle empty array (no matches)', () => {
      const response = aiTransactionMatchingResponseSchema.parse([]);
      expect(response).toEqual([]);
    });
  });

  describe('Comprehensive AI Quirk Simulation', () => {
    it('should handle all AI quirks in a single response', () => {
      const aiQuirkyResponse = [
        {
          actId: '  uuid-account-1  ', // Whitespace
          events: [
            {
              flowId: '  uuid-item-1  ', // Whitespace
              pos: '0', // String instead of number
              rng: null, // null instead of boolean
              itemName: 'Electricity', // Extra field
              period: '2025-01', // Extra field
              matches: [
                {
                  hash: '  hash123  ', // Whitespace
                  date: '2025-01-15', // Extra field
                  description: 'ACME Corp', // Extra field
                  amount: -50.99, // Extra field
                },
                {
                  hash: 'hash456',
                },
              ],
            },
          ],
          accountName: 'Checking', // Extra field
        },
      ];

      const result =
        aiTransactionMatchingResponseSchema.parse(aiQuirkyResponse);

      // Verify transformations
      expect(result[0].actId).toBe('uuid-account-1'); // Trimmed
      expect(result[0].events[0].flowId).toBe('uuid-item-1'); // Trimmed
      expect(result[0].events[0].pos).toBe(0); // String → number
      expect(typeof result[0].events[0].pos).toBe('number');
      expect(result[0].events[0].rng).toBe(false); // null → false
      expect(typeof result[0].events[0].rng).toBe('boolean');
      expect(result[0].events[0].matches[0].hash).toBe('hash123'); // Trimmed
      expect(result[0].events[0].matches[1].hash).toBe('hash456');
    });

    it('should handle realistic AI response', () => {
      const realisticResponse = [
        {
          actId: 'checking-account-uuid',
          events: [
            {
              flowId: 'electricity-item-uuid',
              pos: '0',
              rng: false,
              matches: [{ hash: 'tx-hash-1' }],
            },
            {
              flowId: 'groceries-item-uuid',
              pos: '1',
              rng: true, // Tracking item
              matches: [
                { hash: 'tx-hash-2' },
                { hash: 'tx-hash-3' },
                { hash: 'tx-hash-4' },
              ],
            },
          ],
        },
        {
          actId: 'savings-account-uuid',
          events: [
            {
              flowId: 'interest-item-uuid',
              pos: 0,
              rng: false,
              matches: [{ hash: 'tx-hash-5' }],
            },
          ],
        },
      ];

      const result =
        aiTransactionMatchingResponseSchema.parse(realisticResponse);

      expect(result).toHaveLength(2);
      expect(result[0].events).toHaveLength(2);
      expect(result[0].events[0].rng).toBe(false);
      expect(result[0].events[1].rng).toBe(true);
      expect(result[0].events[1].matches).toHaveLength(3);
      expect(result[1].events).toHaveLength(1);
    });
  });

  describe('Type Safety Verification', () => {
    it('should produce correctly typed response', () => {
      const result: AITransactionMatchingResponse =
        aiTransactionMatchingResponseSchema.parse([
          {
            actId: 'uuid-1',
            events: [
              {
                flowId: 'uuid-2',
                pos: '0',
                rng: null,
                matches: [{ hash: 'hash123' }],
              },
            ],
          },
        ]);

      // These assignments verify the types are correct
      const accountEvents: AIAccountEvents = result[0];
      const flowEventMatch: AIFlowEventMatch = accountEvents.events[0];

      // Verify boolean type (not boolean | undefined)
      const rng: boolean = flowEventMatch.rng;
      expect(typeof rng).toBe('boolean');

      // Verify number type (not string | number)
      const pos: number = flowEventMatch.pos;
      expect(typeof pos).toBe('number');
    });

    it('rng is always boolean after parsing', () => {
      const testCases = [true, false, null, undefined];

      testCases.forEach((trkInput) => {
        const response = aiTransactionMatchingResponseSchema.parse([
          {
            actId: 'uuid-1',
            events: [
              {
                flowId: 'uuid-2',
                pos: 0,
                rng: trkInput,
                matches: [{ hash: 'hash' }],
              },
            ],
          },
        ]);

        const rng = response[0].events[0].rng;
        expect(typeof rng).toBe('boolean');
      });
    });

    it('pos is always number after parsing', () => {
      const testCases = [0, 1, 100, '0', '1', '100'];

      testCases.forEach((posInput) => {
        const response = aiTransactionMatchingResponseSchema.parse([
          {
            actId: 'uuid-1',
            events: [
              {
                flowId: 'uuid-2',
                pos: posInput,
                rng: false,
                matches: [{ hash: 'hash' }],
              },
            ],
          },
        ]);

        const pos = response[0].events[0].pos;
        expect(typeof pos).toBe('number');
        expect(Number.isInteger(pos)).toBe(true);
      });
    });
  });

  describe('Raw Schema for JSON Schema Generation', () => {
    it('should generate valid JSON Schema with complete structure', () => {
      // The raw schema should generate a proper JSON Schema (no empty items: {})
      const jsonSchema = toJSONSchema(aiTransactionMatchingRawSchema);

      // Should be an array type
      expect(jsonSchema.type).toBe('array');

      // Items should have a complete structure (not empty {})
      const items = jsonSchema.items as Record<string, unknown>;
      expect(items).toBeDefined();
      expect(items.type).toBe('object');
      expect(items.properties).toBeDefined();

      // Should have actId and events properties
      const properties = items.properties as Record<string, unknown>;
      expect(properties.actId).toBeDefined();
      expect(properties.events).toBeDefined();

      // Events should be an array with proper item structure
      const eventsSchema = properties.events as Record<string, unknown>;
      expect(eventsSchema.type).toBe('array');

      const eventItems = eventsSchema.items as Record<string, unknown>;
      expect(eventItems).toBeDefined();
      expect(eventItems.type).toBe('object');
      expect(eventItems.properties).toBeDefined();

      // Event should have flowId, pos, rng, matches
      const eventProps = eventItems.properties as Record<string, unknown>;
      expect(eventProps.flowId).toBeDefined();
      expect(eventProps.pos).toBeDefined();
      expect(eventProps.rng).toBeDefined();
      expect(eventProps.matches).toBeDefined();

      // Matches should be an array with hash property
      const matchesSchema = eventProps.matches as Record<string, unknown>;
      expect(matchesSchema.type).toBe('array');

      const matchItems = matchesSchema.items as Record<string, unknown>;
      expect(matchItems).toBeDefined();
      expect(matchItems.type).toBe('object');

      const matchProps = matchItems.properties as Record<string, unknown>;
      expect(matchProps.hash).toBeDefined();
    });

    it('should include descriptions for AI guidance', () => {
      const jsonSchema = toJSONSchema(aiTransactionMatchingRawSchema);
      const schemaString = JSON.stringify(jsonSchema);

      // Descriptions help the AI understand the expected format
      // (Flow language per the Item -> Flow rename, slice 3.3)
      expect(schemaString).toContain('UUID of the account');
      expect(schemaString).toContain('UUID of the scheduled flow');
      expect(schemaString).toContain(
        'Whether this flow is due over a date range',
      );
      expect(schemaString).toContain('Event position');
      expect(schemaString).toContain('SHA-256 hash');
      expect(schemaString).not.toContain('scheduled item');
    });

    it('should NOT have empty items (regression test for transform issue)', () => {
      const jsonSchema = toJSONSchema(aiTransactionMatchingRawSchema);

      // The bug was that items: {} was generated due to transforms
      // Ensure items has actual content
      const items = jsonSchema.items as Record<string, unknown>;
      expect(Object.keys(items).length).toBeGreaterThan(1);
      expect(items.properties).toBeDefined();
    });
  });
});
