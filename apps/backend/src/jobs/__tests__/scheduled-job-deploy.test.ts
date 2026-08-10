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

/** The text of the step that deploys the Cloud Run Jobs. */
function jobDeployStep(): string {
  const start = workflow.indexOf('- name: Deploy Scheduled Jobs');
  expect(start).toBeGreaterThan(-1);
  const next = workflow.indexOf('\n      - name:', start + 1);
  return workflow.slice(start, next === -1 ? undefined : next);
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

  it('disables Redis in job processes, and still routes SSE through the proxy', () => {
    const step = jobDeployStep();
    // A job has no route to Memorystore. Without REDIS_DISABLED it dials
    // 127.0.0.1:6379 and retries forever, which floods the logs and keeps the
    // event loop alive so the process cannot exit. `redis-config.ts` documents
    // this flag for exactly that; the scheduled jobs simply never set it.
    expect(step).toContain('REDIS_DISABLED=1');
    // Safe only because publish() checks the proxy BEFORE the disabled flag,
    // so events still reach users. If this pairing were ever broken, jobs
    // would silently stop publishing SSE updates.
    expect(step).toContain('SSE_PUBLISH_URL=');
    expect(step).toContain('SSE_PUBLISH_TOKEN=');
  });
});
