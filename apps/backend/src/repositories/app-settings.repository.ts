/**
 * App Settings Repository
 *
 * Key-value store for application settings and job state.
 * Used by background jobs to persist state between runs.
 */

import { sql } from '../db/config';
import type postgres from 'postgres';

// ============================================================================
// TYPES
// ============================================================================

export interface AppSettingsRepositoryOptions {
  transactionClient?: postgres.TransactionSql;
}

export interface ReconciliationLogEntry {
  jobId: string;
  startedAt: Date;
  completedAt: Date;
  transactionsFound: number;
  transactionsProcessed: number;
  transactionsSkipped: number;
  transactionsFailed: number;
  errors: string[] | null;
}

// ============================================================================
// REPOSITORY INTERFACE
// ============================================================================

export interface AppSettingsRepository {
  // App Settings
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;

  // Reconciliation Log
  logReconciliationRun(entry: ReconciliationLogEntry): Promise<void>;
}

// ============================================================================
// IMPLEMENTATION
// ============================================================================

export function createAppSettingsRepository(
  options?: AppSettingsRepositoryOptions
): AppSettingsRepository {
  const client = options?.transactionClient || sql;

  return {
    /**
     * Get a setting value by key
     */
    async get(key: string): Promise<string | null> {
      // row-security-ignore: App settings are global, not user-scoped
      const [row] = await client`
        SELECT value FROM app_settings WHERE key = ${key}
      `;
      return row?.value ?? null;
    },

    /**
     * Set a setting value (upsert)
     */
    async set(key: string, value: string): Promise<void> {
      // row-security-ignore: App settings are global, not user-scoped
      await client`
        INSERT INTO app_settings (key, value, updated_at)
        VALUES (${key}, ${value}, NOW())
        ON CONFLICT (key) DO UPDATE SET
          value = EXCLUDED.value,
          updated_at = NOW()
      `;
    },

    /**
     * Log a reconciliation job run
     */
    async logReconciliationRun(entry: ReconciliationLogEntry): Promise<void> {
      // row-security-ignore: Reconciliation log is system-level, not user-scoped
      await client`
        INSERT INTO reconciliation_log (
          job_id,
          started_at,
          completed_at,
          transactions_found,
          transactions_processed,
          transactions_skipped,
          transactions_failed,
          errors
        ) VALUES (
          ${entry.jobId},
          ${entry.startedAt.toISOString()},
          ${entry.completedAt.toISOString()},
          ${entry.transactionsFound},
          ${entry.transactionsProcessed},
          ${entry.transactionsSkipped},
          ${entry.transactionsFailed},
          ${entry.errors ? JSON.stringify(entry.errors) : null}
        )
      `;
    },
  };
}
