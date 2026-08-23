import { describe, it, expect } from 'vitest';
import {
  FRONTEND_ERROR_MESSAGE_MAX,
  FRONTEND_ERROR_NAME_MAX,
  FRONTEND_ERROR_NOTE_MAX,
  FRONTEND_ERROR_STACK_MAX,
  FRONTEND_ERROR_URL_MAX,
  frontendErrorListResponseSchema,
  frontendErrorRecordSchema,
  frontendErrorSchema,
} from './frontend-error.schema';
// The source barrel, NOT the package entry: `@my-eb-app/shared/schemas`
// resolves to `dist` and would compare two different module instances.
import { frontendErrorSchema as barrelFrontendErrorSchema } from './index';

/** The seven fields the automatic senders post today (milestone D2). */
const automaticPayload = {
  error_name: 'TypeError',
  error_message: 'Cannot read properties of undefined',
  error_stack: 'TypeError: Cannot read properties of undefined\n    at x',
  component_stack: null,
  url: 'https://app.example.test/budgets',
  user_agent: 'Mozilla/5.0',
  app_version: '1.9.1179',
};

const record = {
  id: '6f4e819e-3590-49cd-a773-a25a1fe36ea3',
  error_name: 'SERVER_ERROR',
  error_message: 'Server error. Please try again later.',
  error_stack: null,
  component_stack: null,
  url: 'https://app.example.test/budgets',
  user_agent: 'Mozilla/5.0',
  app_version: '1.9.1179',
  user_note: 'I was saving a budget',
  user_reported: true,
  created_at: '2026-08-23T10:15:00.000Z',
};

describe('frontendErrorSchema (POST body)', () => {
  it('parses the automatic payload without the two new fields (D2: unchanged)', () => {
    const result = frontendErrorSchema.safeParse(automaticPayload);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toEqual(automaticPayload);
      expect('user_note' in result.data).toBe(false);
      expect('user_reported' in result.data).toBe(false);
    }
  });

  it('parses a report with a note and user_reported: true', () => {
    const result = frontendErrorSchema.safeParse({
      ...automaticPayload,
      user_note: 'I pressed save twice',
      user_reported: true,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.user_note).toBe('I pressed save twice');
      expect(result.data.user_reported).toBe(true);
    }
  });

  it('exposes the note cap as FRONTEND_ERROR_NOTE_MAX = 2000', () => {
    expect(FRONTEND_ERROR_NOTE_MAX).toBe(2000);
  });

  it('exposes the name, message, stack and url caps the report builder truncates to (the original caps, unchanged)', () => {
    expect(FRONTEND_ERROR_NAME_MAX).toBe(255);
    expect(FRONTEND_ERROR_MESSAGE_MAX).toBe(2000);
    expect(FRONTEND_ERROR_STACK_MAX).toBe(10000);
    expect(FRONTEND_ERROR_URL_MAX).toBe(2000);
  });

  it('accepts a note of exactly the cap and refuses one character more', () => {
    const atCap = frontendErrorSchema.safeParse({
      ...automaticPayload,
      user_note: 'n'.repeat(FRONTEND_ERROR_NOTE_MAX),
    });
    expect(atCap.success).toBe(true);

    const overCap = frontendErrorSchema.safeParse({
      ...automaticPayload,
      user_note: 'n'.repeat(FRONTEND_ERROR_NOTE_MAX + 1),
    });
    expect(overCap.success).toBe(false);
    if (!overCap.success) {
      expect(overCap.error.issues[0]?.path).toEqual(['user_note']);
    }
  });

  it('trims a padded note', () => {
    const result = frontendErrorSchema.safeParse({
      ...automaticPayload,
      user_note: '   what I was doing   ',
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.user_note).toBe('what I was doing');
    }
  });

  it('parses an empty note (the repository normalises it to NULL)', () => {
    const result = frontendErrorSchema.safeParse({
      ...automaticPayload,
      user_note: '',
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.user_note).toBe('');
    }
  });

  it('parses an explicit null note', () => {
    const result = frontendErrorSchema.safeParse({
      ...automaticPayload,
      user_note: null,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.user_note).toBeNull();
    }
  });

  it("refuses user_reported: 'yes' (boolean only, no coercion)", () => {
    const result = frontendErrorSchema.safeParse({
      ...automaticPayload,
      user_reported: 'yes',
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(['user_reported']);
    }
  });

  it('keeps every original cap unchanged (D2)', () => {
    const tooLong = (field: keyof typeof automaticPayload, length: number) =>
      frontendErrorSchema.safeParse({
        ...automaticPayload,
        [field]: 'x'.repeat(length),
      }).success;

    expect(tooLong('error_name', 255)).toBe(true);
    expect(tooLong('error_name', 256)).toBe(false);
    expect(tooLong('error_message', 2000)).toBe(true);
    expect(tooLong('error_message', 2001)).toBe(false);
    expect(tooLong('error_stack', 10000)).toBe(true);
    expect(tooLong('error_stack', 10001)).toBe(false);
    expect(tooLong('component_stack', 10000)).toBe(true);
    expect(tooLong('component_stack', 10001)).toBe(false);
    expect(tooLong('url', 2000)).toBe(true);
    expect(tooLong('url', 2001)).toBe(false);
    expect(tooLong('user_agent', 500)).toBe(true);
    expect(tooLong('user_agent', 501)).toBe(false);
    expect(tooLong('app_version', 50)).toBe(true);
    expect(tooLong('app_version', 51)).toBe(false);
  });

  it('still requires error_name, error_message and url', () => {
    for (const required of ['error_name', 'error_message', 'url'] as const) {
      const { [required]: _omitted, ...rest } = automaticPayload;
      expect(frontendErrorSchema.safeParse(rest).success).toBe(false);
    }
  });
});

describe('frontendErrorRecordSchema (GET row)', () => {
  it('parses a full row', () => {
    const result = frontendErrorRecordSchema.safeParse(record);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toEqual(record);
    }
  });

  it('refuses a missing created_at', () => {
    const { created_at: _omitted, ...rest } = record;
    const result = frontendErrorRecordSchema.safeParse(rest);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(['created_at']);
    }
  });

  it('refuses a non-uuid id', () => {
    const result = frontendErrorRecordSchema.safeParse({
      ...record,
      id: 'not-a-uuid',
    });
    expect(result.success).toBe(false);
  });

  it('requires user_reported as a boolean and allows null for the nullable columns', () => {
    const nullable = frontendErrorRecordSchema.safeParse({
      ...record,
      error_stack: null,
      component_stack: null,
      user_agent: null,
      app_version: null,
      user_note: null,
      user_reported: false,
    });
    expect(nullable.success).toBe(true);

    const missingFlag = frontendErrorRecordSchema.safeParse({
      ...record,
      user_reported: undefined,
    });
    expect(missingFlag.success).toBe(false);
  });
});

describe('frontendErrorListResponseSchema', () => {
  it('parses { errors: [] } and a list of rows', () => {
    expect(
      frontendErrorListResponseSchema.safeParse({ errors: [] }).success,
    ).toBe(true);
    expect(
      frontendErrorListResponseSchema.safeParse({ errors: [record, record] })
        .success,
    ).toBe(true);
  });

  it('refuses a body without errors', () => {
    expect(frontendErrorListResponseSchema.safeParse({}).success).toBe(false);
  });
});

describe('schemas/index re-export', () => {
  it('exports the same frontendErrorSchema object (existing imports are unchanged)', () => {
    expect(barrelFrontendErrorSchema).toBe(frontendErrorSchema);
  });
});
