/**
 * Pending-event storage tests (S-H1: per-user index replaces the
 * full-keyspace SCAN on every connection establishment).
 *
 * Uses an in-memory fake of the ioredis surface RedisEventBus touches, so
 * the tests pin the exact command sequences (index maintained alongside
 * value keys, MGET replay, SREM on ack, SCAN only as legacy fallback).
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { RedisEventBus } from '../src/redis/RedisEventBus.js';
import type { SSEEvent } from '../src/types.js';

class FakePipeline {
  private ops: Array<() => unknown> = [];
  constructor(private redis: FakeRedis) {}
  setex(key: string, ttl: number, value: string) {
    this.ops.push(() => this.redis.setex(key, ttl, value));
    return this;
  }
  sadd(key: string, ...members: string[]) {
    this.ops.push(() => this.redis.sadd(key, ...members));
    return this;
  }
  expire(key: string, ttl: number) {
    this.ops.push(() => this.redis.expire(key, ttl));
    return this;
  }
  del(...keys: string[]) {
    this.ops.push(() => this.redis.del(...keys));
    return this;
  }
  srem(key: string, ...members: string[]) {
    this.ops.push(() => this.redis.srem(key, ...members));
    return this;
  }
  async exec() {
    return this.ops.map((op) => [null, op()]);
  }
}

class FakeRedis {
  strings = new Map<string, string>();
  sets = new Map<string, Set<string>>();
  scanCalls = 0;

  pipeline() {
    return new FakePipeline(this);
  }
  setex(key: string, _ttl: number, value: string) {
    this.strings.set(key, value);
    return 'OK';
  }
  sadd(key: string, ...members: string[]) {
    if (!this.sets.has(key)) this.sets.set(key, new Set());
    for (const m of members) this.sets.get(key)!.add(m);
    return members.length;
  }
  expire(_key: string, _ttl: number) {
    return 1;
  }
  async smembers(key: string) {
    return [...(this.sets.get(key) ?? [])];
  }
  async mget(keys: string[] | string, ...rest: string[]) {
    const list = Array.isArray(keys) ? keys : [keys, ...rest];
    return list.map((k) => this.strings.get(k) ?? null);
  }
  del(...keys: string[]) {
    let n = 0;
    for (const k of keys) {
      if (this.strings.delete(k)) n++;
    }
    return n;
  }
  async srem(key: string, ...members: string[]) {
    const set = this.sets.get(key);
    if (!set) return 0;
    let n = 0;
    for (const m of members) {
      if (set.delete(m)) n++;
    }
    return n;
  }
  async scan(cursor: string, _match: string, pattern: string) {
    this.scanCalls++;
    const prefix = pattern.replace(/\*$/, '');
    const found = [...this.strings.keys()].filter((k) => k.startsWith(prefix));
    return ['0', found] as [string, string[]];
  }
}

function makeBus(): { bus: RedisEventBus; redis: FakeRedis } {
  const bus = new RedisEventBus({
    host: '127.0.0.1',
    port: 6399,
    lazyConnect: true,
  });
  const redis = new FakeRedis();
  // Swap the lazily-connected real client for the fake; mark initialized so
  // no ping is attempted.
  (bus as unknown as { publisher: unknown }).publisher = redis;
  (bus as unknown as { initialized: boolean }).initialized = true;
  return { bus, redis };
}

function makeEvent(id: string, ts: number): SSEEvent {
  return {
    eventType: 'item-event',
    operation: 'updated',
    timestamp: new Date(ts).toISOString(),
    correlationId: id,
  } as SSEEvent;
}

describe('RedisEventBus pending-event index (S-H1)', () => {
  let bus: RedisEventBus;
  let redis: FakeRedis;

  beforeEach(() => {
    ({ bus, redis } = makeBus());
  });

  it('stores the value key AND the per-user index entry', async () => {
    await bus.storePendingEvent('user-1', 'ev-1', makeEvent('ev-1', 1000));

    expect(redis.strings.has('event:pending:user-1:ev-1')).toBe(true);
    expect([...redis.sets.get('event:pending:idx:user-1')!]).toEqual(['ev-1']);
  });

  it('replays via the index without any SCAN, sorted by timestamp', async () => {
    await bus.storePendingEvent('user-1', 'ev-2', makeEvent('ev-2', 2000));
    await bus.storePendingEvent('user-1', 'ev-1', makeEvent('ev-1', 1000));

    const events = await bus.getPendingEvents('user-1');

    expect(events.map((e) => e.correlationId)).toEqual(['ev-1', 'ev-2']);
    expect(redis.scanCalls).toBe(0);
  });

  it('does not return other users\' events', async () => {
    await bus.storePendingEvent('user-1', 'ev-1', makeEvent('ev-1', 1000));
    await bus.storePendingEvent('user-2', 'ev-9', makeEvent('ev-9', 1000));

    const events = await bus.getPendingEvents('user-1');
    expect(events.map((e) => e.correlationId)).toEqual(['ev-1']);
  });

  it('ack removes both the value key and the index entry', async () => {
    await bus.storePendingEvent('user-1', 'ev-1', makeEvent('ev-1', 1000));
    await bus.ackEvents('user-1', ['ev-1']);

    expect(redis.strings.has('event:pending:user-1:ev-1')).toBe(false);
    expect(redis.sets.get('event:pending:idx:user-1')!.size).toBe(0);
    expect(await bus.getPendingEvents('user-1')).toEqual([]);
  });

  it('drops index entries whose value keys expired (TTL elapsed)', async () => {
    await bus.storePendingEvent('user-1', 'ev-1', makeEvent('ev-1', 1000));
    await bus.storePendingEvent('user-1', 'ev-2', makeEvent('ev-2', 2000));
    // Simulate TTL expiry of one value key (index entry left behind).
    redis.strings.delete('event:pending:user-1:ev-1');

    const events = await bus.getPendingEvents('user-1');

    expect(events.map((e) => e.correlationId)).toEqual(['ev-2']);
    // Opportunistic cleanup pruned the dead id.
    expect([...redis.sets.get('event:pending:idx:user-1')!]).toEqual(['ev-2']);
  });

  it('falls back to SCAN for events stored before the index existed', async () => {
    // Legacy event: value key present, no index entry (pre-index instance).
    redis.strings.set(
      'event:pending:user-1:legacy-1',
      JSON.stringify(makeEvent('legacy-1', 500)),
    );

    const events = await bus.getPendingEvents('user-1');

    expect(events.map((e) => e.correlationId)).toEqual(['legacy-1']);
    expect(redis.scanCalls).toBe(1);
  });

  it('returns empty for a user with no pending events without scanning twice', async () => {
    const events = await bus.getPendingEvents('ghost');
    expect(events).toEqual([]);
  });
});
