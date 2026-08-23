/**
 * logDetail unit tests: the two pure builders of the technical detail the
 * in-app error log records beside a danger toast (an Error's name + stack;
 * an API error's sanitized code, differing raw message and HTTP status).
 */

import { describe, expect, it } from 'vitest';
import { logDetailForApiError, logDetailForError } from './logDetail';

/**
 * The shape ApiClient throws on the dominant failure path (an Error carrying
 * the sanitized code). Declared here rather than imported: ApiClient pulls in
 * the Firebase config, and the duck-typed `code` is all the builder reads.
 */
class SanitizedApiError extends Error {
  constructor(
    message: string,
    public code: string,
  ) {
    super(message);
    this.name = 'SanitizedApiError';
  }
}

describe('logDetailForError', () => {
  it('an Error carries its name and stack', () => {
    const error = new RangeError('out of range');
    expect(logDetailForError(error)).toEqual({
      name: 'RangeError',
      detail: error.stack,
    });
  });

  it('an Error without a stack falls back to its message', () => {
    const error = new Error('no stack');
    error.stack = undefined;
    expect(logDetailForError(error)).toEqual({
      name: 'Error',
      detail: 'no stack',
    });
  });

  it('a string or anything else carries nothing beyond the message', () => {
    expect(logDetailForError('plain')).toEqual({ name: 'Error', detail: null });
    expect(logDetailForError(undefined)).toEqual({
      name: 'Error',
      detail: null,
    });
    expect(logDetailForError({ weird: true })).toEqual({
      name: 'Error',
      detail: null,
    });
  });
});

describe('logDetailForApiError', () => {
  const sanitized = { message: 'Shown to the user.', code: 'UNKNOWN_ERROR' };

  it('prefers the code the raw error already carries over the re-sanitized one', () => {
    const raw = new SanitizedApiError('Shown to the user.', 'SERVER_ERROR');
    expect(logDetailForApiError(raw, sanitized)).toEqual({
      name: 'SERVER_ERROR',
      detail: 'SERVER_ERROR',
    });
  });

  it('falls back to the sanitized code and adds the raw message only when it differs', () => {
    expect(
      logDetailForApiError(new Error('Shown to the user.'), sanitized),
    ).toEqual({
      name: 'UNKNOWN_ERROR',
      detail: 'UNKNOWN_ERROR',
    });
    expect(logDetailForApiError(new Error('raw internals'), sanitized)).toEqual(
      {
        name: 'UNKNOWN_ERROR',
        detail: 'UNKNOWN_ERROR\nraw internals',
      },
    );
  });

  it('appends HTTP <status> when the raw error carries response.status', () => {
    expect(
      logDetailForApiError(
        { response: { status: 429 } },
        { message: 'Too many requests.', code: 'RATE_LIMITED' },
      ),
    ).toEqual({ name: 'RATE_LIMITED', detail: 'RATE_LIMITED\nHTTP 429' });
  });

  it('copes with a null or non-object error', () => {
    expect(logDetailForApiError(null, sanitized)).toEqual({
      name: 'UNKNOWN_ERROR',
      detail: 'UNKNOWN_ERROR',
    });
    expect(logDetailForApiError('a string', sanitized)).toEqual({
      name: 'UNKNOWN_ERROR',
      detail: 'UNKNOWN_ERROR',
    });
  });
});
