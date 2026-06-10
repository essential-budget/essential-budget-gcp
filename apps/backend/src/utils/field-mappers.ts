/**
 * Field mappers for converting between frontend (abbreviated camelCase) and backend (snake_case) formats
 * Frontend uses short abbreviated names to reduce storage/bandwidth
 * Backend uses full snake_case names for PostgreSQL clarity
 */

import {
  transformSchedule,
  transformTransactionHashes,
  transformItemData,
} from './data-transformers';

// User field mappings
export const userFieldMap = {
  // Frontend -> Backend
  toBackend: {
    id: 'id',
    eml: 'email',
    nm: 'display_name',
    prv: 'provider',
    loc: 'locale',
    in: 'last_login',
    up: 'created_at',
    x: 'is_deleted',
    ddt: 'deleted_at',
    aiPreferences: 'ai_preferences',
  },
  // Backend -> Frontend
  toFrontend: {
    id: 'id',
    email: 'eml',
    display_name: 'nm',
    provider: 'prv',
    locale: 'loc',
    last_login: 'in',
    created_at: 'up',
    is_deleted: 'x',
    deleted_at: 'ddt',
    ai_preferences: 'aiPreferences',
    firebase_uid: undefined, // Don't send internal firebase_uid to frontend
    updated_at: undefined, // Don't send updated_at to frontend
    photo_url: undefined, // Currently not used in frontend type
  },
};

// Budget field mappings
export const budgetFieldMap = {
  // Frontend -> Backend
  toBackend: {
    id: 'id',
    usr: 'user_id',
    nm: 'name',
    cur: 'currency',
    sort: 'sort_order',
    x: 'is_deleted',
    ddt: 'deleted_at',
    ai: 'is_ai_generated',
    int: 'is_integrated_ai',
  },
  // Backend -> Frontend
  toFrontend: {
    id: 'id',
    user_id: 'usr',
    name: 'nm',
    currency: 'cur',
    sort_order: 'sort',
    is_deleted: 'x',
    deleted_at: 'ddt',
    is_ai_generated: 'ai',
    is_integrated_ai: 'int',
    // PostgreSQL-only fields not sent to frontend
    description: undefined,
    amount: undefined,
    period: undefined,
    start_date: undefined,
    end_date: undefined,
    color: undefined,
    icon: undefined,
    is_active: undefined,
    metadata: undefined,
    created_at: undefined,
    updated_at: undefined,
  },
};

// Account field mappings
export const accountFieldMap = {
  // Frontend -> Backend
  toBackend: {
    id: 'id',
    usr: 'user_id',
    bgt: 'budget_id',
    nm: 'name',
    tp: 'type',
    bal: 'balance',
    clr: 'color',
    x: 'is_deleted',
    ddt: 'deleted_at',
  },
  // Backend -> Frontend
  toFrontend: {
    id: 'id',
    user_id: 'usr',
    budget_id: 'bgt',
    name: 'nm',
    type: 'tp',
    balance: 'bal',
    color: 'clr',
    is_deleted: 'x',
    deleted_at: 'ddt',
    // PostgreSQL-only fields
    currency: undefined,
    institution_name: undefined,
    last_four: undefined,
    is_active: undefined,
    metadata: undefined,
    created_at: undefined,
    updated_at: undefined,
  },
};

// Item field mappings
export const itemFieldMap = {
  // Frontend -> Backend
  toBackend: {
    id: 'id',
    usr: 'user_id',
    bgt: 'budget_id',
    acc: 'account_id',
    cat: 'category_id',
    nm: 'name',
    am: 'amount',
    tp: 'type',
    dt: 'date',
    dts: 'recurring_days',
    nts: 'notes',
    tg: 'tags',
    att: 'attachments',
    txHsh: 'transaction_hashes',
    st: 'status',
  },
  // Backend -> Frontend
  toFrontend: {
    id: 'id',
    user_id: 'usr',
    budget_id: 'bgt',
    account_id: 'acc',
    category_id: 'cat',
    name: 'nm',
    amount: 'am',
    type: 'tp',
    date: 'dt',
    recurring_days: 'dts',
    notes: 'nts',
    tags: 'tg',
    attachments: 'att',
    transaction_hashes: 'txHsh',
    status: 'st',
    // PostgreSQL-only fields
    is_recurring: undefined,
    recurring_schedule: undefined,
    metadata: undefined,
    created_at: undefined,
    updated_at: undefined,
  },
};

// Category field mappings
export const categoryFieldMap = {
  // Frontend -> Backend
  toBackend: {
    id: 'id',
    usr: 'user_id',
    bgt: 'budget_id',
    nm: 'name',
    tp: 'type',
    clr: 'color',
    icn: 'icon',
    x: 'is_deleted',
  },
  // Backend -> Frontend
  toFrontend: {
    id: 'id',
    user_id: 'usr',
    budget_id: 'bgt',
    name: 'nm',
    type: 'tp',
    color: 'clr',
    icon: 'icn',
    is_deleted: 'x',
    // PostgreSQL-only fields
    parent_id: undefined,
    sort_order: undefined,
    is_system: undefined,
    created_at: undefined,
    updated_at: undefined,
  },
};

