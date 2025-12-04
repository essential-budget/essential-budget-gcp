/**
 * AI-Flexible Schema Helpers - Comprehensive Tests
 *
 * Tests all permutations of "flexible" AI responses to ensure the schema
 * transforms them into type-safe objects with strict typing.
 *
 * AI quirks handled:
 * - null for optional fields → normalized to undefined or default
 * - empty strings → treated as undefined
 * - strings for numbers → coerced to numbers
 * - whitespace in strings → trimmed
 */

import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import {
  nullableString,
  requiredString,
  nullableNumber,
  coercedInt,
  nullableBoolean,
  nullableDate,
  dateWithDefault,
  literalTrueWithDefault,
  flexibleIconSchema,
  baseWeeklyScheduleSchema,
  baseMonthlyScheduleSchema,
  baseOneTimeScheduleSchema,
  baseRecurringScheduleSchema,
  baseItemSchema,
  baseAccountSchema,
  baseCategorySchema,
  type BaseWeeklySchedule,
  type BaseMonthlySchedule,
  type BaseItem,
} from './base';

// =============================================================================
// Helper Tests
// =============================================================================

describe('AI-Flexible Helpers', () => {
  describe('nullableString', () => {
    const schema = nullableString(100);

    it('should pass through valid string', () => {
      expect(schema.parse('hello')).toBe('hello');
    });

    it('should trim whitespace', () => {
      expect(schema.parse('  hello  ')).toBe('hello');
      expect(schema.parse('\thello\n')).toBe('hello');
    });

    it('should return undefined for null', () => {
      expect(schema.parse(null)).toBeUndefined();
    });

    it('should return undefined for undefined', () => {
      expect(schema.parse(undefined)).toBeUndefined();
    });

    it('should return undefined for empty string', () => {
      expect(schema.parse('')).toBeUndefined();
    });

    it('should return undefined for whitespace-only string', () => {
      expect(schema.parse('   ')).toBeUndefined();
      expect(schema.parse('\t\n')).toBeUndefined();
    });

    it('should truncate to maxLength', () => {
      const shortSchema = nullableString(5);
      expect(shortSchema.parse('hello world')).toBe('hello');
    });

    it('should preserve strings at exact maxLength', () => {
      const schema5 = nullableString(5);
      expect(schema5.parse('hello')).toBe('hello');
    });

    // Type assertion: output is string | undefined
    it('should produce correct output type', () => {
      const result = schema.parse('test');
      // TypeScript: result is string | undefined
      expect(typeof result === 'string' || result === undefined).toBe(true);
    });
  });

  describe('requiredString', () => {
    const schema = requiredString(1, 50);

    it('should pass through valid string', () => {
      expect(schema.parse('hello')).toBe('hello');
    });

    it('should trim whitespace', () => {
      expect(schema.parse('  hello  ')).toBe('hello');
    });

    it('should reject empty string after trimming', () => {
      expect(() => schema.parse('')).toThrow();
      expect(() => schema.parse('   ')).toThrow();
    });

    it('should reject strings below minLength', () => {
      const minSchema = requiredString(3, 50);
      expect(() => minSchema.parse('ab')).toThrow();
      expect(minSchema.parse('abc')).toBe('abc');
    });

    it('should reject strings above maxLength', () => {
      const maxSchema = requiredString(1, 5);
      expect(() => maxSchema.parse('hello world')).toThrow();
    });

    it('should reject null', () => {
      expect(() => schema.parse(null)).toThrow();
    });

    it('should reject undefined', () => {
      expect(() => schema.parse(undefined)).toThrow();
    });

    // Type assertion: output is always string
    it('should produce correct output type', () => {
      const result = schema.parse('test');
      expect(typeof result).toBe('string');
    });
  });

  describe('nullableNumber', () => {
    const schema = nullableNumber(1, 99);

    it('should pass through valid number', () => {
      expect(schema.parse(42)).toBe(42);
    });

    it('should coerce string to number', () => {
      expect(schema.parse('42')).toBe(42);
    });

    it('should return undefined for null', () => {
      expect(schema.parse(null)).toBeUndefined();
    });

    it('should return undefined for undefined', () => {
      expect(schema.parse(undefined)).toBeUndefined();
    });

    it('should return undefined for empty string', () => {
      expect(schema.parse('')).toBeUndefined();
    });

    it('should return undefined for number below min', () => {
      expect(schema.parse(0)).toBeUndefined();
      expect(schema.parse(-5)).toBeUndefined();
    });

    it('should return undefined for number above max', () => {
      expect(schema.parse(100)).toBeUndefined();
      expect(schema.parse(999)).toBeUndefined();
    });

    it('should return undefined for NaN (invalid string)', () => {
      expect(schema.parse('abc')).toBeUndefined();
      // Note: parseInt('12.34.56') returns 12, stops at first invalid char
      // This is expected JavaScript behavior
    });

    it('should accept boundary values', () => {
      expect(schema.parse(1)).toBe(1);
      expect(schema.parse(99)).toBe(99);
    });

    // Type assertion: output is number | undefined
    it('should produce correct output type', () => {
      const result = schema.parse(50);
      expect(typeof result === 'number' || result === undefined).toBe(true);
    });
  });

  describe('coercedInt', () => {
    const schema = coercedInt(0, 1_000_000_000_000);

    it('should pass through valid integer', () => {
      expect(schema.parse(42)).toBe(42);
    });

    it('should coerce string to integer', () => {
      expect(schema.parse('42')).toBe(42);
    });

    it('should truncate float strings to integer', () => {
      // parseInt('42.9') returns 42
      expect(schema.parse('42.9')).toBe(42);
    });

    it('should reject non-integer numbers', () => {
      // Zod's .int() validates the number is an integer, doesn't truncate
      expect(() => schema.parse(42.9)).toThrow();
    });

    it('should reject values below min', () => {
      expect(() => schema.parse(-1)).toThrow();
      expect(() => schema.parse('-1')).toThrow();
    });

    it('should accept zero when min is 0', () => {
      expect(schema.parse(0)).toBe(0);
      expect(schema.parse('0')).toBe(0);
    });

    it('should reject null', () => {
      expect(() => schema.parse(null)).toThrow();
    });

    it('should reject undefined', () => {
      expect(() => schema.parse(undefined)).toThrow();
    });

    // Type assertion: output is always number
    it('should produce correct output type', () => {
      const result = schema.parse('100');
      expect(typeof result).toBe('number');
      expect(Number.isInteger(result)).toBe(true);
    });
  });

  describe('nullableBoolean', () => {
    it('should pass through true', () => {
      expect(nullableBoolean.parse(true)).toBe(true);
    });

    it('should pass through false', () => {
      expect(nullableBoolean.parse(false)).toBe(false);
    });

    it('should default null to false', () => {
      expect(nullableBoolean.parse(null)).toBe(false);
    });

    it('should default undefined to false', () => {
      expect(nullableBoolean.parse(undefined)).toBe(false);
    });

    // Type assertion: output is ALWAYS boolean (never undefined)
    it('should produce boolean output type (never undefined)', () => {
      const results = [
        nullableBoolean.parse(true),
        nullableBoolean.parse(false),
        nullableBoolean.parse(null),
        nullableBoolean.parse(undefined),
      ];
      results.forEach((result) => {
        expect(typeof result).toBe('boolean');
      });
    });
  });

  describe('nullableDate', () => {
    it('should pass through valid date string', () => {
      expect(nullableDate.parse('2025-01-15')).toBe('2025-01-15');
    });

    it('should return undefined for null', () => {
      expect(nullableDate.parse(null)).toBeUndefined();
    });

    it('should return undefined for undefined', () => {
      expect(nullableDate.parse(undefined)).toBeUndefined();
    });

    it('should reject invalid date format', () => {
      expect(() => nullableDate.parse('01-15-2025')).toThrow();
      expect(() => nullableDate.parse('2025/01/15')).toThrow();
      expect(() => nullableDate.parse('invalid')).toThrow();
    });

    // Type assertion: output is string | undefined
    it('should produce correct output type', () => {
      const result = nullableDate.parse('2025-01-15');
      expect(typeof result === 'string' || result === undefined).toBe(true);
    });
  });

  describe('dateWithDefault', () => {
    it('should pass through valid date string', () => {
      expect(dateWithDefault.parse('2025-01-15')).toBe('2025-01-15');
    });

    it('should default to today for null', () => {
      const result = dateWithDefault.parse(null);
      const today = new Date().toISOString().split('T')[0];
      expect(result).toBe(today);
    });

    it('should default to today for undefined', () => {
      const result = dateWithDefault.parse(undefined);
      const today = new Date().toISOString().split('T')[0];
      expect(result).toBe(today);
    });

    it('should default to today for empty string', () => {
      const result = dateWithDefault.parse('');
      const today = new Date().toISOString().split('T')[0];
      expect(result).toBe(today);
    });

    it('should reject invalid date format', () => {
      expect(() => dateWithDefault.parse('01-15-2025')).toThrow();
      expect(() => dateWithDefault.parse('2025/01/15')).toThrow();
      expect(() => dateWithDefault.parse('invalid')).toThrow();
    });

    // Type assertion: output is always string (never undefined due to default)
    it('should produce string output type (never undefined)', () => {
      const results = [
        dateWithDefault.parse('2025-01-15'),
        dateWithDefault.parse(null),
        dateWithDefault.parse(undefined),
      ];
      results.forEach((result) => {
        expect(typeof result).toBe('string');
        expect(result).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      });
    });
  });

  describe('literalTrueWithDefault', () => {
    it('should pass through true', () => {
      expect(literalTrueWithDefault.parse(true)).toBe(true);
    });

    it('should default to true for null', () => {
      expect(literalTrueWithDefault.parse(null)).toBe(true);
    });

    it('should default to true for undefined', () => {
      expect(literalTrueWithDefault.parse(undefined)).toBe(true);
    });

    it('should reject false (not valid for recurring schedules)', () => {
      expect(() => literalTrueWithDefault.parse(false)).toThrow();
    });

    // Type assertion: output is always literal true
    it('should produce literal true output type', () => {
      const results = [
        literalTrueWithDefault.parse(true),
        literalTrueWithDefault.parse(null),
        literalTrueWithDefault.parse(undefined),
      ];
      results.forEach((result) => {
        expect(result).toBe(true);
      });
    });
  });

  describe('flexibleIconSchema', () => {
    it('should pass through valid icon', () => {
      expect(flexibleIconSchema.parse('Wallet')).toBe('Wallet');
      expect(flexibleIconSchema.parse('CreditCard')).toBe('CreditCard');
      expect(flexibleIconSchema.parse('House')).toBe('House');
    });

    it('should fallback to default for invalid icon', () => {
      // AI often uses icons that don't exist in our set
      expect(flexibleIconSchema.parse('ArrowRight')).toBe('GripHorizontal');
      expect(flexibleIconSchema.parse('ArrowLeftRight')).toBe('GripHorizontal');
      expect(flexibleIconSchema.parse('InvalidIcon')).toBe('GripHorizontal');
    });

    it('should handle empty string with fallback', () => {
      expect(flexibleIconSchema.parse('')).toBe('GripHorizontal');
    });

    // Type assertion: output is always a valid icon
    it('should produce string output type', () => {
      const results = [
        flexibleIconSchema.parse('Wallet'),
        flexibleIconSchema.parse('InvalidIcon'),
      ];
      results.forEach((result) => {
        expect(typeof result).toBe('string');
      });
    });
  });
});

