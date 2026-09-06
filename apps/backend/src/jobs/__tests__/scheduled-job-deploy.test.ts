/**
 * The deploy contract for scheduled jobs, read from the REAL workflow file.
 *
 * `scheduled-job-registry.test.ts` mirrors `JOB_TABLE` by hand, which cannot
 * catch the two failures this file exists for, because both live in the
 * workflow rather than in the registry:
 *
 * 1. **The jobs must keep their VPC flags.** Cloud SQL is private-IP only
 *    (`ipv4Enabled: false`, 10.77.1.3), so `--set-cloudsql-instances` alone
 *    reaches nothing: the Auth proxy still needs a route into the VPC. The
 *    2026-08-05 cutover deployed all 25 jobs without `--network`, `--subnet`
 *    or `--vpc-egress`, into a project with no VPC at all. Every job failed on
 *    every run for five days and no test, gate or alarm noticed. See
 *    docs/production-incidents/2026-08-10-scheduled-jobs-total-outage.md.
 *
 * 2. **The retirement list must not name a job we deploy.** The jobs now live
 *    in the app project, where 18 of the 25 registry names collide with a
 *    legacy `/cron/*` trigger id, so the deploy step REPOINTS those triggers
 *    rather than creating duplicates. Putting one of them in the retirement
 *    list would delete the trigger the same deploy just fixed, which is the
 *    outage recreating itself out of its own cleanup.
 *
 * Both assertions read the shipped YAML, so they fail on the edit that causes
 * the problem rather than on a copy of it.
 */
import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';

const { SCHEDULED_JOB_NAMES } = await import('../scheduled-job-registry');

const WORKFLOW_PATH = join(
  import.meta.dir,
  '../../../../../.github/workflows/deploy-backend.yml',
);
const workflow = readFileSync(WORKFLOW_PATH, 'utf8');

/** The `NAME|SCHEDULE` heredoc CI iterates to deploy each job. */
function jobTableNames(): string[] {
  const block = workflow.match(
    /JOB_TABLE=\$\(cat <<'LIST'\n([\s\S]*?)\n\s*LIST/,
  );
  if (!block) throw new Error('JOB_TABLE not found in deploy-backend.yml');
  return block[1]!
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => line.split('|')[0]!.trim());
}

