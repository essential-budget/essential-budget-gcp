/**
 * Integration test: icon generation cache against REAL Redis.
 *
 * The unit test (src/services/__tests__/icon-generation-cache.test.ts) mocks the
 * Redis client. This test exercises storeGeneratedIcon/consumeGeneratedIcon
 * against the real Redis the integration harness provides, so the actual
 * SET/GET/DEL + TTL wiring (the new save-path dependency) is verified end to end.
 *
 * Run via the integration harness: `cd apps/backend && bun run test:integration`.
 */
import { describe, it, expect } from 'bun:test';
import { redisService } from '../src/services/redis';
import {
  storeGeneratedIcon,
  consumeGeneratedIcon,
} from '../src/services/icon-generation-cache';

describe('icon-generation-cache (real Redis)', () => {
  it('round-trips a generation through Redis', async () => {
    const id = await storeGeneratedIcon('itest-user-1', {
      svg: '<svg><path d="M0 0"/></svg>',
      moderatedAiPrompt: 'a cat',
      expandedDescription: 'a sitting cat',
    });
    const got = await consumeGeneratedIcon('itest-user-1', id);
    expect(got?.svg).toContain('<path');
    expect(got?.moderatedAiPrompt).toBe('a cat');
    expect(got?.expandedDescription).toBe('a sitting cat');
  });

  it('is single-use (the SVG cannot be replayed)', async () => {
    const id = await storeGeneratedIcon('itest-user-1', { svg: '<svg/>' });
    expect(await consumeGeneratedIcon('itest-user-1', id)).not.toBeNull();
    expect(await consumeGeneratedIcon('itest-user-1', id)).toBeNull();
  });

  it('scopes the token to the storing user', async () => {
    const id = await storeGeneratedIcon('itest-user-1', { svg: '<svg/>' });
    expect(await consumeGeneratedIcon('itest-user-2', id)).toBeNull();
    // The owner can still consume it (the cross-user attempt did not delete it).
    expect(await consumeGeneratedIcon('itest-user-1', id)).not.toBeNull();
  });

  it('sets a bounded TTL on the stored key', async () => {
    const id = await storeGeneratedIcon('itest-user-ttl', { svg: '<svg/>' });
    const ttl = await redisService
      .getPublisher()
      .ttl(`icongen:itest-user-ttl:${id}`);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(3600);
    await consumeGeneratedIcon('itest-user-ttl', id); // cleanup
  });
});