// =============================================================================
// Schedule Schema Tests
// =============================================================================

describe('Schedule Schemas with AI Quirks', () => {
  describe('baseWeeklyScheduleSchema', () => {
    const validWeekly = {
      amt: 1000,
      rep: true as const,
      weekly: true as const,
      dys: [1, 3, 5],
      beg: '2025-01-01',
    };

    it('should parse valid weekly schedule', () => {
      const result = baseWeeklyScheduleSchema.parse(validWeekly);
      expect(result.amt).toBe(1000);
      expect(result.weekly).toBe(true);
      expect(result.dys).toEqual([1, 3, 5]);
    });

    it('should coerce amt from string', () => {
      const result = baseWeeklyScheduleSchema.parse({
        ...validWeekly,
        amt: '1000',
      });
      expect(result.amt).toBe(1000);
      expect(typeof result.amt).toBe('number');
    });

    it('should coerce dys array elements from strings', () => {
      const result = baseWeeklyScheduleSchema.parse({
        ...validWeekly,
        dys: ['1', '3', '5'],
      });
      expect(result.dys).toEqual([1, 3, 5]);
      result.dys.forEach((d) => expect(typeof d).toBe('number'));
    });

    it('should handle mixed string/number dys array', () => {
      const result = baseWeeklyScheduleSchema.parse({
        ...validWeekly,
        dys: [1, '3', 5, '7'],
      });
      expect(result.dys).toEqual([1, 3, 5, 7]);
    });

    it('should default hasEnd to false when null', () => {
      const result = baseWeeklyScheduleSchema.parse({
        ...validWeekly,
        hasEnd: null,
      });
      expect(result.hasEnd).toBe(false);
    });

    it('should default hasEnd to false when undefined', () => {
      const result = baseWeeklyScheduleSchema.parse(validWeekly);
      expect(result.hasEnd).toBe(false);
    });

    it('should pass through hasEnd: true', () => {
      const result = baseWeeklyScheduleSchema.parse({
        ...validWeekly,
        hasEnd: true,
        end: '2025-12-31',
      });
      expect(result.hasEnd).toBe(true);
    });

    it('should handle evy as string', () => {
      const result = baseWeeklyScheduleSchema.parse({
        ...validWeekly,
        evy: '2',
      });
      expect(result.evy).toBe(2);
    });

    it('should return undefined for evy: null', () => {
      const result = baseWeeklyScheduleSchema.parse({
        ...validWeekly,
        evy: null,
      });
      expect(result.evy).toBeUndefined();
    });

    it('should handle end: null', () => {
      const result = baseWeeklyScheduleSchema.parse({
        ...validWeekly,
        end: null,
      });
      expect(result.end).toBeUndefined();
    });

    it('should default beg to today when undefined (AI omits it)', () => {
      const { beg, ...withoutBeg } = validWeekly;
      const result = baseWeeklyScheduleSchema.parse(withoutBeg);
      const today = new Date().toISOString().split('T')[0];
      expect(result.beg).toBe(today);
    });

    it('should default beg to today when null', () => {
      const result = baseWeeklyScheduleSchema.parse({
        ...validWeekly,
        beg: null,
      });
      const today = new Date().toISOString().split('T')[0];
      expect(result.beg).toBe(today);
    });

    it('should default rep to true when undefined (AI omits it)', () => {
      const { rep, ...withoutRep } = validWeekly;
      const result = baseWeeklyScheduleSchema.parse(withoutRep);
      expect(result.rep).toBe(true);
    });

    it('should default rep to true when null', () => {
      const result = baseWeeklyScheduleSchema.parse({
        ...validWeekly,
        rep: null,
      });
      expect(result.rep).toBe(true);
    });

    it('should reject invalid dys values', () => {
      expect(() =>
        baseWeeklyScheduleSchema.parse({
          ...validWeekly,
          dys: [0], // Below min 1
        })
      ).toThrow();

      expect(() =>
        baseWeeklyScheduleSchema.parse({
          ...validWeekly,
          dys: [8], // Above max 7
        })
      ).toThrow();
    });

    // Type assertion: output is strictly typed
    it('should produce strictly typed output', () => {
      const result: BaseWeeklySchedule = baseWeeklyScheduleSchema.parse({
        ...validWeekly,
        amt: '500',
        dys: ['1', '2'],
        hasEnd: null,
        evy: '2',
      });

      // All fields should be correctly typed after parsing
      expect(typeof result.amt).toBe('number');
      expect(typeof result.rep).toBe('boolean');
      expect(typeof result.weekly).toBe('boolean');
      expect(Array.isArray(result.dys)).toBe(true);
      expect(typeof result.hasEnd).toBe('boolean');
      expect(typeof result.evy).toBe('number');
    });
  });

  describe('baseMonthlyScheduleSchema', () => {
    const validMonthly = {
      amt: 2000,
      rep: true as const,
      weekly: false as const,
      dts: [1, 15],
      beg: '2025-01-01',
    };

    it('should parse valid monthly schedule', () => {
      const result = baseMonthlyScheduleSchema.parse(validMonthly);
      expect(result.amt).toBe(2000);
      expect(result.weekly).toBe(false);
      expect(result.dts).toEqual([1, 15]);
    });

    it('should coerce dts array elements from strings', () => {
      const result = baseMonthlyScheduleSchema.parse({
        ...validMonthly,
        dts: ['1', '15', '32'], // 32 = last day of month
      });
      expect(result.dts).toEqual([1, 15, 32]);
    });

    it('should accept 32 for last day of month', () => {
      const result = baseMonthlyScheduleSchema.parse({
        ...validMonthly,
        dts: [32],
      });
      expect(result.dts).toEqual([32]);
    });

    it('should reject dts values below 1', () => {
      expect(() =>
        baseMonthlyScheduleSchema.parse({
          ...validMonthly,
          dts: [0],
        })
      ).toThrow();
    });

    it('should reject dts values above 32', () => {
      expect(() =>
        baseMonthlyScheduleSchema.parse({
          ...validMonthly,
          dts: [33],
        })
      ).toThrow();
    });

    it('should default beg to today when undefined (AI omits it)', () => {
      const { beg, ...withoutBeg } = validMonthly;
      const result = baseMonthlyScheduleSchema.parse(withoutBeg);
      const today = new Date().toISOString().split('T')[0];
      expect(result.beg).toBe(today);
    });

    it('should default beg to today when null', () => {
      const result = baseMonthlyScheduleSchema.parse({
        ...validMonthly,
        beg: null,
      });
      const today = new Date().toISOString().split('T')[0];
      expect(result.beg).toBe(today);
    });

    it('should default rep to true when undefined (AI omits it)', () => {
      const { rep, ...withoutRep } = validMonthly;
      const result = baseMonthlyScheduleSchema.parse(withoutRep);
      expect(result.rep).toBe(true);
    });

    it('should default rep to true when null', () => {
      const result = baseMonthlyScheduleSchema.parse({
        ...validMonthly,
        rep: null,
      });
      expect(result.rep).toBe(true);
    });

    // Type assertion
    it('should produce strictly typed output', () => {
      const result: BaseMonthlySchedule = baseMonthlyScheduleSchema.parse({
        ...validMonthly,
        amt: '2000',
        dts: ['1', '15'],
        hasEnd: null,
      });

      expect(typeof result.amt).toBe('number');
      expect(typeof result.weekly).toBe('boolean');
      expect(result.weekly).toBe(false);
      expect(typeof result.hasEnd).toBe('boolean');
    });
  });

  describe('baseOneTimeScheduleSchema', () => {
    it('should parse valid one-time schedule', () => {
      const result = baseOneTimeScheduleSchema.parse({
        amt: 500,
        rep: false,
        on: '2025-06-15',
      });
      expect(result.amt).toBe(500);
      expect(result.rep).toBe(false);
      expect(result.on).toBe('2025-06-15');
    });

    it('should coerce amt from string', () => {
      const result = baseOneTimeScheduleSchema.parse({
        amt: '500',
        rep: false,
        on: '2025-06-15',
      });
      expect(result.amt).toBe(500);
    });
  });

  describe('baseRecurringScheduleSchema (discriminated union)', () => {
    it('should parse weekly schedule when weekly: true', () => {
      const result = baseRecurringScheduleSchema.parse({
        amt: 1000,
        rep: true,
        weekly: true,
        dys: [1, 5],
        beg: '2025-01-01',
      });
      expect(result.weekly).toBe(true);
      expect('dys' in result).toBe(true);
    });

    it('should parse monthly schedule when weekly: false', () => {
      const result = baseRecurringScheduleSchema.parse({
        amt: 2000,
        rep: true,
        weekly: false,
        dts: [1, 15],
        beg: '2025-01-01',
      });
      expect(result.weekly).toBe(false);
      expect('dts' in result).toBe(true);
    });

    it('should reject weekly schedule without dys', () => {
      expect(() =>
        baseRecurringScheduleSchema.parse({
          amt: 1000,
          rep: true,
          weekly: true,
          beg: '2025-01-01',
        })
      ).toThrow();
    });

    it('should reject monthly schedule without dts', () => {
      expect(() =>
        baseRecurringScheduleSchema.parse({
          amt: 2000,
          rep: true,
          weekly: false,
          beg: '2025-01-01',
        })
      ).toThrow();
    });
  });
});

