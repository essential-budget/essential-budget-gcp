/**
 * Plaid Partition Management Job
 *
 * Monthly job that manages plaid_synced_transactions partitions:
 * 1. Creates partitions for upcoming months (3 months ahead)
 * 2. Drops partitions older than TTL (12 months)
 * 3. Warns if DEFAULT partition has rows (indicates a gap in range coverage)
 *
 * Schedule: 1st of month at 3:00 AM UTC
 *
 * Partition naming: plaid_synced_transactions_YYYY_MM
 * TTL: 12 months (configurable)
 *
 * TESTABILITY: All external dependencies are injectable via the deps parameter.
 * Production code calls with no arguments to use defaults.
 * Tests can inject mocks for all dependencies.
 */

import { sql as defaultSql } from '../db/config';
import type { Sql } from 'postgres';

// ============================================================================
// TYPES
// ============================================================================

const DEFAULT_MONTHS_AHEAD = 3;
const DEFAULT_TTL_MONTHS = 12;

export interface PartitionManagementResult {
  [key: string]: unknown;
  partitionsCreated: string[];
  partitionsDropped: string[];
  defaultPartitionRows: number;
}

export interface PartitionManagementDeps {
  sql: Sql;
  ttlMonths?: number;
  monthsAhead?: number;
  /**
   * The clock the TTL cutoff is measured from. Injectable so a test can sit a
   * partition exactly either side of the boundary; without it the cutoff moves
   * with the calendar and the boundary is the one thing that cannot be pinned.
   */
  now?: () => Date;
}

// ============================================================================
// JOB IMPLEMENTATION
// ============================================================================

export async function runPlaidPartitionManagement(
  deps: PartitionManagementDeps = { sql: defaultSql },
): Promise<PartitionManagementResult> {
  const { sql } = deps;
  const ttlMonths = deps.ttlMonths ?? DEFAULT_TTL_MONTHS;
  const monthsAhead = deps.monthsAhead ?? DEFAULT_MONTHS_AHEAD;

  const partitionsCreated: string[] = [];
  const partitionsDropped: string[] = [];

  // 1. Create future partitions (current month + N months ahead)
  for (let i = 0; i <= monthsAhead; i++) {
    const result = await sql<Array<{ partition_name: string | null }>>`
      SELECT fn_create_plaid_partition(
        (date_trunc('month', CURRENT_DATE) + (${i} || ' months')::interval)::date
      ) AS partition_name
    `;
    if (result[0]?.partition_name) {
      partitionsCreated.push(result[0].partition_name);
    }
  }

  // 2. Find and drop partitions older than TTL
  const partitions = await sql<Array<{ partition_name: string }>>`
    SELECT c.relname AS partition_name
    FROM pg_class c
    JOIN pg_inherits i ON c.oid = i.inhrelid
    JOIN pg_class p ON p.oid = i.inhparent
    WHERE p.relname = 'plaid_synced_transactions'
      AND c.relname != 'plaid_synced_transactions_default'
      AND c.relname LIKE 'plaid_synced_transactions_%'
    ORDER BY c.relname
  `;

  // Copied before mutation, so an injected clock handing back a shared Date is
  // not rewound under the caller by the setMonth/setDate below.
  const cutoff = deps.now ? new Date(deps.now()) : new Date();
  cutoff.setMonth(cutoff.getMonth() - ttlMonths);
  cutoff.setDate(1); // First of the cutoff month

  for (const row of partitions) {
    const match = row.partition_name.match(/(\d{4})_(\d{2})$/);
    if (!match) continue;

    const partitionDate = new Date(
      parseInt(match[1]),
      parseInt(match[2]) - 1,
      1,
    );
    if (partitionDate < cutoff) {
      const safeName = `plaid_synced_transactions_${match[1]}_${match[2]}`;
      await sql`SELECT fn_drop_plaid_partition(${safeName})`;
      partitionsDropped.push(safeName);
    }
  }

  // 3. Check DEFAULT partition for stray rows
  const defaultCheck = await sql<Array<{ row_count: number }>>`
    SELECT COUNT(*)::integer AS row_count
    FROM plaid_synced_transactions_default
  `;
  const defaultPartitionRows = defaultCheck[0]?.row_count ?? 0;

  if (defaultPartitionRows > 0) {
    console.warn(
      `[plaid-partition-management] WARNING: ${defaultPartitionRows} rows in DEFAULT partition. ` +
        `Transactions exist with dates outside defined partition ranges.`,
    );
  }

  return { partitionsCreated, partitionsDropped, defaultPartitionRows };
}
