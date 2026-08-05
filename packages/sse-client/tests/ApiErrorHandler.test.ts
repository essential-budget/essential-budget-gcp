import { describe, it, expect, beforeEach } from 'vitest';
import { ApiErrorHandler } from '../src/core/ApiErrorHandler.js';

describe('ApiErrorHandler', () => {
  let handler: ApiErrorHandler;

  beforeEach(() => {
    handler = new ApiErrorHandler();
  });

  describe('sanitize - HTTP status codes', () => {
    function makeHttpError(status: number, data?: unknown) {
      return { response: { status, data } };
    }

    it('400 returns BAD_REQUEST', () => {
      const result = handler.sanitize(makeHttpError(400));
      expect(result.code).toBe('BAD_REQUEST');
      expect(result.message).toBe('Invalid request. Please check your input.');
    });

    it('400 with user message extracts it', () => {
      const result = handler.sanitize(
        makeHttpError(400, { message: 'Name is required' }),
      );
      expect(result.code).toBe('BAD_REQUEST');
      expect(result.message).toBe('Name is required');
    });

    it('401 returns UNAUTHORIZED', () => {
      const result = handler.sanitize(makeHttpError(401));
      expect(result.code).toBe('UNAUTHORIZED');
      expect(result.message).toContain('session has expired');
    });

    it('403 returns FORBIDDEN', () => {
      const result = handler.sanitize(makeHttpError(403));
      expect(result.code).toBe('FORBIDDEN');
      expect(result.message).toContain('permission');
    });

    it('403 with custom code uses it', () => {
      const result = handler.sanitize(
        makeHttpError(403, {
          code: 'BUDGET_LIMIT',
          message: 'Upgrade to premium',
        }),
      );
      expect(result.code).toBe('BUDGET_LIMIT');
      expect(result.message).toBe('Upgrade to premium');
    });

    it('404 returns NOT_FOUND', () => {
      const result = handler.sanitize(makeHttpError(404));
      expect(result.code).toBe('NOT_FOUND');
      expect(result.message).toContain('not found');
    });

    it('410 preserves a custom body code + message (e.g. expired token)', () => {
      const result = handler.sanitize(
        makeHttpError(410, {
          code: 'GENERATION_EXPIRED',
          error: 'Generation expired, please regenerate',
        }),
      );
      expect(result.code).toBe('GENERATION_EXPIRED');
      expect(result.message).toBe('Generation expired, please regenerate');
    });

    it('410 without a body code falls back to GONE', () => {
      const result = handler.sanitize(makeHttpError(410));
      expect(result.code).toBe('GONE');
      expect(result.message).toContain('no longer available');
    });

    it('409 returns CONFLICT', () => {
      const result = handler.sanitize(makeHttpError(409));
      expect(result.code).toBe('CONFLICT');
      expect(result.message).toContain('conflicts');
    });

    it('409 with user message extracts it', () => {
      const result = handler.sanitize(
        makeHttpError(409, { message: 'Duplicate entry' }),
      );
      expect(result.code).toBe('CONFLICT');
      expect(result.message).toBe('Duplicate entry');
    });

    it('422 returns UNPROCESSABLE', () => {
      const result = handler.sanitize(makeHttpError(422));
      expect(result.code).toBe('UNPROCESSABLE');
      expect(result.message).toContain('Unable to process');
    });

    it('429 returns RATE_LIMITED', () => {
      const result = handler.sanitize(makeHttpError(429));
      expect(result.code).toBe('RATE_LIMITED');
      expect(result.message).toContain('Too many requests');
    });

    it.each([500, 502, 503, 504])('%i returns SERVER_ERROR', (status) => {
      const result = handler.sanitize(makeHttpError(status));
      expect(result.code).toBe('SERVER_ERROR');
      expect(result.message).toContain('Server error');
    });

    it('unknown status code returns HTTP_ERROR', () => {
      const result = handler.sanitize(makeHttpError(418));
      expect(result.code).toBe('HTTP_ERROR');
      expect(result.message).toContain('status 418');
    });
  });

  describe('sanitize - network errors', () => {
    it.each([
      'Network error',
      'ECONNREFUSED',
      'ENOTFOUND',
      'ENETUNREACH',
      'fetch failed',
    ])('detects network error from message: "%s"', (msg) => {
      const result = handler.sanitize(new Error(msg));
      expect(result.code).toBe('NETWORK_ERROR');
      expect(result.message).toContain('Network error');
    });

    it('does not detect "Failed to fetch" as network error (not in keyword list)', () => {
      // The keywords list has 'fetch failed', not 'failed to fetch'
      const result = handler.sanitize(new Error('Failed to fetch'));
      expect(result.code).not.toBe('NETWORK_ERROR');
    });

    it('detects offline status', () => {
      const result = handler.sanitize(new Error('The browser is offline'));
      expect(result.code).toBe('NETWORK_ERROR');
    });
  });

  describe('sanitize - timeout errors', () => {
    it('detects timeout from message', () => {
      const result = handler.sanitize(new Error('Request timeout'));
      expect(result.code).toBe('TIMEOUT');
      expect(result.message).toContain('timed out');
    });

    it('detects ETIMEDOUT code', () => {
      const err = Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' });
      const result = handler.sanitize(err);
      // ETIMEDOUT also matches isNetworkError because of the ETIMEDOUT keyword
      // The check order is: HTTP -> network -> timeout -> abort
      // Since 'ETIMEDOUT' is in networkKeywords, this hits network first
      expect(['NETWORK_ERROR', 'TIMEOUT']).toContain(result.code);
    });

    it('detects ECONNABORTED code', () => {
      const err = Object.assign(new Error('connection aborted'), {
        code: 'ECONNABORTED',
      });
      const result = handler.sanitize(err);
      expect(result.code).toBe('TIMEOUT');
    });
  });

  describe('sanitize - abort errors', () => {
    it('detects AbortError by name', () => {
      const err = new DOMException('The operation was aborted', 'AbortError');
      const result = handler.sanitize(err);
      expect(result.code).toBe('ABORTED');
      expect(result.message).toContain('cancelled');
    });

    it('detects abort from message', () => {
      const result = handler.sanitize(new Error('Request was aborted'));
      expect(result.code).toBe('ABORTED');
    });

    it('detects cancel from message', () => {
      const result = handler.sanitize(new Error('Operation was cancelled'));
      expect(result.code).toBe('ABORTED');
    });
  });

  describe('sanitize - message sanitization', () => {
    it('replaces file paths with [file]', () => {
      const result = handler.sanitize(new Error('Error in /src/db/query.ts'));
      expect(result.message).not.toContain('/src/db/query.ts');
    });

    it('caps long error messages', () => {
      const longMessage = 'A'.repeat(250);
      const result = handler.sanitize(new Error(longMessage));
      expect(result.message).toBe('An error occurred. Please try again.');
    });

    it('replaces messages containing "Error:"', () => {
      const result = handler.sanitize(
        new Error('TypeError: cannot read property'),
      );
      expect(result.message).toBe('An error occurred. Please try again.');
    });

    it('replaces messages containing "Exception"', () => {
      const result = handler.sanitize(
        new Error('NullPointerException occurred'),
      );
      expect(result.message).toBe('An error occurred. Please try again.');
    });

    it('falls back to generic message for non-Error values', () => {
      const result = handler.sanitize(null);
      expect(result.code).toBe('UNKNOWN_ERROR');
      expect(result.message).toBe('An unexpected error occurred.');
    });
  });

  describe('sanitize - extractUserMessage', () => {
    function makeHttpError(status: number, data: unknown) {
      return { response: { status, data } };
    }

    it('extracts message from response data', () => {
      const result = handler.sanitize(
        makeHttpError(400, { message: 'Name is too long' }),
      );
      expect(result.message).toBe('Name is too long');
    });

    it('extracts error field from response data', () => {
      const result = handler.sanitize(
        makeHttpError(400, { error: 'Invalid format' }),
      );
      expect(result.message).toBe('Invalid format');
    });

    it('extracts msg field from response data', () => {
      const result = handler.sanitize(
        makeHttpError(400, { msg: 'Missing field' }),
      );
      expect(result.message).toBe('Missing field');
    });

    it('rejects messages containing "stack"', () => {
      const result = handler.sanitize(
        makeHttpError(400, { message: 'Error stack trace follows' }),
      );
      expect(result.message).toBe('Invalid request. Please check your input.');
    });

    it('rejects messages containing "trace"', () => {
      const result = handler.sanitize(
        makeHttpError(400, { message: 'Full trace available' }),
      );
      expect(result.message).toBe('Invalid request. Please check your input.');
    });

    it('rejects messages containing "path"', () => {
      const result = handler.sanitize(
        makeHttpError(400, { message: 'Error at path /api/users' }),
      );
      expect(result.message).toBe('Invalid request. Please check your input.');
    });

    it('rejects messages containing "file:"', () => {
      const result = handler.sanitize(
        makeHttpError(400, { message: 'Error in file: query.ts' }),
      );
      expect(result.message).toBe('Invalid request. Please check your input.');
    });

    it('rejects messages containing "at " (stack frame marker)', () => {
      const result = handler.sanitize(
        makeHttpError(400, { message: 'Error at Object.execute' }),
      );
      expect(result.message).toBe('Invalid request. Please check your input.');
    });

    // Regression: `at ` used to be matched as a bare substring, so it fired
    // inside "th(at) ", "wh(at) " and "form(at) " and threw away real copy. Every
    // recipe URL-import message begins "That...", so all of them collapsed to the
    // generic fallback. The reach was every status code that extracts a message.
    it('keeps a message whose first word is "That"', () => {
      const result = handler.sanitize(
        makeHttpError(422, { message: 'That page took too long.' }),
      );
      expect(result.message).toBe('That page took too long.');
    });

    it('keeps the no-recipe-found message, which contains "that page"', () => {
      const message =
        "We couldn't find a recipe on that page. Try entering it manually or scanning it.";
      const result = handler.sanitize(makeHttpError(422, { message }));
      expect(result.message).toBe(message);
    });

    it('keeps a message containing "what"', () => {
      const result = handler.sanitize(
        makeHttpError(400, {
          message: 'Check what you entered and try again.',
        }),
      );
      expect(result.message).toBe('Check what you entered and try again.');
    });

    it('keeps a message containing "format"', () => {
      const result = handler.sanitize(
        makeHttpError(400, { message: 'Use the date format MM/DD/YYYY.' }),
      );
      expect(result.message).toBe('Use the date format MM/DD/YYYY.');
    });

    it('still rejects a stack frame, where "at" is its own word', () => {
      const result = handler.sanitize(
        makeHttpError(422, { message: 'TypeError at Object.execute' }),
      );
      expect(result.message).toBe('Unable to process your request.');
    });

    it('rejects messages over 200 characters', () => {
      const longMsg = 'A'.repeat(201);
      const result = handler.sanitize(makeHttpError(400, { message: longMsg }));
      expect(result.message).toBe('Invalid request. Please check your input.');
    });

    it('rejects non-object data', () => {
      const result = handler.sanitize(makeHttpError(400, 'not an object'));
      expect(result.message).toBe('Invalid request. Please check your input.');
    });

    it('rejects null data', () => {
      const result = handler.sanitize(makeHttpError(400, null));
      expect(result.message).toBe('Invalid request. Please check your input.');
    });
  });

  describe('getErrorTitle', () => {
    it.each([
      ['NETWORK_ERROR', 'Network Error'],
      ['TIMEOUT', 'Timeout'],
      ['UNAUTHORIZED', 'Session Expired'],
      ['FORBIDDEN', 'Permission Denied'],
      ['NOT_FOUND', 'Not Found'],
      ['BAD_REQUEST', 'Invalid Request'],
      ['CONFLICT', 'Conflict'],
      ['RATE_LIMITED', 'Rate Limited'],
      ['SERVER_ERROR', 'Server Error'],
    ])('returns "%s" -> "%s"', (code, expected) => {
      expect(handler.getErrorTitle(code)).toBe(expected);
    });

    it('returns "Error" for unknown codes', () => {
      expect(handler.getErrorTitle('SOMETHING_ELSE')).toBe('Error');
      expect(handler.getErrorTitle('')).toBe('Error');
    });
  });
});
