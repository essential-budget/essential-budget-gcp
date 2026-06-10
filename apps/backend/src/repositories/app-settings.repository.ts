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

// ============================================================================
// REPOSITORY INTERFACE
// ============================================================================

export interface AppSettingsRepository {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
}

// ============================================================================
// IMPLEMENTATION
// ============================================================================

export function createAppSettingsRepository(
  options?: AppSettingsRepositoryOptions,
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
  };
}
