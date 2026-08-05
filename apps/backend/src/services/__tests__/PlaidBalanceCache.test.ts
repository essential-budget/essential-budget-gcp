/**
 * Unit Tests: PlaidBalanceCache
 *
 * Tests the Redis-based balance caching service:
 * - Get/set single balance
 * - Get/set multiple balances
 * - Cache invalidation
 * - Error handling
 */

import {
  describe,
  it,
  expect,
  beforeEach,
  mock,
  afterAll,
  spyOn,
} from 'bun:test';

// Mock Redis operations with explicit any typing for flexibility
const mockRedis = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  get: mock((): Promise<any> => Promise.resolve(null)),
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  mget: mock((..._keys: string[]): Promise<any[]> => Promise.resolve([])),
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  setex: mock((): Promise<any> => Promise.resolve('OK')),
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  del: mock((): Promise<any> => Promise.resolve(1)),
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  pipeline: mock((): any => ({
    setex: mock(() => mockRedis),
    exec: mock(() => Promise.resolve([])),
  })),
};

// redisService is a singleton OBJECT: spyOn patches the one instance every
// importer holds, in any load order; the module itself is never mocked
// (a naked replacement here gutted the singleton for later files, D-035).
import { redisService } from '../redis';
const getPublisherSpy = spyOn(redisService, 'getPublisher').mockImplementation(
  () => mockRedis as unknown as ReturnType<typeof redisService.getPublisher>,
);
afterAll(() => {
  getPublisherSpy.mockRestore();
});

// Import after mocks are set up
import { PlaidBalanceCache, type CachedBalance } from '../PlaidBalanceCache';

