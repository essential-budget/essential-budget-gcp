/**
 * Data transformation utilities for PostgreSQL data formats
 * Handles conversion between frontend abbreviated formats and backend snake_case formats
 */

import type { Account, Flow } from '@my-eb-app/shared/types/budget-tracker';

/**
 * Mask account names for public budgets
 * Returns accounts with generic type-based names (e.g., "Checking", "Savings 1")
 * Also strips description for privacy
 */
export function maskAccountNames(accounts: Account[]): Account[] {
  const typeNames: Record<string, string> = {
    checking: 'Checking',
    savings: 'Savings',
  };

  // Count accounts per type
  const typeCounts = accounts.reduce(
    (acc, a) => {
      const typ = a.typ || 'checking';
      acc[typ] = (acc[typ] || 0) + 1;
      return acc;
    },
    {} as Record<string, number>,
  );

  // Track counter per type as we iterate
  const typeCounters: Record<string, number> = {};

  // Sort by sort order, then mask names
  return [...accounts]
    .sort((a, b) => a.sort - b.sort)
    .map((account) => {
      const typ = account.typ || 'checking';
      const typeName = typeNames[typ] || 'Account';
      const totalOfType = typeCounts[typ] || 1;

      typeCounters[typ] = (typeCounters[typ] || 0) + 1;
      const counter = typeCounters[typ];

      const maskedName =
        totalOfType === 1 ? typeName : `${typeName} ${counter}`;

      // Also strip description for privacy
      const { des: _des, ...rest } = account;
      return { ...rest, nm: maskedName };
    });
}

/**
 * Strip bank name field from items for public budgets.
 * The bnk field contains bank statement matching info which may reveal bank
 * details. This applies to ALL users (including owners) when a budget is
 * public. Also filters out nulls (defensive — some callers pass partially
 * populated arrays).
 */
export function stripBankFields(items: (Flow | null)[]): Flow[] {
  return items
    .filter((item): item is Flow => item !== null)
    .map(({ bnk: _bnk, ...rest }) => rest as Flow);
}

/**
 * One schedule entry, in EITHER direction.
 *
 * The same function reads the abbreviated frontend shape and the full
 * PostgreSQL shape, so every field is optional: which half is populated depends
 * on `toBackend`. Typed rather than `any` so a renamed field is a compile
 * error here instead of silently becoming `undefined` in the output.
 */
export interface ScheduleEntryShape {
  // Frontend (abbreviated)
  am?: number;
  tp?: string;
  rec?: boolean;
  dts?: unknown[];
  st?: string | number | Date | null;
  en?: string | number | Date | null;
  nts?: string;
  auto?: boolean;
  // Backend (PostgreSQL)
  amount?: number;
  type?: string;
  recurring?: boolean;
  recurring_days?: unknown[];
  start_date?: Date | string | null;
  end_date?: Date | string | null;
  notes?: string;
  auto_pay?: boolean;
}

/**
 * Transform schedule array between frontend and backend formats
 * Frontend uses abbreviated format, backend uses full format
 */
export function transformSchedule(
  schedule: ScheduleEntryShape[],
  toBackend: boolean,
): Record<string, unknown>[] {
  if (!Array.isArray(schedule)) return [];

  return schedule.map((sch) => {
    if (toBackend) {
      // Convert from frontend format to PostgreSQL
      return {
        amount: sch.am || 0,
        type: sch.tp || 'E',
        recurring: sch.rec || false,
        recurring_days: sch.dts || [],
        start_date: sch.st ? new Date(sch.st) : null,
        end_date: sch.en ? new Date(sch.en) : null,
        notes: sch.nts || '',
        auto_pay: sch.auto || false,
      };
    } else {
      // Convert from PostgreSQL to frontend format
      return {
        am: sch.amount || 0,
        tp: sch.type || 'E',
        rec: sch.recurring || false,
        dts: sch.recurring_days || [],
        st: sch.start_date,
        en: sch.end_date,
        nts: sch.notes || '',
        auto: sch.auto_pay || false,
      };
    }
  });
}

