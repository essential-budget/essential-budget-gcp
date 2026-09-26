import { beforeEach, describe, expect, it, vi } from 'vitest';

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

import {
  NotificationApiService,
  NOTIFICATION_READ_REQUEST_OPTIONS,
} from './NotificationApiService';

describe('NotificationApiService', () => {
  beforeEach(() => {
    (NotificationApiService as unknown as { instance?: unknown }).instance =
      undefined;
    mockRequest.mockReset();
    mockRequest.mockResolvedValue({ success: true, markedCount: 2 });
  });

  it('marks notifications read with ids in the JSON body', async () => {
    const service = NotificationApiService.getInstance();

    const result = await service.markAsRead([
      '10000000-0000-4000-8000-000000000001',
      '10000000-0000-4000-8000-000000000002',
    ]);

    expect(result).toEqual({ success: true, markedCount: 2 });
    expect(mockRequest).toHaveBeenCalledWith(
      'PATCH',
      '/api/notifications/read',
      {
        notificationIds: [
          '10000000-0000-4000-8000-000000000001',
          '10000000-0000-4000-8000-000000000002',
        ],
      },
    );
  });

  it('does not call the API for an empty id list', async () => {
    const service = NotificationApiService.getInstance();

    const result = await service.markAsRead([]);

    expect(result).toEqual({ success: true, markedCount: 0 });
    expect(mockRequest).not.toHaveBeenCalled();
  });

  it('chunks mark-read requests at the backend 100-id schema cap', async () => {
    const service = NotificationApiService.getInstance();
    const ids = Array.from(
      { length: 101 },
      (_, index) =>
        `10000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
    );
    mockRequest
      .mockResolvedValueOnce({ success: true, markedCount: 100 })
      .mockResolvedValueOnce({ success: true, markedCount: 1 });

    const result = await service.markAsRead(ids);

    expect(result).toEqual({ success: true, markedCount: 101 });
    expect(mockRequest).toHaveBeenCalledTimes(2);
    expect(mockRequest).toHaveBeenNthCalledWith(
      1,
      'PATCH',
      '/api/notifications/read',
      { notificationIds: ids.slice(0, 100) },
    );
    expect(mockRequest).toHaveBeenNthCalledWith(
      2,
      'PATCH',
      '/api/notifications/read',
      { notificationIds: [ids[100]] },
    );
  });

  it('fetches the list with the short notification-read deadline (D-148)', async () => {
    mockRequest.mockResolvedValue({ notifications: [], unreadCount: 0 });
    const service = NotificationApiService.getInstance();

    await service.getNotifications('1.9.1197');

    // Two 10s attempts instead of the ApiClient default (three 30s attempts),
    // so a failed load reaches the visible error with its Retry in ~21s.
    expect(NOTIFICATION_READ_REQUEST_OPTIONS).toEqual({
      timeoutMs: 10_000,
      maxRetries: 2,
    });
    expect(mockRequest).toHaveBeenCalledWith(
      'GET',
      '/api/notifications?currentVersion=1.9.1197',
      undefined,
      NOTIFICATION_READ_REQUEST_OPTIONS,
    );
  });
});
