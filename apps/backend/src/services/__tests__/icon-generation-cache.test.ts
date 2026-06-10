import { describe, test, expect, spyOn, beforeEach } from 'bun:test';
import { redisService } from '../redis';
import {
  storeGeneratedIcon,
  consumeGeneratedIcon,
} from '../icon-generation-cache';

/**
 * The generation cache is the core of the "server holds the SVG" design: the
 * client gets a token, never the authority to supply SVG. These tests use an
 * in-memory fake of the ioredis client (no real Redis) and assert the security
 * properties: single-use, per-user scoping, and miss-on-unknown.
 */
function makeFakeRedis() {
  const store = new Map<string, string>();
  const client = {
    set: (k: string, v: string) => {
      store.set(k, v);
      return Promise.resolve('OK');
    },
    get: (k: string) => Promise.resolve(store.has(k) ? store.get(k)! : null),
    del: (k: string) => Promise.resolve(store.delete(k) ? 1 : 0),
  };
  return { store, client };
}

describe('icon-generation-cache', () => {
  let fake: ReturnType<typeof makeFakeRedis>;

  beforeEach(() => {
    fake = makeFakeRedis();
    spyOn(redisService, 'getPublisher').mockReturnValue(fake.client as never);
  });

  test('store then consume returns the cached payload', async () => {
    const id = await storeGeneratedIcon('user-1', {
      svg: '<svg><path d="M0 0"/></svg>',
      moderatedAiPrompt: 'a cat',
      expandedDescription: 'a sitting cat',
    });
    const got = await consumeGeneratedIcon('user-1', id);
    expect(got?.svg).toBe('<svg><path d="M0 0"/></svg>');
    expect(got?.moderatedAiPrompt).toBe('a cat');
    expect(got?.expandedDescription).toBe('a sitting cat');
  });

  test('is single-use — a second consume returns null', async () => {
    const id = await storeGeneratedIcon('user-1', { svg: '<svg/>' });
    expect(await consumeGeneratedIcon('user-1', id)).not.toBeNull();
    expect(await consumeGeneratedIcon('user-1', id)).toBeNull();
  });

  test('token is scoped to the storing user', async () => {
    const id = await storeGeneratedIcon('user-1', { svg: '<svg/>' });
    // Another user cannot consume it...
    expect(await consumeGeneratedIcon('user-2', id)).toBeNull();
    // ...and the cross-user attempt does not consume the owner's entry.
    expect(await consumeGeneratedIcon('user-1', id)).not.toBeNull();
  });

  test('unknown/expired token returns null', async () => {
    expect(
      await consumeGeneratedIcon(
        'user-1',
        '00000000-0000-0000-0000-000000000000',
      ),
    ).toBeNull();
  });

  test('generationId is a UUID (satisfies the save-schema)', async () => {
    const id = await storeGeneratedIcon('user-1', { svg: '<svg/>' });
    expect(id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
  });

  test('stores under a per-user key (not guessable across users)', async () => {
    const id = await storeGeneratedIcon('user-1', { svg: '<svg/>' });
    const keys = [...fake.store.keys()];
    expect(keys).toHaveLength(1);
    expect(keys[0]).toContain('user-1');
    expect(keys[0]).toContain(id);
  });
});
