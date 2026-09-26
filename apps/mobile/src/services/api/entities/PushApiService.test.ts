/**
 * PushApiService: the per-device push contract (defect D-017).
 *
 * The settings toggle is labelled "Enable on this device". These tests pin the
 * two calls that make that true: registration reports the DEVICE's switch back
 * to the caller, and the enable call targets one token rather than the
 * account.
 */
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

import { PushApiService } from './PushApiService';
import { NOTIFICATION_READ_REQUEST_OPTIONS } from './NotificationApiService';

const DEVICE_ID = 'fcm-device-abc';

describe('PushApiService', () => {
  beforeEach(() => {
    (PushApiService as unknown as { instance?: unknown }).instance = undefined;
    mockRequest.mockReset();
  });

  describe('registerToken', () => {
    it('returns this device’s push switch from the response', async () => {
      // The register response carries the state so the settings toggle can
      // render the right position with no second round trip.
      mockRequest.mockResolvedValue({ success: true, pushEnabled: false });
      const service = PushApiService.getInstance();

      expect(await service.registerToken(DEVICE_ID, 'web')).toBe(false);
      expect(mockRequest).toHaveBeenCalledWith('POST', '/api/push/tokens', {
        token: DEVICE_ID,
        platform: 'web',
      });
    });

    it('defaults to enabled when the server omits the field', async () => {
      // Registering IS enabling on that device, so a missing field must not
      // read as off and silently leave a freshly enabled device silent.
      mockRequest.mockResolvedValue({ success: true });
      const service = PushApiService.getInstance();
      expect(await service.registerToken(DEVICE_ID)).toBe(true);
    });

    it('defaults the platform to web', async () => {
      mockRequest.mockResolvedValue({ success: true, pushEnabled: true });
      await PushApiService.getInstance().registerToken(DEVICE_ID);
      expect(mockRequest).toHaveBeenCalledWith(
        'POST',
        '/api/push/tokens',
        expect.objectContaining({ platform: 'web' }),
      );
    });
  });

  describe('setTokenEnabled', () => {
    it('targets one device, not the account preferences', async () => {
      mockRequest.mockResolvedValue({ success: true, pushEnabled: false });
      await PushApiService.getInstance().setTokenEnabled(DEVICE_ID, false);

      expect(mockRequest).toHaveBeenCalledWith(
        'PUT',
        '/api/push/tokens/enabled',
        { token: DEVICE_ID, enabled: false },
      );
      // Writing the account preference here is the defect this replaced.
      expect(mockRequest).not.toHaveBeenCalledWith(
        expect.anything(),
        '/api/notifications/prefs',
        expect.anything(),
      );
    });

    it('does not DELETE the token when disabling', async () => {
      // A deleted row comes straight back on the next app start.
      mockRequest.mockResolvedValue({ success: true, pushEnabled: false });
      await PushApiService.getInstance().setTokenEnabled(DEVICE_ID, false);
      expect(mockRequest).not.toHaveBeenCalledWith(
        'DELETE',
        expect.anything(),
        expect.anything(),
      );
    });

    it('can turn a device back on', async () => {
      mockRequest.mockResolvedValue({ success: true, pushEnabled: true });
      await PushApiService.getInstance().setTokenEnabled(DEVICE_ID, true);
      expect(mockRequest).toHaveBeenCalledWith(
        'PUT',
        '/api/push/tokens/enabled',
        { token: DEVICE_ID, enabled: true },
      );
    });
  });

  describe('getPrefs', () => {
    it('reads the alert preferences with the short notification-read deadline (D-148)', async () => {
      mockRequest.mockResolvedValue({ pushEnabled: false, types: {} });
      await PushApiService.getInstance().getPrefs();
      expect(mockRequest).toHaveBeenCalledWith(
        'GET',
        '/api/notifications/prefs',
        undefined,
        NOTIFICATION_READ_REQUEST_OPTIONS,
      );
    });
  });
});