/** One transaction hash, in either direction. See `ScheduleEntryShape`. */
export interface TransactionHashShape {
  h?: string;
  t?: string | number | Date | null;
  hash?: string;
  timestamp?: Date | string | null;
}

/**
 * Transform transaction hashes between formats
 */
export function transformTransactionHashes(
  hashes: TransactionHashShape[],
  toBackend: boolean,
): Record<string, unknown>[] {
  if (!Array.isArray(hashes)) return [];

  return hashes.map((hash) => {
    if (toBackend) {
      // Convert from frontend format
      return {
        hash: hash.h,
        timestamp: hash.t ? new Date(hash.t) : null,
      };
    } else {
      // Convert to frontend format
      return {
        h: hash.hash,
        t: hash.timestamp,
      };
    }
  });
}

/**
 * Transform item data between frontend and backend formats
 */
export function transformItemData(
  item: Record<string, unknown>,
  toBackend: boolean,
): Record<string, unknown> {
  const transformed = { ...item };

  // Transform schedules
  if (item.sch || item.schedules) {
    const scheduleField = toBackend ? 'sch' : 'schedules';
    transformed.schedules = transformSchedule(
      item[scheduleField] as ScheduleEntryShape[],
      toBackend,
    );
    if (toBackend && item.sch) {
      delete transformed.sch;
    }
  }

  // Transform transaction hashes
  if (item.txHsh || item.transaction_hashes) {
    const hashField = toBackend ? 'txHsh' : 'transaction_hashes';
    transformed.transaction_hashes = transformTransactionHashes(
      item[hashField] as TransactionHashShape[],
      toBackend,
    );
    if (toBackend && item.txHsh) {
      delete transformed.txHsh;
    }
  }

  // Transform dates (PostgreSQL uses DATE/TIMESTAMPTZ)
  if (toBackend) {
    if (item.dt) transformed.date = item.dt;
    if (item.ddt) transformed.deleted_at = item.ddt;
  } else {
    if (item.date) transformed.dt = item.date;
    if (item.deleted_at) transformed.ddt = item.deleted_at;
  }

  // Transform resolved positions
  if (item.resolvedPositions || item.resolved_positions) {
    const posField = toBackend ? 'resolvedPositions' : 'resolved_positions';
    transformed.resolved_positions = item[posField] || [];
    if (!toBackend) {
      transformed.resolvedPositions = transformed.resolved_positions;
      delete transformed.resolved_positions;
    }
  }

  return transformed;
}

/**
 * Sanitize data for PostgreSQL insertion
 */
export function sanitizeForPostgres(
  data: Record<string, unknown>,
): Record<string, unknown> {
  const sanitized: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(data)) {
    // Skip undefined and null values
    if (value === undefined || value === null) {
      continue;
    }

    // Handle arrays
    if (Array.isArray(value)) {
      // PostgreSQL arrays need proper formatting
      sanitized[key] = value.map((item) => {
        if (typeof item === 'object' && item !== null) {
          return JSON.stringify(item);
        }
        return item;
      });
      continue;
    }

    // Handle nested objects - stringify for JSONB columns
    if (typeof value === 'object' && value.constructor === Object) {
      sanitized[key] = JSON.stringify(value);
      continue;
    }

    sanitized[key] = value;
  }

  return sanitized;
}

/**
 * Validate transformed data against expected schema
 */
export function validateTransformedData(
  data: Record<string, unknown>,
  requiredFields: string[],
  optionalFields: string[] = [],
): { valid: boolean; errors: string[] } {
  const errors: string[] = [];

  // Check required fields
  for (const field of requiredFields) {
    if (!(field in data) || data[field] === undefined || data[field] === null) {
      errors.push(`Missing required field: ${field}`);
    }
  }

  // Check for unexpected fields
  const allowedFields = new Set([...requiredFields, ...optionalFields]);
  for (const field in data) {
    if (!allowedFields.has(field)) {
      errors.push(`Unexpected field: ${field}`);
    }
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

export default {
  maskAccountNames,
  stripBankFields,
  transformSchedule,
  transformTransactionHashes,
  transformItemData,
  sanitizeForPostgres,
  validateTransformedData,
};
