import { describe, expect, test } from 'bun:test';
import { buildRedisConfig } from '../redis-config';

describe('buildRedisConfig', () => {
  test('defaults to localhost:6379 with eager connect outside development', () => {
    expect(buildRedisConfig({})).toEqual({
      disabled: false,
      host: 'localhost',
      port: 6379,
      password: undefined,
      lazyConnect: false,
    });
  });

  test('maps REDIS_HOST / REDIS_PORT / REDIS_AUTH_TOKEN', () => {
    const config = buildRedisConfig({
      REDIS_HOST: 'redis.internal',
      REDIS_PORT: '6380',
      REDIS_AUTH_TOKEN: 'secret',
    });
    expect(config.host).toBe('redis.internal');
    expect(config.port).toBe(6380);
    expect(config.password).toBe('secret');
    expect(config.disabled).toBe(false);
  });

  test('connects lazily in development, eagerly in production', () => {
    expect(buildRedisConfig({ NODE_ENV: 'development' }).lazyConnect).toBe(
      true,
    );
    expect(buildRedisConfig({ NODE_ENV: 'production' }).lazyConnect).toBe(
      false,
    );
  });

  test('REDIS_DISABLED=1 disables and forces lazyConnect even in production', () => {
    const config = buildRedisConfig({
      REDIS_DISABLED: '1',
      NODE_ENV: 'production',
    });
    expect(config.disabled).toBe(true);
    expect(config.lazyConnect).toBe(true);
  });

  test('REDIS_DISABLED must be exactly "1"', () => {
    expect(buildRedisConfig({ REDIS_DISABLED: 'true' }).disabled).toBe(false);
    expect(buildRedisConfig({ REDIS_DISABLED: '0' }).disabled).toBe(false);
    expect(buildRedisConfig({ REDIS_DISABLED: '' }).disabled).toBe(false);
  });
});
