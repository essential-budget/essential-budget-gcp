/**
 * Route tests: POST /cron/bill-due-digests authentication.
 *
 * Pins the X-Cron-Auth gate (timing-safe compare against CRON_AUTH_TOKEN)
 * and that an authorized call reaches the digest job and returns its stats.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgresql://localhost:5432/test';
process.env.CRON_AUTH_TOKEN = 'test-cron-token';

import { beforeEach, describe, expect, it, mock } from 'bun:test';

const registerVersion = mock(async () => 'app-update-1');

mock.module('../../repositories', () => ({
  createGoogleFontsRepository: mock(() => ({})),
  createAppUpdateRepository: mock(() => ({
    registerVersion,
  })),
}));

const publish = mock(async () => undefined);

mock.module('../../services/redis', () => ({
  redisService: {
    publish,
  },
}));

mock.module('../../jobs/bill-due-digest.job', () => ({
  runBillDueDigestJob: mock(() =>
    Promise.resolve({
      processed: 5,
      digestsCreated: 2,
      skipped: 3,
      failed: 0,
      hasMore: false,
    }),
  ),
}));

// Bypass job_execution_log persistence; keep the route's contract.
mock.module('../../utils/job-runner', () => ({
  runJob: async (
    c: { json: (body: unknown, status?: number) => Response },
    jobName: string,
    jobFn: () => Promise<Record<string, unknown>>,
  ) => {
    const result = await jobFn();
    return c.json({ success: true, jobId: `${jobName}-test`, ...result });
  },
}));

const { default: cronApp } = await import('../cron-jobs');

beforeEach(() => {
  registerVersion.mockClear();
  publish.mockClear();
});

describe('POST /cron/bill-due-digests auth', () => {
  it('rejects requests without the X-Cron-Auth header', async () => {
    const response = await cronApp.request('/bill-due-digests', {
      method: 'POST',
    });
    expect(response.status).toBe(401);
  });

  it('rejects requests with a wrong token', async () => {
    const response = await cronApp.request('/bill-due-digests', {
      method: 'POST',
      headers: { 'X-Cron-Auth': 'wrong-token-value' },
    });
    expect(response.status).toBe(401);
  });

  it('rejects a token of a different length (timing-safe length check)', async () => {
    const response = await cronApp.request('/bill-due-digests', {
      method: 'POST',
      headers: { 'X-Cron-Auth': 'x' },
    });
    expect(response.status).toBe(401);
  });

  it('runs the job and returns its stats with the correct token', async () => {
    const response = await cronApp.request('/bill-due-digests', {
      method: 'POST',
      headers: { 'X-Cron-Auth': 'test-cron-token' },
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      success: true,
      processed: 5,
      digestsCreated: 2,
      skipped: 3,
      failed: 0,
      hasMore: false,
    });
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
