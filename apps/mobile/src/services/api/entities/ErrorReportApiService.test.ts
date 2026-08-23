/**
 * ErrorReportApiService unit tests (the NotificationApiService.test.ts shape).
 *
 * The report is a plain POST to /api/errors whose body is the payload builder's
 * output for the entry and the note, and an explicitly passed correlation id
 * reaches `ApiClient.request` unchanged (when none is passed the client fills
 * the gap itself).
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ErrorLogEntry } from '@/core/features/error-logging/store/errorLog.store';
import { buildErrorReportPayload } from '@/core/features/error-logging/utils/frontendErrorPayload';

const { mockRequest } = vi.hoisted(() => ({
  mockRequest: vi.fn(),
}));

vi.mock('../ApiClient', () => ({
  ApiClient: {
    getInstance: () => ({
      request: mockRequest,
    }),
  },
}));

import { ErrorReportApiService, errorReportApi } from './ErrorReportApiService';

const ENTRY: ErrorLogEntry = {
  id: 'entry-1',
  at: '2026-08-23T10:15:00.000Z',
  message: 'Server error. Please try again later.',
  name: 'SERVER_ERROR',
  detail: 'SERVER_ERROR\nHTTP 500',
  url: 'https://app.example.test/tracker/budgets',
  reportedAt: null,
};

describe('ErrorReportApiService', () => {
  beforeEach(() => {
    (ErrorReportApiService as unknown as { instance?: unknown }).instance =
      undefined;
    mockRequest.mockReset();
    mockRequest.mockResolvedValue({ success: true });
  });

  it('is a singleton and the exported instance is that singleton', () => {
    expect(errorReportApi).toBeInstanceOf(ErrorReportApiService);
    expect(ErrorReportApiService.getInstance()).toBe(
      ErrorReportApiService.getInstance(),
    );
  });

  it('POSTs /api/errors with the report payload for the entry and note', async () => {
    const service = ErrorReportApiService.getInstance();

    await service.report(ENTRY, '  I pressed save twice ');

    expect(mockRequest).toHaveBeenCalledTimes(1);
    const [method, path, body, options] = mockRequest.mock.calls[0];
    expect(method).toBe('POST');
    expect(path).toBe('/api/errors');
    expect(body).toEqual(
      buildErrorReportPayload(ENTRY, '  I pressed save twice '),
    );
    expect(body).toMatchObject({
      error_name: 'SERVER_ERROR',
      error_message: 'Server error. Please try again later.',
      url: 'https://app.example.test/tracker/budgets',
      user_note: 'I pressed save twice',
      user_reported: true,
    });
    expect(options).toEqual({ correlationId: undefined });
  });

  it('forwards an explicitly passed correlation id to ApiClient.request', async () => {
    const service = ErrorReportApiService.getInstance();

    await service.report(ENTRY, '', { correlationId: 'corr-123' });

    expect(mockRequest).toHaveBeenCalledWith(
      'POST',
      '/api/errors',
      expect.objectContaining({ user_reported: true, user_note: null }),
      { correlationId: 'corr-123' },
    );
  });

  it('resolves to nothing on success and rejects with the client error on failure', async () => {
    const service = ErrorReportApiService.getInstance();
    await expect(service.report(ENTRY, '')).resolves.toBeUndefined();

    mockRequest.mockRejectedValueOnce(new Error('Server error'));
    await expect(service.report(ENTRY, '')).rejects.toThrow('Server error');
  });
});