// Generic mapper function
export function mapFields<T extends Record<string, unknown>>(
  data: T,
  fieldMap: Record<string, string | undefined>,
  toBackend: boolean = true,
): Record<string, unknown> {
  const mapped: Record<string, unknown> = {};

  for (const [fromField, toField] of Object.entries(fieldMap)) {
    if (toField !== undefined && data[fromField] !== undefined) {
      mapped[toField] = convertValue(data[fromField], toBackend);
    }
  }

  return mapped;
}

// Convert values between frontend and backend formats
// IMPORTANT: Frontend normalizes dates to noon UTC for timezone safety
function convertValue(value: unknown, toBackend: boolean = true): unknown {
  // Handle null/undefined
  if (value === null || value === undefined) {
    return value;
  }

  // Convert Date values
  // Frontend sends dates as ISO strings normalized to noon UTC
  // Backend stores them as DATE/TIMESTAMPTZ in PostgreSQL
  if (value instanceof Date) {
    return toBackend ? value : value.toISOString();
  }

  // Handle date strings coming from frontend (already normalized to noon UTC)
  if (
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(value)
  ) {
    return toBackend ? new Date(value) : value;
  }

  // Handle special fields like schedules
  if (
    Array.isArray(value) &&
    value.length > 0 &&
    typeof value[0] === 'object'
  ) {
    // Check if it looks like a schedule array
    if ('am' in value[0] || 'amount' in value[0]) {
      return transformSchedule(value, toBackend);
    }
    // Check if it looks like transaction hashes
    if ('h' in value[0] || 'hash' in value[0]) {
      return transformTransactionHashes(value, toBackend);
    }
    // Otherwise handle as regular array
    return value.map((v) => convertValue(v, toBackend));
  }

  // Handle arrays recursively
  if (Array.isArray(value)) {
    return value.map((v) => convertValue(v, toBackend));
  }

  // Handle nested objects recursively
  if (value && typeof value === 'object' && value.constructor === Object) {
    const converted: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value)) {
      converted[key] = convertValue(val, toBackend);
    }
    return converted;
  }

  return value;
}

// Helper functions for each entity type
export const mappers = {
  user: {
    toBackend: (frontendUser: unknown) =>
      mapFields(
        frontendUser as Record<string, unknown>,
        userFieldMap.toBackend,
        true,
      ),
    toFrontend: (backendUser: unknown) =>
      mapFields(
        backendUser as Record<string, unknown>,
        userFieldMap.toFrontend,
        false,
      ),
  },
  budget: {
    toBackend: (frontendBudget: unknown) =>
      mapFields(
        frontendBudget as Record<string, unknown>,
        budgetFieldMap.toBackend,
        true,
      ),
    toFrontend: (backendBudget: unknown) =>
      mapFields(
        backendBudget as Record<string, unknown>,
        budgetFieldMap.toFrontend,
        false,
      ),
  },
  account: {
    toBackend: (frontendAccount: unknown) =>
      mapFields(
        frontendAccount as Record<string, unknown>,
        accountFieldMap.toBackend,
        true,
      ),
    toFrontend: (backendAccount: unknown) =>
      mapFields(
        backendAccount as Record<string, unknown>,
        accountFieldMap.toFrontend,
        false,
      ),
  },
  item: {
    toBackend: (frontendItem: unknown) => {
      // Use enhanced item transformation
      const basicMapped = mapFields(
        frontendItem as Record<string, unknown>,
        itemFieldMap.toBackend,
        true,
      );
      return transformItemData(basicMapped, true);
    },
    toFrontend: (backendItem: unknown) => {
      // Use enhanced item transformation
      const transformed = transformItemData(
        backendItem as Record<string, unknown>,
        false,
      );
      return mapFields(transformed, itemFieldMap.toFrontend, false);
    },
  },
  category: {
    toBackend: (frontendCategory: unknown) =>
      mapFields(
        frontendCategory as Record<string, unknown>,
        categoryFieldMap.toBackend,
        true,
      ),
    toFrontend: (backendCategory: unknown) =>
      mapFields(
        backendCategory as Record<string, unknown>,
        categoryFieldMap.toFrontend,
        false,
      ),
  },
};

// Batch mapping functions
export function mapArrayToBackend<T>(
  data: T[],
  entityType: keyof typeof mappers,
): unknown[] {
  return data.map((item) => mappers[entityType].toBackend(item));
}

export function mapArrayToFrontend<T>(
  data: T[],
  entityType: keyof typeof mappers,
): unknown[] {
  return data.map((item) => mappers[entityType].toFrontend(item));
}
