/**
 * Route tests: POST /cron/bill-due-digests authentication.
 *
 * Pins the X-Cron-Auth gate (timing-safe compare against CRON_AUTH_TOKEN)
 * and that an authorized call reaches the digest job and returns its stats.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgresql://localhost:5432/test';
process.env.CRON_AUTH_TOKEN = 'test-cron-token';

import {
  afterAll,
  beforeEach,
  describe,
  expect,
  it,
  mock,
  spyOn,
} from 'bun:test';

// Every override below spreads the real module and gates on cronMockActive,
// delegating back to the real binding after this file's afterAll: bun's
// mock.module is process-global with no unmock, and this file's old naked
// barrel replacement (two factories, nothing else) erased every other
// repository factory from the namespace later files capture, while its
// one-method redisService replacement dropped the singleton every other
// consumer holds (D-035).
let cronMockActive = true;
afterAll(() => {
  cronMockActive = false;
});

const realBarrel = { ...(await import('../../repositories')) };

const registerVersion = mock(async () => 'app-update-1');

mock.module('../../repositories', () => ({
  ...realBarrel,
  createGoogleFontsRepository: (
    ...args: Parameters<typeof realBarrel.createGoogleFontsRepository>
  ) =>
    cronMockActive
      ? ({} as ReturnType<typeof realBarrel.createGoogleFontsRepository>)
      : realBarrel.createGoogleFontsRepository(...args),
  createAppUpdateRepository: (
    ...args: Parameters<typeof realBarrel.createAppUpdateRepository>
  ) =>
    cronMockActive
      ? ({ registerVersion } as unknown as ReturnType<
          typeof realBarrel.createAppUpdateRepository
        >)
      : realBarrel.createAppUpdateRepository(...args),
}));

const publish = mock(async () => undefined);

// redisService is a singleton OBJECT: spyOn patches the one instance every
// importer holds, in any load order; the module itself is never mocked.
import { redisService } from '../../services/redis';
const publishSpy = spyOn(redisService, 'publish').mockImplementation(
  publish as typeof redisService.publish,
);
afterAll(() => {
  publishSpy.mockRestore();
});

// The old job-runner mock that stood here was vestigial: cron-jobs.ts is a
// CI/CD hook and never imports the job runner (see its own comment), and the
// mocked `runJob` key does not even exist on the real module.

const { default: cronApp } = await import('../cron-jobs');

beforeEach(() => {
  registerVersion.mockClear();
  publish.mockClear();
});

/**
 * The shared-token guard on the /cron mount.
 *
 * It used to be exercised through /cron/bill-due-digests. Every
 * scheduled-job route is gone now that jobs run as Cloud Run Jobs in their
 * own project, so these point at the one endpoint left on this mount. The
 * guard is middleware on '*', so it still runs before routing.
 */
describe('/cron auth guard', () => {
  it('rejects requests without the X-Cron-Auth header', async () => {
    const response = await cronApp.request('/register-app-version', {
      method: 'POST',
    });
    expect(response.status).toBe(401);
  });

  it('rejects requests with a wrong token', async () => {
    const response = await cronApp.request('/register-app-version', {
      method: 'POST',
      headers: { 'X-Cron-Auth': 'wrong-token-value' },
    });
    expect(response.status).toBe(401);
  });

  it('rejects a token of a different length (timing-safe length check)', async () => {
    const response = await cronApp.request('/register-app-version', {
      method: 'POST',
      headers: { 'X-Cron-Auth': 'x' },
    });
    expect(response.status).toBe(401);
  });

  it('no longer serves a scheduled-job route', async () => {
    // The job moved to a Cloud Run Job; the endpoint must be gone, not
    // merely unused, or it stays reachable with the shared token.
    const response = await cronApp.request('/bill-due-digests', {
      method: 'POST',
      headers: { 'X-Cron-Auth': 'test-cron-token' },
    });
    expect(response.status).toBe(404);
  });
});

describe('POST /cron/register-app-version', () => {
  it('registers the version from X-App-Version without parsing the body', async () => {
    const response = await cronApp.request('/register-app-version', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Cron-Auth': 'test-cron-token',
        'X-App-Version': '1.9.5',
      },
      body: '{ not json',
    });

    expect(response.status).toBe(200);
    expect(registerVersion).toHaveBeenCalledWith('1.9.5', undefined);
    expect(publish).toHaveBeenCalledTimes(1);

    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      success: true,
      version: '1.9.5',
      updateId: 'app-update-1',
    });
  });

  it('keeps the JSON body fallback for existing callers', async () => {
    const response = await cronApp.request('/register-app-version', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Cron-Auth': 'test-cron-token',
      },
      body: JSON.stringify({
        version: '1.9.6',
        releaseNotes: 'Patch release',
      }),
    });

    expect(response.status).toBe(200);
    expect(registerVersion).toHaveBeenCalledWith('1.9.6', 'Patch release');
  });

  it('returns 400 for a malformed JSON body when no version header is present', async () => {
    const response = await cronApp.request('/register-app-version', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Cron-Auth': 'test-cron-token',
      },
      body: '{ not json',
    });

    expect(response.status).toBe(400);
    expect(registerVersion).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });
});
