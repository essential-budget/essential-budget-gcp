/**
 * The usage routes wrap their payload as `{ usage }`. Both API services used
 * to type that call as the bare payload and return it unwrapped, so callers
 * read `undefined` from `totalBudgets`, `undefined > 0` was false, and the
 * "Theme In Use" / "Icon Set In Use" warnings could never open. Nothing threw,
 * nothing logged, and the request returned 200, so only a test that asserts
 * the SHAPE the caller receives can catch a regression here.
 *
 * The `request<T>()` generic is an assertion about JSON, not a check, which is
 * exactly why TypeScript did not catch the original defect. These tests stand
 * in for that missing check.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockRequest } = vi.hoisted(() => ({ mockRequest: vi.fn() }));

vi.mock('../../ApiClient', () => ({
  ApiClient: { getInstance: () => ({ request: mockRequest }) },
}));
vi.mock('../../EntityStateStore', () => ({
  EntityStateStore: {
    getInstance: () => ({ sseReconnected$: { subscribe: vi.fn() } }),
  },
}));
vi.mock('../../../DataSyncSSEService', () => ({
  dataSyncSSE: { subscribe: vi.fn() },
}));

import { ThemeApiService } from '../ThemeApiService';
import { IconSetApiService } from '../IconSetApiService';

const USAGE = {
  totalBudgets: 3,
  accessibleBudgets: [{ id: 'b1', name: 'Lake Cabin' }],
  inaccessibleCount: 2,
};

describe('usage response unwrapping', () => {
  beforeEach(() => {
    mockRequest.mockReset();
  });

  describe('ThemeApiService.getUsage', () => {
    it('returns the payload, not the { usage } wrapper the route sends', async () => {
      mockRequest.mockResolvedValue({ usage: USAGE });

      const result = await ThemeApiService.getInstance().getUsage('theme-1');

      expect(result).toEqual(USAGE);
      expect(result.totalBudgets).toBe(3);
    });

    it('reports a theme in use, which is what opens the warning dialog', async () => {
      mockRequest.mockResolvedValue({ usage: USAGE });

      const { totalBudgets } =
        await ThemeApiService.getInstance().getUsage('theme-1');

      // The exact expression ThemesPage.handleDelete branches on.
      expect(totalBudgets > 0).toBe(true);
    });

    it('reports an unused theme as unused', async () => {
      mockRequest.mockResolvedValue({
        usage: { totalBudgets: 0, accessibleBudgets: [], inaccessibleCount: 0 },
      });

      const { totalBudgets } =
        await ThemeApiService.getInstance().getUsage('theme-1');

      expect(totalBudgets > 0).toBe(false);
    });

    it('requests the usage route for the given theme', async () => {
      mockRequest.mockResolvedValue({ usage: USAGE });

      await ThemeApiService.getInstance().getUsage('theme-abc');

      expect(mockRequest).toHaveBeenCalledWith(
        'GET',
        '/api/themes/theme-abc/usage',
      );
    });
  });

  describe('IconSetApiService.getUsage', () => {
    it('returns the payload, not the { usage } wrapper the route sends', async () => {
      mockRequest.mockResolvedValue({ usage: USAGE });

      const result = await IconSetApiService.getInstance().getUsage('set-1');

      expect(result).toEqual(USAGE);
      expect(result.totalBudgets > 0).toBe(true);
    });

    it('requests the usage route for the given icon set', async () => {
      mockRequest.mockResolvedValue({ usage: USAGE });

      await IconSetApiService.getInstance().getUsage('set-abc');

      expect(mockRequest).toHaveBeenCalledWith(
        'GET',
        '/api/icon-sets/set-abc/usage',
      );
    });
  });

  describe('community filters', () => {
    it('sends likedOnly when the Liked filter is on', async () => {
      mockRequest.mockResolvedValue({ themes: [], totalCount: 0 });

      await ThemeApiService.getInstance().community({ likedOnly: true });

      expect(mockRequest).toHaveBeenCalledWith(
        'GET',
        '/api/themes/public?likedOnly=true',
      );
    });

    it('sends both filters together', async () => {
      mockRequest.mockResolvedValue({ iconSets: [], totalCount: 0 });

      await IconSetApiService.getInstance().community({
        bookmarkedOnly: true,
        likedOnly: true,
      });

      expect(mockRequest).toHaveBeenCalledWith(
        'GET',
        '/api/icon-sets/public?bookmarkedOnly=true&likedOnly=true',
      );
    });

    it('omits likedOnly when the filter is off', async () => {
      mockRequest.mockResolvedValue({ themes: [], totalCount: 0 });

      await ThemeApiService.getInstance().community({ bookmarkedOnly: true });

      expect(mockRequest).toHaveBeenCalledWith(
        'GET',
        '/api/themes/public?bookmarkedOnly=true',
      );
    });
  });
});
