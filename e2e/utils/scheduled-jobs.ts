/**
 * Run a scheduled job from an e2e spec, the way production runs it.
 *
 * Scheduled jobs used to be HTTP routes under `/cron/*`, and specs that needed
 * one to have run POSTed to it. Those routes were deliberately removed (defect
 * D-022 and the security review that followed): every job is now a Cloud Run
 * Job started by Cloud Scheduler through the Cloud Run Admin API, so none of
 * them has, or should have, a public endpoint. The specs kept POSTing, got 404,
 * and failed in `beforeAll` with an assertion that said only "expected true".
 *
 * This runs the SAME entrypoint the deployed Cloud Run Job runs
 * (`src/scripts/run-scheduled-job.ts`, which delegates to the shared registry),
 * against the e2e database, and treats the process exit code as the result,
 * exactly as Cloud Run does. So a spec that needs a job's output exercises the
 * real job wiring rather than a route that no longer exists, and a job broken in
 * production is a job broken here.
 *
 * The child process, its explicit environment and the error surfacing live in
 * `backend-script.ts`, shared with the staff-routes security spec.
 */

import { runBackendScript } from './backend-script';

/**
 * Run one scheduled job by its registry name and resolve when it has finished.
 *
 * THROWS on a non-zero exit, carrying the job's own stderr. That is the whole
 * point of surfacing it: the previous HTTP version asserted `response.ok()`,
 * so a failing job produced "expected true, received false" and nothing about
 * what went wrong.
 */
export async function runScheduledJob(jobName: string): Promise<string> {
  return runBackendScript(
    'src/scripts/run-scheduled-job.ts',
    [jobName],
    `Scheduled job "${jobName}"`,
  );
}

/**
 * Stage and publish the community price pool.
 *
 * Both jobs, in this order, because the rollup reads what the contribution
 * staged. Idempotent: the contribution drains a queue and the rollup upserts,
 * so a suite that calls this from more than one spec is fine.
 */
export async function runCommunityPricePipeline(): Promise<void> {
  await runScheduledJob('receipt-price-contribution');
  await runScheduledJob('receipt-price-rollup');
}