/** The legacy scheduler ids the deploy deletes outright. */
function retiredNames(): string[] {
  const block = workflow.match(/OLD_JOBS="\n([\s\S]*?)\n\s*"/);
  if (!block) throw new Error('OLD_JOBS not found in deploy-backend.yml');
  return block[1]!
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

/** The text of one `- name:` step of the workflow (`text` defaults to the shipped file). */
function workflowStep(name: string, text: string = workflow): string {
  const start = text.indexOf(`- name: ${name}`);
  expect(start).toBeGreaterThan(-1);
  const next = text.indexOf('\n      - name:', start + 1);
  return text.slice(start, next === -1 ? undefined : next);
}

/** The text of the step that deploys the Cloud Run Jobs. */
function jobDeployStep(text: string = workflow): string {
  return workflowStep('Deploy Scheduled Jobs', text);
}

/**
 * The secret NAMES the job deploy actually mounts.
 *
 * Parsed from the `for S in ...; do` list rather than searched for in the step
 * text. Searching the text passes on a mention in a COMMENT: an earlier
 * version of this file asserted `step.toContain('RECEIPT_CONTRIBUTOR_KEY_SECRET')`
 * and stayed green when that secret was deleted from the list, because the
 * comment above it explains why the secret matters. Falsification caught it;
 * the shape is the fix.
 */
function jobSecretNames(text: string = workflow): string[] {
  const block = jobDeployStep(text).match(/for S in ([\s\S]*?); do/);
  if (!block)
    throw new Error('job secret list not found in deploy-backend.yml');
  return block[1]!
    .split(/[\s\\]+/)
    .map((token) => token.trim())
    .filter((token) => /^[A-Z][A-Z0-9_]*$/.test(token));
}

/**
 * Secrets the HTTP service mounts that NO job may hold. A job process serves
 * no HTTP request, so a key that only gates inbound requests has no reader in
 * a job, and mounting it there only widens where the key lives (least
 * privilege). Named one by one so the failure this contract exists for, the
 * service adding a secret and the jobs forgetting it, still fires on any
 * secret not named here.
 */
const SERVICE_ONLY_SECRETS: readonly string[] = [
  // The staff API gate (`middleware/admin-key.ts`, support tickets A1): the
  // admin app presents it as `X-Admin-Key`; only `requireAdminKey` reads it.
  'ADMIN_API_KEY',
];

/** The secret NAMES the service deploy mounts (`NAME=NAME:latest`). */
function serviceSecretNames(text: string = workflow): string[] {
  const step = workflowStep('Deploy to Cloud Run (Production Mode)', text);
  return [...step.matchAll(/([A-Z_]+)=\1:latest/g)].map((m) => m[1]!);
}

/** Service secrets the jobs neither mount nor are excused from mounting. */
function missingJobSecrets(text: string = workflow): string[] {
  const mounted = jobSecretNames(text);
  return serviceSecretNames(text).filter(
    (name) => !mounted.includes(name) && !SERVICE_ONLY_SECRETS.includes(name),
  );
}

describe('scheduled job deploy contract', () => {
  it('deploys every registered job and nothing else', () => {
    expect(jobTableNames().slice().sort()).toEqual(
      SCHEDULED_JOB_NAMES.slice().sort(),
    );
  });

  it('never retires a trigger this deploy also creates', () => {
    // The self-inflicted-outage guard. A registry name in OLD_JOBS would be
    // created by the deploy step and deleted by the retirement step in the
    // same run, leaving that job with no trigger at all.
    const deployed = new Set(jobTableNames());
    const collisions = retiredNames().filter((name) => deployed.has(name));
    expect(collisions).toEqual([]);
  });

  it('gives the jobs VPC egress, or they cannot reach the database', () => {
    const step = jobDeployStep();
    // All three are required together: the network interface, the subnet, and
    // the egress mode. The backend service deploy passes the same three.
    expect(step).toContain('--network default');
    expect(step).toContain('--subnet default');
    expect(step).toContain('--vpc-egress private-ranges-only');
  });

  it('still mounts the Cloud SQL instance alongside the VPC flags', () => {
    // Necessary but NOT sufficient on its own; this is exactly what the broken
    // cutover shipped, and it is why the assertion above exists beside it.
    expect(jobDeployStep()).toContain('--set-cloudsql-instances');
  });

  it('runs the jobs in the app project, where the VPC and database are', () => {
    const step = jobDeployStep();
    expect(step).not.toContain('--project "${{ env.JOBS_PROJECT_ID }}"');
    expect(step).toContain('--project "${{ env.PROJECT_ID }}"');
  });

  it('gives jobs the same env file as the service, not a hand-picked subset', () => {
    // The subset WAS the bug. `paddle-reconciliation` died on a missing
    // PADDLE_API_KEY the first night connectivity worked, and
    // `receipt-price-contribution` would have died the same night on
    // RECEIPT_CONTRIBUTOR_KEY_SECRET. Picking a new subset moves the same
    // failure to a different job.
    const step = jobDeployStep();
    expect(step).toContain('cp backend.env.yaml');
    expect(step).toContain('--env-vars-file');
    // The connection string must come from that file, not be restated here,
    // or the two can disagree about which database a job talks to.
    expect(step).not.toContain('DATABASE_URL=postgresql://');
  });

  it('passes every secret the service passes, except the ones named service-only', () => {
    // Read the service's own deploy rather than a copy of its list, so adding
    // a secret to the service and forgetting the jobs fails here.
    expect(serviceSecretNames().length).toBeGreaterThan(0);
    expect(missingJobSecrets()).toEqual([]);
  });

  it('still fails on a service secret the jobs forget that is not named service-only', () => {
    // The must-fail for the exemption above: a scratch secret appended to the
    // service list, and nothing else changed, is reported missing.
    const anchor = 'SSE_PUBLISH_TOKEN=SSE_PUBLISH_TOKEN:latest';
    expect(workflow).toContain(anchor);
    const mutated = workflow.replace(
      anchor,
      `${anchor},SCRATCH_ONLY_KEY=SCRATCH_ONLY_KEY:latest`,
    );
    expect(missingJobSecrets(mutated)).toEqual(['SCRATCH_ONLY_KEY']);
  });

  it('never mounts a service-only secret on the jobs', () => {
    // The other direction of the exemption: the staff-API key has no reader
    // in a job, so a job holding it is a wider blast radius for nothing.
    const mounted = jobSecretNames();
    for (const name of SERVICE_ONLY_SECRETS) {
      expect(serviceSecretNames()).toContain(name);
      expect(mounted).not.toContain(name);
    }
  });

  it('passes the secrets the job code actually reads', () => {
    // Named explicitly, because each has a job that cannot run without it and
    // the failure is per-job rather than fleet-wide, so it surfaces one night
    // at a time rather than all at once.
    const mounted = jobSecretNames();
    for (const secret of [
      'PADDLE_API_KEY', // paddle-reconciliation
      'RECEIPT_CONTRIBUTOR_KEY_SECRET', // receipt-price-contribution + backstop
      'RESEND_API_KEY', // bill-due-digests, inactive-account-removal
      'GOOGLE_FONTS_API_KEY', // sync-google-fonts
      'PLAID_CLIENT_ID', // plaid-lapsed-reaper
      'PLAID_SECRET',
      'PLAID_ENCRYPTION_KEY',
    ]) {
      expect(mounted).toContain(secret);
    }
  });

  it('disables Redis in job processes, and still routes SSE through the proxy', () => {
    const step = jobDeployStep();
    // A job has no route to Memorystore. Without REDIS_DISABLED it dials
    // 127.0.0.1:6379 and retries forever, which floods the logs and keeps the
    // event loop alive so the process cannot exit. `redis-config.ts` documents
    // this flag for exactly that; the scheduled jobs simply never set it.
    expect(step).toContain("REDIS_DISABLED: '1'");
    // Safe only because publish() checks the proxy BEFORE the disabled flag,
    // so events still reach users. If this pairing were ever broken, jobs
    // would silently stop publishing SSE updates, which no test downstream of
    // here would notice.
    expect(step).toContain('SSE_PUBLISH_URL:');
    expect(step).toContain('SSE_PUBLISH_TOKEN');
  });
});