describe('PlaidBalanceCache', () => {
  let cache: PlaidBalanceCache;

  beforeEach(() => {
    cache = new PlaidBalanceCache();
    mockRedis.get.mockClear();
    mockRedis.mget.mockClear();
    mockRedis.setex.mockClear();
    mockRedis.del.mockClear();
    mockRedis.pipeline.mockClear();
  });

  describe('getBalance', () => {
    it('should return null when balance is not cached', async () => {
      mockRedis.get.mockResolvedValueOnce(null);

      const result = await cache.getBalance('acc_123');

      expect(result).toBeNull();
      expect(mockRedis.get).toHaveBeenCalledWith('plaid:balance:acc_123');
    });

    it('should return cached balance when present', async () => {
      const cachedData: CachedBalance = {
        current: 125000,
        available: 120000,
        limit: null,
        cachedAt: '2025-01-15T12:00:00.000Z',
      };
      mockRedis.get.mockResolvedValueOnce(JSON.stringify(cachedData));

      const result = await cache.getBalance('acc_123');

      expect(result).toEqual(cachedData);
      expect(result?.current).toBe(125000);
    });

    it('should return null on Redis error', async () => {
      mockRedis.get.mockRejectedValueOnce(new Error('Redis connection failed'));

      const result = await cache.getBalance('acc_123');

      expect(result).toBeNull();
    });

    it('should use correct key format', async () => {
      mockRedis.get.mockResolvedValueOnce(null);

      await cache.getBalance('test-account-id-123');

      expect(mockRedis.get).toHaveBeenCalledWith(
        'plaid:balance:test-account-id-123',
      );
    });
  });

  describe('getBalances', () => {
    it('should return empty map for empty input', async () => {
      const result = await cache.getBalances([]);

      expect(result.size).toBe(0);
      expect(mockRedis.mget).not.toHaveBeenCalled();
    });

    it('should return map of cached balances', async () => {
      const balance1: CachedBalance = {
        current: 100000,
        available: 95000,
        limit: null,
        cachedAt: '2025-01-15T12:00:00.000Z',
      };
      const balance2: CachedBalance = {
        current: 200000,
        available: 200000,
        limit: 500000,
        cachedAt: '2025-01-15T12:00:00.000Z',
      };

      mockRedis.mget.mockResolvedValueOnce([
        JSON.stringify(balance1),
        JSON.stringify(balance2),
      ]);

      const result = await cache.getBalances(['acc_1', 'acc_2']);

      expect(result.size).toBe(2);
      expect(result.get('acc_1')).toEqual(balance1);
      expect(result.get('acc_2')).toEqual(balance2);
    });

    it('should skip accounts without cached data', async () => {
      const balance1: CachedBalance = {
        current: 100000,
        available: 95000,
        limit: null,
        cachedAt: '2025-01-15T12:00:00.000Z',
      };

      mockRedis.mget.mockResolvedValueOnce([
        JSON.stringify(balance1),
        null, // acc_2 not cached
        null, // acc_3 not cached
      ]);

      const result = await cache.getBalances(['acc_1', 'acc_2', 'acc_3']);

      expect(result.size).toBe(1);
      expect(result.has('acc_1')).toBe(true);
      expect(result.has('acc_2')).toBe(false);
      expect(result.has('acc_3')).toBe(false);
    });

    it('should skip invalid JSON entries', async () => {
      const validBalance: CachedBalance = {
        current: 100000,
        available: 95000,
        limit: null,
        cachedAt: '2025-01-15T12:00:00.000Z',
      };

      mockRedis.mget.mockResolvedValueOnce([
        JSON.stringify(validBalance),
        'not valid json',
      ]);

      const result = await cache.getBalances(['acc_1', 'acc_2']);

      expect(result.size).toBe(1);
      expect(result.has('acc_1')).toBe(true);
      expect(result.has('acc_2')).toBe(false);
    });

    it('should return empty map on Redis error', async () => {
      mockRedis.mget.mockRejectedValueOnce(new Error('Redis error'));

      const result = await cache.getBalances(['acc_1', 'acc_2']);

      expect(result.size).toBe(0);
    });
  });

  describe('setBalance', () => {
    it('should store balance with 1 hour TTL', async () => {
      const balance: CachedBalance = {
        current: 125000,
        available: 120000,
        limit: null,
        cachedAt: '2025-01-15T12:00:00.000Z',
      };

      await cache.setBalance('acc_123', balance);

      expect(mockRedis.setex).toHaveBeenCalledWith(
        'plaid:balance:acc_123',
        3600, // 1 hour in seconds
        JSON.stringify(balance),
      );
    });

    it('should handle null available balance', async () => {
      const balance: CachedBalance = {
        current: 125000,
        available: null,
        limit: null,
        cachedAt: '2025-01-15T12:00:00.000Z',
      };

      await cache.setBalance('acc_123', balance);

      expect(mockRedis.setex).toHaveBeenCalled();
    });

    it('should not throw on Redis error', async () => {
      mockRedis.setex.mockRejectedValueOnce(new Error('Redis error'));

      // Should not throw
      await cache.setBalance('acc_123', {
        current: 100,
        available: null,
        limit: null,
        cachedAt: new Date().toISOString(),
      });
    });
  });

  describe('setBalances', () => {
    it('should do nothing for empty input', async () => {
      await cache.setBalances(new Map());

      expect(mockRedis.pipeline).not.toHaveBeenCalled();
    });

    it('should use pipeline for multiple balances', async () => {
      const pipelineMock = {
        setex: mock(() => pipelineMock),
        exec: mock(() => Promise.resolve([])),
      };
      mockRedis.pipeline.mockReturnValueOnce(pipelineMock);

      const balances = new Map<string, CachedBalance>();
      balances.set('acc_1', {
        current: 100000,
        available: 95000,
        limit: null,
        cachedAt: '2025-01-15T12:00:00.000Z',
      });
      balances.set('acc_2', {
        current: 200000,
        available: 200000,
        limit: 500000,
        cachedAt: '2025-01-15T12:00:00.000Z',
      });

      await cache.setBalances(balances);

      expect(mockRedis.pipeline).toHaveBeenCalled();
      expect(pipelineMock.setex).toHaveBeenCalledTimes(2);
      expect(pipelineMock.exec).toHaveBeenCalled();
    });
  });

  describe('invalidate', () => {
    it('should delete the cached balance', async () => {
      await cache.invalidate('acc_123');

      expect(mockRedis.del).toHaveBeenCalledWith('plaid:balance:acc_123');
    });

    it('should not throw on Redis error', async () => {
      mockRedis.del.mockRejectedValueOnce(new Error('Redis error'));

      // Should not throw
      await cache.invalidate('acc_123');
    });
  });

  describe('invalidateAll', () => {
    it('should do nothing for empty input', async () => {
      await cache.invalidateAll([]);

      expect(mockRedis.del).not.toHaveBeenCalled();
    });

    it('should delete multiple keys', async () => {
      await cache.invalidateAll(['acc_1', 'acc_2', 'acc_3']);

      expect(mockRedis.del).toHaveBeenCalledWith(
        'plaid:balance:acc_1',
        'plaid:balance:acc_2',
        'plaid:balance:acc_3',
      );
    });

    it('should not throw on Redis error', async () => {
      mockRedis.del.mockRejectedValueOnce(new Error('Redis error'));

      // Should not throw
      await cache.invalidateAll(['acc_1', 'acc_2']);
    });
  });

  describe('key format', () => {
    it('should use plaid:balance: prefix', async () => {
      mockRedis.get.mockResolvedValueOnce(null);
      await cache.getBalance('test-123');
      expect(mockRedis.get).toHaveBeenCalledWith('plaid:balance:test-123');
    });

    it('should handle UUID account IDs', async () => {
      const uuid = '550e8400-e29b-41d4-a716-446655440000';
      mockRedis.get.mockResolvedValueOnce(null);
      await cache.getBalance(uuid);
      expect(mockRedis.get).toHaveBeenCalledWith(`plaid:balance:${uuid}`);
    });
  });
});
