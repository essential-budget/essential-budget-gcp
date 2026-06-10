/**
 * Job Execution Repository
 *
 * Handles logging of cron job executions to the job_execution_log table.
 * Provides methods to start, complete, and fail job runs.
 */

import { sql } from '../db/config';
import { v4 as uuidv4 } from 'uuid';

// ============================================================================
// TYPES
// ============================================================================

export type JobStatus = 'running' | 'succeeded' | 'failed';

export interface JobExecutionRecord {
  id: string;
  jobName: string;
  jobId: string;
  status: JobStatus;
  startedAt: Date;
  completedAt: Date | null;
  durationMs: number | null;
  result: Record<string, unknown> | null;
  errorMessage: string | null;
  errorStack: string | null;
}

export interface StartJobParams {
  jobName: string;
  jobId?: string; // Auto-generated if not provided
}

export interface CompleteJobParams {
  jobId: string;
  result?: Record<string, unknown>;
}

export interface FailJobParams {
  jobId: string;
  error: Error | string;
  result?: Record<string, unknown>;
}

export interface JobExecutionRepository {
  /**
   * Start a new job execution record
   */
  startJob(params: StartJobParams): Promise<string>;

  /**
   * Mark a job as successfully completed
   */
  completeJob(params: CompleteJobParams): Promise<void>;

  /**
   * Mark a job as failed
   */
  failJob(params: FailJobParams): Promise<void>;

  /**
   * Get the most recent execution of a job
   */
  getLastExecution(jobName: string): Promise<JobExecutionRecord | null>;

  /**
   * Get recent executions for a job
   */
  getRecentExecutions(
    jobName: string,
    limit?: number,
  ): Promise<JobExecutionRecord[]>;

  /**
   * Cleanup old execution logs
   */
  cleanup(
    succeededRetentionDays?: number,
    failedRetentionDays?: number,
  ): Promise<{
    succeededDeleted: number;
    failedDeleted: number;
  }>;
}

// ============================================================================
// REPOSITORY IMPLEMENTATION
// ============================================================================

export function createJobExecutionRepository(): JobExecutionRepository {
  return {
    async startJob({ jobName, jobId }): Promise<string> {
      const id = jobId || `${jobName}-${uuidv4().slice(0, 8)}`;

      await sql`
        INSERT INTO job_execution_log (job_name, job_id, status, started_at)
        VALUES (${jobName}, ${id}, 'running', NOW())
      `;

      return id;
    },

    async completeJob({ jobId, result }): Promise<void> {
      await sql`
        UPDATE job_execution_log
        SET
          status = 'succeeded',
          completed_at = NOW(),
          duration_ms = EXTRACT(EPOCH FROM (NOW() - started_at))::INTEGER * 1000,
          result = ${result ? sql.json(result as never) : null}
        WHERE job_id = ${jobId}
          AND status = 'running'
      `;
    },

    async failJob({ jobId, error, result }): Promise<void> {
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      const errorStack = error instanceof Error ? error.stack : undefined;

      await sql`
        UPDATE job_execution_log
        SET
          status = 'failed',
          completed_at = NOW(),
          duration_ms = EXTRACT(EPOCH FROM (NOW() - started_at))::INTEGER * 1000,
          result = ${result ? sql.json(result as never) : null},
          error_message = ${errorMessage},
          error_stack = ${errorStack || null}
        WHERE job_id = ${jobId}
          AND status = 'running'
      `;
    },

    async getLastExecution(
      jobName: string,
    ): Promise<JobExecutionRecord | null> {
      const [row] = await sql<
        Array<{
          id: string;
          job_name: string;
          job_id: string;
          status: JobStatus;
          started_at: Date;
          completed_at: Date | null;
          duration_ms: number | null;
          result: Record<string, unknown> | null;
          error_message: string | null;
          error_stack: string | null;
        }>
      >`
        SELECT id, job_name, job_id, status, started_at, completed_at,
               duration_ms, result, error_message, error_stack
        FROM job_execution_log
        WHERE job_name = ${jobName}
        ORDER BY started_at DESC
        LIMIT 1
      `;

      if (!row) return null;

      return {
        id: row.id,
        jobName: row.job_name,
        jobId: row.job_id,
        status: row.status,
        startedAt: row.started_at,
        completedAt: row.completed_at,
        durationMs: row.duration_ms,
        result: row.result,
        errorMessage: row.error_message,
        errorStack: row.error_stack,
      };
    },

    async getRecentExecutions(
      jobName: string,
      limit = 10,
    ): Promise<JobExecutionRecord[]> {
      const rows = await sql<
        Array<{
          id: string;
          job_name: string;
          job_id: string;
          status: JobStatus;
          started_at: Date;
          completed_at: Date | null;
          duration_ms: number | null;
          result: Record<string, unknown> | null;
          error_message: string | null;
          error_stack: string | null;
        }>
      >`
        SELECT id, job_name, job_id, status, started_at, completed_at,
               duration_ms, result, error_message, error_stack
        FROM job_execution_log
        WHERE job_name = ${jobName}
        ORDER BY started_at DESC
        LIMIT ${limit}
      `;

      return rows.map((row) => ({
        id: row.id,
        jobName: row.job_name,
        jobId: row.job_id,
        status: row.status,
        startedAt: row.started_at,
        completedAt: row.completed_at,
        durationMs: row.duration_ms,
        result: row.result,
        errorMessage: row.error_message,
        errorStack: row.error_stack,
      }));
    },

    async cleanup(
      succeededRetentionDays = 90,
      failedRetentionDays = 180,
    ): Promise<{
      succeededDeleted: number;
      failedDeleted: number;
    }> {
      const [result] = await sql<
        Array<{
          succeeded_deleted: number;
          failed_deleted: number;
        }>
      >`
        SELECT * FROM fn_cleanup_job_execution_logs(${succeededRetentionDays}, ${failedRetentionDays})
      `;

      return {
        succeededDeleted: result.succeeded_deleted,
        failedDeleted: result.failed_deleted,
      };
    },
  };
}
