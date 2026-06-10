/**
 * Pure config builder for the Redis service (kept separate from redis.ts so it
 * can be unit-tested without constructing the RedisService singleton).
 *
 * REDIS_DISABLED=1 is for DB-only admin jobs (e.g. the grant-credits Cloud Run
 * Job) that run without a reachable Redis: clients are created lazily and the
 * pub/sub surface no-ops, so nothing dials a non-existent Redis, floods the
 * job logs with connection retries, or stalls shutdown. The API server must
 * never set it.
 */

export interface RedisServiceConfig {
  disabled: boolean;
  host: string;
  port: number;
  password: string | undefined;
  lazyConnect: boolean;
}

export function buildRedisConfig(
  env: Record<string, string | undefined> = process.env,
): RedisServiceConfig {
  const disabled = env.REDIS_DISABLED === '1';
  return {
    disabled,
    host: env.REDIS_HOST || 'localhost',
    port: parseInt(env.REDIS_PORT || '6379', 10),
    password: env.REDIS_AUTH_TOKEN,
    lazyConnect: disabled || env.NODE_ENV === 'development',
  };
}
