/**
 * Liveness command tests for RedisEventBus. Uses an in-memory fake of the
 * ioredis surface the liveness methods touch (SET ... EX, MGET) so the exact
 * command shape and MGET index alignment are pinned.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { RedisEventBus } from '../src/redis/RedisEventBus.js';

class FakeRedis {
  strings = new Map<string, string>();
  setCalls: Array<{ key: string; value: string; mode: string; ttl: number }> =
    [];
  mgetCalls: string[][] = [];

  async set(key: string, value: string, mode: string, ttl: number) {
    this.setCalls.push({ key, value, mode, ttl });
    this.strings.set(key, value);
    return 'OK';
  }

  async mget(keys: string[] | string, ...rest: string[]) {
    const list = Array.isArray(keys) ? keys : [keys, ...rest];
    this.mgetCalls.push(list);
    return list.map((k) => this.strings.get(k) ?? null);
  }
}

function makeBus(): { bus: RedisEventBus; redis: FakeRedis } {
  const bus = new RedisEventBus({
    host: '127.0.0.1',
    port: 6399,
    lazyConnect: true,
  });
  const redis = new FakeRedis();
  (bus as unknown as { publisher: unknown }).publisher = redis;
  (bus as unknown as { initialized: boolean }).initialized = true;
  return { bus, redis };
}

describe('RedisEventBus liveness', () => {
  let bus: RedisEventBus;
  let redis: FakeRedis;

  beforeEach(() => {
    ({ bus, redis } = makeBus());
  });

  describe('setLiveness', () => {
    it('writes the key with a constant marker and EX ttl', async () => {
      await bus.setLiveness('sse:live:abc', 90);

      expect(redis.setCalls).toEqual([
        { key: 'sse:live:abc', value: '1', mode: 'EX', ttl: 90 },
      ]);
    });
  });

  describe('getLivenessPresence', () => {
    it('returns presence flags index-aligned with the input keys', async () => {
      await bus.setLiveness('sse:live:present-1', 90);
      await bus.setLiveness('sse:live:present-2', 90);

      const result = await bus.getLivenessPresence([
        'sse:live:present-1',
        'sse:live:absent',
        'sse:live:present-2',
      ]);

      expect(result).toEqual([true, false, true]);
    });

    it('returns [] and issues no MGET for an empty key list', async () => {
      const result = await bus.getLivenessPresence([]);

      expect(result).toEqual([]);
      expect(redis.mgetCalls).toHaveLength(0);
    });

    it('reports all-absent when no keys exist', async () => {
      const result = await bus.getLivenessPresence(['a', 'b']);
      expect(result).toEqual([false, false]);
    });
  });
});
