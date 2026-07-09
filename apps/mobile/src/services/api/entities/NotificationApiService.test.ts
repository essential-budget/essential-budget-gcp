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

import { NotificationApiService } from './NotificationApiService';

describe('NotificationApiService', () => {
  beforeEach(() => {
    (NotificationApiService as unknown as { instance?: unknown }).instance =
      undefined;
    mockRequest.mockReset();
    mockRequest.mockResolvedValue({ success: true, markedCount: 2 });
  });

  it('marks notifications read with ids in a header and no JSON body', async () => {
    const service = NotificationApiService.getInstance();

    await service.markAsRead([
      '10000000-0000-4000-8000-000000000001',
      '10000000-0000-4000-8000-000000000002',
    ]);

    expect(mockRequest).toHaveBeenCalledWith(
      'PATCH',
      '/api/notifications/read',
      undefined,
      {
        headers: {
          'X-Notification-Ids':
            '10000000-0000-4000-8000-000000000001,10000000-0000-4000-8000-000000000002',
        },
      },
    );
  });
});