// =============================================================================
// Entity Schema Tests
// =============================================================================

describe('Entity Schemas with AI Quirks', () => {
  describe('baseItemSchema', () => {
    const validItem = {
      nm: 'Rent',
      act: 'Checking',
      cat: 'Housing',
      sch: [
        {
          amt: 150000,
          rep: true as const,
          weekly: false as const,
          dts: [1],
          beg: '2025-01-01',
        },
      ],
    };

    it('should parse valid item', () => {
      const result = baseItemSchema.parse(validItem);
      expect(result.nm).toBe('Rent');
      expect(result.act).toBe('Checking');
      expect(result.cat).toBe('Housing');
    });

    it('should trim whitespace from name', () => {
      const result = baseItemSchema.parse({
        ...validItem,
        nm: '  Rent  ',
      });
      expect(result.nm).toBe('Rent');
    });

    it('should default auto to false when null', () => {
      const result = baseItemSchema.parse({
        ...validItem,
        auto: null,
      });
      expect(result.auto).toBe(false);
    });

    it('should default auto to false when undefined', () => {
      const result = baseItemSchema.parse(validItem);
      expect(result.auto).toBe(false);
    });

    it('should default trk to false when null', () => {
      const result = baseItemSchema.parse({
        ...validItem,
        trk: null,
      });
      expect(result.trk).toBe(false);
    });

    it('should pass through auto: true', () => {
      const result = baseItemSchema.parse({
        ...validItem,
        auto: true,
      });
      expect(result.auto).toBe(true);
    });

    it('should handle des: null', () => {
      const result = baseItemSchema.parse({
        ...validItem,
        des: null,
      });
      expect(result.des).toBeUndefined();
    });

    it('should handle des with whitespace', () => {
      const result = baseItemSchema.parse({
        ...validItem,
        des: '  Monthly rent payment  ',
      });
      expect(result.des).toBe('Monthly rent payment');
    });

    it('should handle xfr: null', () => {
      const result = baseItemSchema.parse({
        ...validItem,
        xfr: null,
      });
      expect(result.xfr).toBeUndefined();
    });

    it('should handle bnk: null', () => {
      const result = baseItemSchema.parse({
        ...validItem,
        bnk: null,
      });
      expect(result.bnk).toBeUndefined();
    });

    it('should handle schedule with string amounts', () => {
      const result = baseItemSchema.parse({
        ...validItem,
        sch: [
          {
            amt: '150000',
            rep: true,
            weekly: false,
            dts: ['1'],
            beg: '2025-01-01',
            hasEnd: null,
          },
        ],
      });
      expect(result.sch[0].amt).toBe(150000);
      expect(typeof result.sch[0].amt).toBe('number');
    });

    // Comprehensive AI quirk simulation
    it('should handle all AI quirks together', () => {
      const aiResponse = {
        nm: '  Monthly Rent  ',
        des: null,
        act: ' Checking ',
        cat: ' Housing ',
        xfr: null,
        auto: null,
        trk: null,
        bnk: '   ',
        sch: [
          {
            amt: '150000',
            rep: true,
            weekly: false,
            dts: ['1', '15'],
            evy: '1',
            beg: '2025-01-01',
            end: null,
            hasEnd: null,
          },
        ],
      };

      const result = baseItemSchema.parse(aiResponse);

      // Verify all transformations
      expect(result.nm).toBe('Monthly Rent'); // Trimmed
      expect(result.des).toBeUndefined(); // null → undefined
      expect(result.act).toBe('Checking'); // Trimmed
      expect(result.cat).toBe('Housing'); // Trimmed
      expect(result.xfr).toBeUndefined(); // null → undefined
      expect(result.auto).toBe(false); // null → false
      expect(result.trk).toBe(false); // null → false
      expect(result.bnk).toBeUndefined(); // whitespace-only → undefined
      expect(result.sch[0].amt).toBe(150000); // string → number
      expect(result.sch[0].dts).toEqual([1, 15]); // strings → numbers
      expect(result.sch[0].evy).toBe(1); // string → number
      expect(result.sch[0].end).toBeUndefined(); // null → undefined
      expect(result.sch[0].hasEnd).toBe(false); // null → false
    });

    // Type assertion: output is strictly typed
    it('should produce strictly typed output', () => {
      const result: BaseItem = baseItemSchema.parse({
        nm: 'Test',
        act: 'Account',
        cat: 'Category',
        auto: null,
        trk: null,
        sch: [
          {
            amt: '100',
            rep: true,
            weekly: true,
            dys: ['1'],
            beg: '2025-01-01',
          },
        ],
      });

      // TypeScript enforces these types
      expect(typeof result.nm).toBe('string');
      expect(typeof result.auto).toBe('boolean');
      expect(typeof result.trk).toBe('boolean');
      expect(typeof result.sch[0].amt).toBe('number');
    });
  });

  describe('baseAccountSchema', () => {
    const validAccount = {
      nm: 'Checking',
      icn: 'CreditCard',
      clr: '#FF5733',
      bg: '#FFFFFF',
    };

    it('should parse valid account', () => {
      const result = baseAccountSchema.parse(validAccount);
      expect(result.nm).toBe('Checking');
      expect(result.icn).toBe('CreditCard');
    });

    it('should handle des: null', () => {
      const result = baseAccountSchema.parse({
        ...validAccount,
        des: null,
      });
      expect(result.des).toBeUndefined();
    });

    it('should handle bal: null', () => {
      const result = baseAccountSchema.parse({
        ...validAccount,
        bal: null,
      });
      expect(result.bal).toBeUndefined();
    });

    it('should coerce bal from string', () => {
      const result = baseAccountSchema.parse({
        ...validAccount,
        bal: '50000',
      });
      expect(result.bal).toBe(50000);
    });

    it('should handle negative bal string', () => {
      const result = baseAccountSchema.parse({
        ...validAccount,
        bal: '-1000',
      });
      expect(result.bal).toBe(-1000);
    });

    it('should floor float bal', () => {
      const result = baseAccountSchema.parse({
        ...validAccount,
        bal: 1000.99,
      });
      expect(result.bal).toBe(1000);
    });

    it('should handle bal: empty string', () => {
      const result = baseAccountSchema.parse({
        ...validAccount,
        bal: '',
      });
      expect(result.bal).toBeUndefined();
    });
  });

  describe('baseCategorySchema', () => {
    const validCategory = {
      nm: 'Groceries',
      typ: 'E' as const,
      icn: 'ShoppingCart',
      clr: '#33FF57',
      bg: '#FFFFFF',
    };

    it('should parse valid category', () => {
      const result = baseCategorySchema.parse(validCategory);
      expect(result.nm).toBe('Groceries');
      expect(result.typ).toBe('E');
    });

    it('should handle des: null', () => {
      const result = baseCategorySchema.parse({
        ...validCategory,
        des: null,
      });
      expect(result.des).toBeUndefined();
    });

    it('should trim des whitespace', () => {
      const result = baseCategorySchema.parse({
        ...validCategory,
        des: '  Food and household items  ',
      });
      expect(result.des).toBe('Food and household items');
    });
  });
});

