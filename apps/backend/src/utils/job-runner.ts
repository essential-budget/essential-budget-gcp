/**
 * Job Runner Utility
 *
 * Provides a wrapper for executing scheduled jobs with:
 * - Automatic logging to job_execution_log table
 * - Error handling and status tracking
 * - Duration measurement
 * - Consistent response format
 *
 * Usage:
 * ```typescript
 * const { result } = await executeJob('my-job', async () => {
 *   return { recordsProcessed: 42 };
 * });
 * ```
 *
 * There used to be a `runJob(c, ...)` variant that wrapped the same work in a
 * Hono response, for when every scheduled job was an HTTP route. Jobs now run
 * as their own Cloud Run Job executions and no caller passes a request
 * context, so it was deleted rather than left as a second way to do this.
 */

import { createJobExecutionRepository } from '../repositories/job-execution.repository';

// ============================================================================
// TYPES
// ============================================================================

export interface JobResult {
  [key: string]: unknown;
}

export type JobFunction<T extends JobResult = JobResult> = () => Promise<T>;

export interface JobRunnerOptions {
  /**
   * Custom job ID (auto-generated if not provided)
   */
  jobId?: string;

  /**
   * Skip logging to database (useful for testing)
   */
  skipLogging?: boolean;
}

// ============================================================================
// JOB RUNNER
// ============================================================================

/**
 * Execute a job function directly without HTTP context.
 * Useful for background jobs or testing.
 *
 * @param jobName - Name of the job
 * @param jobFn - Async function that performs the job work
 * @param options - Optional configuration
 * @returns Job result or throws error
 */
export async function executeJob<T extends JobResult>(
  jobName: string,
  jobFn: JobFunction<T>,
  options: JobRunnerOptions = {},
): Promise<{ jobId: string; durationMs: number; result: T }> {
  const repo = createJobExecutionRepository();
  const startTime = Date.now();
  let jobId: string;

  // Start job execution record
  try {
    if (options.skipLogging) {
      jobId = options.jobId || `${jobName}-${Date.now()}`;
    } else {
      jobId = await repo.startJob({ jobName, jobId: options.jobId });
    }
  } catch (dbError) {
    console.error(
      `[${jobName}] Failed to create job execution record:`,
      dbError,
    );
    jobId = options.jobId || `${jobName}-${Date.now()}`;
  }

  console.log(`[${jobName}] Starting job (ID: ${jobId})...`);

  try {
    const result = await jobFn();
    const durationMs = Date.now() - startTime;

    console.log(`[${jobName}] Job completed successfully in ${durationMs}ms`);

    if (!options.skipLogging) {
      try {
        await repo.completeJob({
          jobId,
          result: result as Record<string, unknown>,
        });
      } catch (dbError) {
        console.error(
          `[${jobName}] Failed to update job execution record:`,
          dbError,
        );
      }
    }

    return { jobId, durationMs, result };
  } catch (error) {
    const durationMs = Date.now() - startTime;

    console.error(`[${jobName}] Job failed after ${durationMs}ms:`, error);

    if (!options.skipLogging) {
      try {
        await repo.failJob({
          jobId,
          error: error instanceof Error ? error : new Error(String(error)),
        });
      } catch (dbError) {
        console.error(
          `[${jobName}] Failed to update job execution record with error:`,
          dbError,
        );
      }
    }

    throw error;
  }
}
