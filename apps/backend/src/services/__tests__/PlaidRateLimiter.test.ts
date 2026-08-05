/**
 * Unit Tests: PlaidRateLimiter
 *
 * Tests the distributed rate limiting service:
 * - Rate limit checking
 * - Limit enforcement (80% of Plaid's 100/min)
 * - Exponential backoff
 * - Rate limit status reporting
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

// Track call count for rate limiting tests
let callCount = 0;

// Mock Redis operations with explicit any typing for flexibility
const mockRedis = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  incr: mock((_key: string): Promise<any> => Promise.resolve(++callCount)),
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  expire: mock((): Promise<any> => Promise.resolve(1)),
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  get: mock((): Promise<any> => Promise.resolve('0')),
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ttl: mock((): Promise<any> => Promise.resolve(60)),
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
import {
  PlaidRateLimiter,
  PlaidRateLimitExceededError,
} from '../PlaidRateLimiter';

describe('PlaidRateLimiter', () => {
  let rateLimiter: PlaidRateLimiter;

  beforeEach(() => {
    rateLimiter = new PlaidRateLimiter();
    callCount = 0;
    mockRedis.incr.mockClear();
    mockRedis.expire.mockClear();
    mockRedis.get.mockClear();
    mockRedis.ttl.mockClear();
  });

  describe('checkRateLimit', () => {
    it('should allow request when under limit', async () => {
      mockRedis.incr.mockResolvedValueOnce(1);

      const allowed = await rateLimiter.checkRateLimit('/transactions/sync');

      expect(allowed).toBe(true);
      expect(mockRedis.incr).toHaveBeenCalled();
    });

    it('should set TTL on first request of window', async () => {
      mockRedis.incr.mockResolvedValueOnce(1);

      await rateLimiter.checkRateLimit('/transactions/sync');

      expect(mockRedis.expire).toHaveBeenCalled();
    });

    it('should set TTL on every request for self-healing', async () => {
      mockRedis.incr.mockResolvedValueOnce(2);

      await rateLimiter.checkRateLimit('/transactions/sync');

      // Expire is always called (not just on count === 1) to self-heal
      // if a previous expire was missed due to a process crash
      expect(mockRedis.expire).toHaveBeenCalled();
    });

    it('should deny request when at limit', async () => {
      mockRedis.incr.mockResolvedValueOnce(81); // Over the 80 limit

      const allowed = await rateLimiter.checkRateLimit('/transactions/sync');

      expect(allowed).toBe(false);
    });

    it('should use endpoint-specific limits', async () => {
      // Link token create has 80 limit
      mockRedis.incr.mockResolvedValueOnce(80);
      expect(await rateLimiter.checkRateLimit('/link/token/create')).toBe(true);

      mockRedis.incr.mockResolvedValueOnce(81);
      expect(await rateLimiter.checkRateLimit('/link/token/create')).toBe(
        false,
      );
    });

    it('should use default limit for unknown endpoints', async () => {
      // Default limit is 50
      mockRedis.incr.mockResolvedValueOnce(50);
      expect(await rateLimiter.checkRateLimit('/unknown/endpoint')).toBe(true);

      mockRedis.incr.mockResolvedValueOnce(51);
      expect(await rateLimiter.checkRateLimit('/unknown/endpoint')).toBe(false);
    });

    it('should return false on Redis error', async () => {
      mockRedis.incr.mockRejectedValueOnce(
        new Error('Redis connection failed'),
      );

      const allowed = await rateLimiter.checkRateLimit('/transactions/sync');

      expect(allowed).toBe(false);
    });

    it('should use correct key format with minute window', async () => {
      mockRedis.incr.mockResolvedValueOnce(1);

      await rateLimiter.checkRateLimit('/transactions/sync');

      // Key should contain the endpoint and a minute timestamp
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const call = (mockRedis.incr.mock.calls as any[])[0][0] as string;
      expect(call).toMatch(/^plaid:ratelimit:\/transactions\/sync:\d+$/);
    });
  });

  describe('waitForRateLimit', () => {
    it('should return immediately when under limit', async () => {
      mockRedis.incr.mockResolvedValue(1);

      const start = Date.now();
      await rateLimiter.waitForRateLimit('/transactions/sync');
      const duration = Date.now() - start;

      expect(duration).toBeLessThan(100); // Should be nearly instant
    });

    it('should throw after max retries', async () => {
      mockRedis.incr.mockResolvedValue(100); // Always over limit

      await expect(
        rateLimiter.waitForRateLimit('/transactions/sync', 1),
      ).rejects.toThrow(PlaidRateLimitExceededError);
    });

    it('should throw PlaidRateLimitExceededError with correct properties', async () => {
      mockRedis.incr.mockResolvedValue(100);

      try {
        await rateLimiter.waitForRateLimit('/transactions/sync', 1);
        expect(true).toBe(false); // Should not reach here
      } catch (error) {
        expect(error).toBeInstanceOf(PlaidRateLimitExceededError);
        expect((error as PlaidRateLimitExceededError).code).toBe(
          'RATE_LIMIT_EXCEEDED',
        );
        expect((error as PlaidRateLimitExceededError).statusCode).toBe(429);
      }
    });

    it('should use default maxRetries of 5', async () => {
      mockRedis.incr.mockResolvedValue(100);
      // isWithinRateLimit uses get(); return high value so it reports rate-limited
      mockRedis.get.mockResolvedValue('100');

      try {
        await rateLimiter.waitForRateLimit('/transactions/sync');
      } catch {
        // Expected to throw
      }

      // With the read-then-increment approach:
      // 1 initial incr (blocked) + 0 retry incrs (isWithinRateLimit returns false due to get=100)
      // = 1 total incr call. Retries only use get() to check without inflating counter.
      expect(mockRedis.incr).toHaveBeenCalledTimes(1);
      // get() called 5 times (once per retry) by isWithinRateLimit
      expect(mockRedis.get).toHaveBeenCalledTimes(5);
    }, 40000); // Increase timeout for backoff
  });

  describe('getRateLimitStatus', () => {
    it('should return current count and limit', async () => {
      mockRedis.get.mockResolvedValueOnce('42');
      mockRedis.ttl.mockResolvedValueOnce(30);

      const status = await rateLimiter.getRateLimitStatus('/transactions/sync');

      expect(status.current).toBe(42);
      expect(status.limit).toBe(80);
      expect(status.remaining).toBe(38);
      expect(status.resetInSeconds).toBe(30);
    });

    it('should return 0 for missing key', async () => {
      mockRedis.get.mockResolvedValueOnce(null as unknown as string);
      mockRedis.ttl.mockResolvedValueOnce(-2); // Key doesn't exist

      const status = await rateLimiter.getRateLimitStatus('/transactions/sync');

      expect(status.current).toBe(0);
      expect(status.remaining).toBe(80);
      expect(status.resetInSeconds).toBe(60);
    });

    it('should use endpoint-specific limit', async () => {
      mockRedis.get.mockResolvedValueOnce('10');
      mockRedis.ttl.mockResolvedValueOnce(45);

      const status = await rateLimiter.getRateLimitStatus('/unknown/endpoint');

      expect(status.limit).toBe(50); // Default limit
      expect(status.remaining).toBe(40);
    });

    it('should return remaining as 0 when over limit', async () => {
      mockRedis.get.mockResolvedValueOnce('100');
      mockRedis.ttl.mockResolvedValueOnce(30);

      const status = await rateLimiter.getRateLimitStatus('/transactions/sync');

      expect(status.remaining).toBe(0);
    });

    it('should return default values on Redis error', async () => {
      mockRedis.get.mockRejectedValueOnce(new Error('Redis error'));

      const status = await rateLimiter.getRateLimitStatus('/transactions/sync');

      expect(status.current).toBe(0);
      expect(status.limit).toBe(80);
      expect(status.remaining).toBe(0);
      expect(status.resetInSeconds).toBe(60);
    });
  });

  describe('endpoint limits', () => {
    const endpoints = [
      { endpoint: '/link/token/create', limit: 80 },
      { endpoint: '/item/public_token/exchange', limit: 80 },
      { endpoint: '/transactions/sync', limit: 80 },
      { endpoint: '/accounts/balance/get', limit: 80 },
      { endpoint: '/accounts/get', limit: 80 },
      { endpoint: '/item/remove', limit: 80 },
    ];

    for (const { endpoint, limit } of endpoints) {
      it(`should have ${limit}/min limit for ${endpoint}`, async () => {
        mockRedis.get.mockResolvedValueOnce('0');
        mockRedis.ttl.mockResolvedValueOnce(60);

        const status = await rateLimiter.getRateLimitStatus(endpoint);

        expect(status.limit).toBe(limit);
      });
    }

    it('should have 50/min default limit for unknown endpoints', async () => {
      mockRedis.get.mockResolvedValueOnce('0');
      mockRedis.ttl.mockResolvedValueOnce(60);

      const status = await rateLimiter.getRateLimitStatus(
        '/some/other/endpoint',
      );

      expect(status.limit).toBe(50);
    });
  });

  describe('PlaidRateLimitExceededError', () => {
    it('should have correct name', () => {
      const error = new PlaidRateLimitExceededError();
      expect(error.name).toBe('PlaidRateLimitExceededError');
    });

    it('should have correct code', () => {
      const error = new PlaidRateLimitExceededError();
      expect(error.code).toBe('RATE_LIMIT_EXCEEDED');
    });

    it('should have correct statusCode', () => {
      const error = new PlaidRateLimitExceededError();
      expect(error.statusCode).toBe(429);
    });

    it('should accept custom message', () => {
      const error = new PlaidRateLimitExceededError('Custom message');
      expect(error.message).toBe('Custom message');
    });

    it('should have default message', () => {
      const error = new PlaidRateLimitExceededError();
      expect(error.message).toBe('Plaid rate limit exceeded');
    });

    it('should be instance of Error', () => {
      const error = new PlaidRateLimitExceededError();
      expect(error).toBeInstanceOf(Error);
    });
  });
});
