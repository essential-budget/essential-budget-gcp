/**
 * Route tests: POST /cron/bill-due-digests authentication.
 *
 * Pins the X-Cron-Auth gate (timing-safe compare against CRON_AUTH_TOKEN)
 * and that an authorized call reaches the digest job and returns its stats.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgresql://localhost:5432/test';
process.env.CRON_AUTH_TOKEN = 'test-cron-token';

import { describe, expect, it, mock } from 'bun:test';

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
