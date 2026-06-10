/**
 * Job Runner Utility
 *
 * Provides a wrapper for executing cron jobs with:
 * - Automatic logging to job_execution_log table
 * - Error handling and status tracking
 * - Duration measurement
 * - Consistent response format
 *
 * Usage:
 * ```typescript
 * app.post('/my-job', async (c) => {
 *   return runJob(c, 'my-job', async () => {
 *     // Job logic here
 *     return { recordsProcessed: 42 };
 *   });
 * });
 * ```
 */

import type { Context } from 'hono';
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

interface JobSuccessResponse {
  success: true;
  jobId: string;
  durationMs: number;
  timestamp: string;
  [key: string]: unknown;
}

interface JobFailureResponse {
  success: false;
  jobId: string;
  error: string;
  timestamp: string;
}

// ============================================================================
// JOB RUNNER
// ============================================================================

/**
 * Execute a job with automatic logging and error handling.
 *
 * @param c - Hono context
 * @param jobName - Name of the job (e.g., 'paddle-reconciliation')
 * @param jobFn - Async function that performs the job work
 * @param options - Optional configuration
 * @returns Hono response with job result or error
 */
export async function runJob<T extends JobResult>(
  c: Context,
  jobName: string,
  jobFn: JobFunction<T>,
  options: JobRunnerOptions = {},
): Promise<Response> {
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
    // If we can't even start the job record, log and continue anyway
    console.error(
      `[${jobName}] Failed to create job execution record:`,
      dbError,
    );
    jobId = options.jobId || `${jobName}-${Date.now()}`;
  }

  console.log(`[${jobName}] Starting job (ID: ${jobId})...`);

  try {
    // Execute the job
    const result = await jobFn();
    const durationMs = Date.now() - startTime;

    // Log success
    console.log(`[${jobName}] Job completed successfully in ${durationMs}ms`);

    // Update job execution record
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

    // Return success response
    const response: JobSuccessResponse = {
      success: true,
      jobId,
      durationMs,
      timestamp: new Date().toISOString(),
      ...result,
    };

    return c.json(response);
  } catch (error) {
    const durationMs = Date.now() - startTime;
    const errorMessage = error instanceof Error ? error.message : String(error);

    // Log failure
    console.error(`[${jobName}] Job failed after ${durationMs}ms:`, error);

    // Update job execution record with failure
    if (!options.skipLogging) {
      try {
        await repo.failJob({
          jobId,
          error: error instanceof Error ? error : new Error(errorMessage),
        });
      } catch (dbError) {
        console.error(
          `[${jobName}] Failed to update job execution record with error:`,
          dbError,
        );
      }
    }

    // Return error response
    const response: JobFailureResponse = {
      success: false,
      jobId,
      error: errorMessage,
      timestamp: new Date().toISOString(),
    };

    return c.json(response, 500);
  }
}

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