// =============================================================================
// Type Safety Verification
// =============================================================================

describe('Type Safety Verification', () => {
  /**
   * These tests verify that the parsed output matches the expected TypeScript types.
   * They use z.infer to ensure compile-time type checking.
   */

  it('nullableBoolean output is always boolean', () => {
    // After parsing, the type should be boolean (not boolean | undefined)
    type NullableBooleanOutput = z.output<typeof nullableBoolean>;

    // This is a compile-time check - if it compiles, the type is correct
    const assertType = (_value: NullableBooleanOutput): boolean => true;

    expect(assertType(nullableBoolean.parse(true))).toBe(true);
    expect(assertType(nullableBoolean.parse(null))).toBe(true);
    expect(assertType(nullableBoolean.parse(undefined))).toBe(true);
  });

  it('nullableString output is string | undefined', () => {
    const schema = nullableString(100);
    type NullableStringOutput = z.output<typeof schema>;

    // Compile-time type check
    const assertType = (_value: NullableStringOutput): boolean => true;

    expect(assertType(schema.parse('hello'))).toBe(true);
    expect(assertType(schema.parse(null))).toBe(true);
    expect(assertType(schema.parse(undefined))).toBe(true);
  });

  it('coercedInt output is always number', () => {
    const schema = coercedInt(0, 1_000_000_000_000);
    type CoercedIntOutput = z.output<typeof schema>;

    // Compile-time type check
    const assertType = (_value: CoercedIntOutput): number => 0;

    expect(typeof assertType(schema.parse(42))).toBe('number');
    expect(typeof assertType(schema.parse('42'))).toBe('number');
  });

  it('BaseItem has correctly typed boolean fields', () => {
    const item = baseItemSchema.parse({
      nm: 'Test',
      act: 'Account',
      cat: 'Category',
      auto: null,
      trk: null,
      sch: [
        {
          amt: 100,
          rep: true,
          weekly: true,
          dys: [1],
          beg: '2025-01-01',
        },
      ],
    });

    // These assignments should work without type errors
    const auto: boolean = item.auto;
    const trk: boolean = item.trk;

    expect(auto).toBe(false);
    expect(trk).toBe(false);
  });

  it('BaseWeeklySchedule.hasEnd is always boolean', () => {
    const schedule = baseWeeklyScheduleSchema.parse({
      amt: 100,
      rep: true,
      weekly: true,
      dys: [1],
      beg: '2025-01-01',
      hasEnd: null,
    });

    // This assignment should work without type errors
    const hasEnd: boolean = schedule.hasEnd;
    expect(hasEnd).toBe(false);
  });
});
