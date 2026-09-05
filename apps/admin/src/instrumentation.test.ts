// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { register } from './instrumentation';

const { getAdminKey } = vi.hoisted(() => ({ getAdminKey: vi.fn() }));

vi.mock('@/lib/admin-key', () => ({ getAdminKey }));

describe('instrumentation register()', () => {
  beforeEach(() => {
    getAdminKey.mockReset();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('warms the admin key once on the Node.js runtime', async () => {
    vi.stubEnv('NEXT_RUNTIME', 'nodejs');
    getAdminKey.mockResolvedValueOnce('a-value');
    await expect(register()).resolves.toBeUndefined();
    expect(getAdminKey).toHaveBeenCalledTimes(1);
  });

  it('swallows a failed warm-up so the server still starts (R12)', async () => {
    vi.stubEnv('NEXT_RUNTIME', 'nodejs');
    getAdminKey.mockRejectedValueOnce(new Error('PERMISSION_DENIED'));
    await expect(register()).resolves.toBeUndefined();
    expect(getAdminKey).toHaveBeenCalledTimes(1);
  });

  it.each([['edge'], [undefined]])(
    'does nothing when NEXT_RUNTIME is %s',
    async (runtime) => {
      vi.stubEnv('NEXT_RUNTIME', runtime);
      await expect(register()).resolves.toBeUndefined();
      expect(getAdminKey).not.toHaveBeenCalled();
    },
  );
});
