/**
 * frontendErrorPayload unit tests.
 *
 * The report payload carries the ENTRY's URL (where the error happened, not
 * where the user is when reporting), the note trimmed (empty -> null),
 * `user_reported: true`, the entry's detail as `error_stack`, and the two
 * environment fields from the one helper the automatic path and the rate-limit
 * diagnostic share. Every capped text field (name, message, detail, url) is
 * cut to its wire cap so a report is never refused for text the user did not
 * write.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  FRONTEND_ERROR_MESSAGE_MAX,
  FRONTEND_ERROR_NAME_MAX,
  FRONTEND_ERROR_STACK_MAX,
  FRONTEND_ERROR_URL_MAX,
  frontendErrorSchema,
} from '@my-eb-app/shared/schemas';
import type { ErrorLogEntry } from '../store/errorLog.store';
import {
  buildErrorReportPayload,
  clientEnvironmentFields,
} from './frontendErrorPayload';

function buildEntry(overrides: Partial<ErrorLogEntry> = {}): ErrorLogEntry {
  return {
    id: 'entry-1',
    at: '2026-08-23T10:15:00.000Z',
    message: 'Server error. Please try again later.',
    name: 'SERVER_ERROR',
    detail: 'SERVER_ERROR\nHTTP 500',
    url: 'https://app.example.test/tracker/budgets',
    reportedAt: null,
    ...overrides,
  };
}

describe('clientEnvironmentFields', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('returns the browser user agent and the build version', () => {
    vi.stubEnv('VITE_APP_VERSION', '1.9.1183');
    expect(clientEnvironmentFields()).toEqual({
      user_agent: navigator.userAgent,
      app_version: '1.9.1183',
    });
    expect(navigator.userAgent.length).toBeGreaterThan(0);
  });

  it("falls back to 'unknown' when the build carries no version", () => {
    vi.stubEnv('VITE_APP_VERSION', '');
    expect(clientEnvironmentFields().app_version).toBe('unknown');
  });

  it("falls back to 'unknown' where there is no navigator (the rate-limit diagnostic's guard)", () => {
    vi.stubGlobal('navigator', undefined);
    expect(typeof navigator).toBe('undefined');
    expect(clientEnvironmentFields().user_agent).toBe('unknown');
  });
});

describe('buildErrorReportPayload', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("carries the entry's URL, not the current page", () => {
    const entry = buildEntry({
      url: 'https://app.example.test/where-it-broke',
    });
    expect(window.location.href).not.toBe(entry.url);
    expect(buildErrorReportPayload(entry, '').url).toBe(
      'https://app.example.test/where-it-broke',
    );
  });

  it('maps the entry fields, trims the note and marks the row user-reported', () => {
    vi.stubEnv('VITE_APP_VERSION', '1.9.1183');
    const payload = buildErrorReportPayload(
      buildEntry(),
      '  I was saving a budget  ',
    );
    expect(payload).toEqual({
      error_name: 'SERVER_ERROR',
      error_message: 'Server error. Please try again later.',
      error_stack: 'SERVER_ERROR\nHTTP 500',
      component_stack: null,
      url: 'https://app.example.test/tracker/budgets',
      user_agent: navigator.userAgent,
      app_version: '1.9.1183',
      user_note: 'I was saving a budget',
      user_reported: true,
    });
  });

  it('sends an empty or whitespace-only note as null', () => {
    expect(buildErrorReportPayload(buildEntry(), '').user_note).toBeNull();
    expect(
      buildErrorReportPayload(buildEntry(), '   \n ').user_note,
    ).toBeNull();
  });

  it('sends a null detail as a null stack', () => {
    expect(
      buildErrorReportPayload(buildEntry({ detail: null }), '').error_stack,
    ).toBeNull();
  });

  it('is always a valid POST body, even for an over-long message and detail', () => {
    const payload = buildErrorReportPayload(
      buildEntry({
        message: 'm'.repeat(FRONTEND_ERROR_MESSAGE_MAX + 50),
        detail: 'd'.repeat(FRONTEND_ERROR_STACK_MAX + 50),
      }),
      'note',
    );
    expect(payload.error_message).toHaveLength(FRONTEND_ERROR_MESSAGE_MAX);
    expect(payload.error_stack).toHaveLength(FRONTEND_ERROR_STACK_MAX);
    expect(frontendErrorSchema.safeParse(payload).success).toBe(true);
  });

  it('is always a valid POST body, even for an over-long name and URL', () => {
    const payload = buildErrorReportPayload(
      buildEntry({
        name: 'N'.repeat(FRONTEND_ERROR_NAME_MAX + 1),
        url: `https://app.example.test/${'u'.repeat(FRONTEND_ERROR_URL_MAX)}`,
      }),
      '',
    );
    expect(payload.error_name).toHaveLength(FRONTEND_ERROR_NAME_MAX);
    expect(payload.url).toHaveLength(FRONTEND_ERROR_URL_MAX);
    expect(payload.url.startsWith('https://app.example.test/')).toBe(true);
    expect(frontendErrorSchema.safeParse(payload).success).toBe(true);
  });

  it('leaves a name, message, detail and URL within the caps untouched', () => {
    const payload = buildErrorReportPayload(buildEntry(), '');
    expect(payload.error_name).toBe('SERVER_ERROR');
    expect(payload.error_message).toBe('Server error. Please try again later.');
    expect(payload.error_stack).toBe('SERVER_ERROR\nHTTP 500');
    expect(payload.url).toBe('https://app.example.test/tracker/budgets');
  });
});
