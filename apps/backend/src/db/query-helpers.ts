import { sql } from './config';

/**
 * Query helpers for the normalized PostgreSQL database.
 * These work with the actual database schema, not the frontend DTOs.
 * The repository layer will handle transforming to frontend format.
 */

// Type for SQL parameter values
export type SqlParameter = string | number | boolean | Date | null;
export type SqlParameters = SqlParameter[];

// Database row types (raw from PostgreSQL)
export interface DbCategory {
  id: string;
  budget_id: string;
  type: 'I' | 'E';
  name: string;
  description?: string | null;
  icon_name?: string | null;
  foreground_color?: string | null;
  background_color?: string | null;
  sort_order: number;
  parent_id?: string | null;
  created_at: Date;
  updated_at: Date;
}

export interface DbAccount {
  id: string;
  budget_id: string;
  name: string;
  description?: string | null;
  balance: number;
  foreground_color?: string | null;
  background_color?: string | null;
  icon_name?: string | null;
  sort_order: number;
  created_at: Date;
  updated_at: Date;
}

export interface DbSchedule {
  id: string;
  item_id: string;
  amount: number;
  is_repeating: boolean;
  is_weekly: boolean;
  interval_every?: number | null;
  one_time_date?: Date | null;
  start_date?: Date | null;
  has_end: boolean;
  end_date?: Date | null;
  monthly_dates?: number[];
  week_days?: number[];
  created_at: Date;
  updated_at: Date;
}

export interface DbTransactionHash {
  id: string;
  item_id: string;
  hash: string;
  processed_date: Date;
  created_at: Date;
}

export interface DbItemWithRelations {
  id: string;
  budget_id: string;
  account_id: string;
  category_id: string;
  name: string;
  description?: string | null;
  bank_description?: string | null;
  track_actuals: boolean;
  auto_pay: boolean;
  sort_order: number;
  created_at: Date;
  updated_at: Date;
  schedules: DbSchedule[];
  deleted_positions: number[];
  resolved_positions: number[];
  transaction_hashes: DbTransactionHash[];
  category: DbCategory | null;
  account: DbAccount | null;
}

// User queries
export const userQueries = {
  async findByFirebaseUid(firebaseUid: string) {
    const result = await sql`
      SELECT * FROM users WHERE firebase_uid = ${firebaseUid}
    `;
    return result[0] || null;
  },

  async create(data: {
    firebase_uid: string;
    email: string;
    display_name?: string;
    photo_url?: string;
    provider?: string;
    locale?: string;
  }) {
    const [user] = await sql`
      INSERT INTO users (
        firebase_uid, email, display_name, photo_url, provider, locale
      ) VALUES (
        ${data.firebase_uid}, ${data.email}, ${data.display_name || null},
        ${data.photo_url || null}, ${data.provider || null}, ${data.locale || 'en-US'}
      )
      RETURNING *
    `;
    return user;
  },

  async update(id: string, data: Partial<{
    email: string;
    display_name: string;
    photo_url: string;
    last_login: Date;
  }>) {
    const setClauses: string[] = [];
    const values: SqlParameter[] = [id];
    let paramIndex = 2;

    if (data.email !== undefined) {
      setClauses.push(`email = $${paramIndex++}`);
      values.push(data.email);
    }
    if (data.display_name !== undefined) {
      setClauses.push(`display_name = $${paramIndex++}`);
      values.push(data.display_name);
    }
    if (data.photo_url !== undefined) {
      setClauses.push(`photo_url = $${paramIndex++}`);
      values.push(data.photo_url);
    }
    if (data.last_login !== undefined) {
      setClauses.push(`last_login = $${paramIndex++}`);
      values.push(data.last_login.toISOString());
    }

    if (setClauses.length === 0) return null;

    setClauses.push('updated_at = NOW()');

    const queryText = `
      UPDATE users
      SET ${setClauses.join(', ')}
      WHERE id = $1
      RETURNING *
    `;

    const result = await sql.unsafe(queryText, values as SqlParameters);
    return result[0] || null;
  }
};

// Budget queries
export const budgetQueries = {
  async findById(id: string) {
    const result = await sql`
      SELECT * FROM budgets WHERE id = ${id}
    `;
    return result[0] || null;
  },

  async findByUserId(userId: string) {
    return await sql`
      SELECT * FROM budgets
      WHERE user_id = ${userId} AND (is_deleted = false OR is_deleted IS NULL)
      ORDER BY sort_order, name
    `;
  },

  async create(userId: string, data: {
    name: string;
    currency?: string;
    sort_order?: number;
    is_ai_generated?: boolean;
    is_integrated_ai?: boolean;
  }) {
    const [budget] = await sql`
      INSERT INTO budgets (
        user_id, name, currency, sort_order,
        is_ai_generated, is_integrated_ai
      ) VALUES (
        ${userId}, ${data.name}, ${data.currency || 'USD'},
        ${data.sort_order || 0}, ${data.is_ai_generated || false},
        ${data.is_integrated_ai || false}
      )
      RETURNING *
    `;
    return budget;
  },

  async update(id: string, userId: string, data: Partial<{
    name: string;
    currency: string;
    sort_order: number;
    is_deleted: boolean;
    deleted_at: Date;
  }>) {
    const setClauses: string[] = [];
    const values: SqlParameter[] = [id, userId];
    let paramIndex = 3;

    if (data.name !== undefined) {
      setClauses.push(`name = $${paramIndex++}`);
      values.push(data.name);
    }
    if (data.currency !== undefined) {
      setClauses.push(`currency = $${paramIndex++}`);
      values.push(data.currency);
    }
    if (data.sort_order !== undefined) {
      setClauses.push(`sort_order = $${paramIndex++}`);
      values.push(data.sort_order);
    }
    if (data.is_deleted !== undefined) {
      setClauses.push(`is_deleted = $${paramIndex++}`);
      values.push(data.is_deleted);
      if (data.is_deleted) {
        setClauses.push(`deleted_at = NOW()`);
      }
    }

    if (setClauses.length === 0) return null;

    setClauses.push('updated_at = NOW()');

    const queryText = `
      UPDATE budgets
      SET ${setClauses.join(', ')}
      WHERE id = $1 AND user_id = $2
      RETURNING *
    `;

    const result = await sql.unsafe(queryText, values as SqlParameters);
    return result[0] || null;
  },

  async delete(id: string, userId: string) {
    const result = await sql`
      UPDATE budgets
      SET is_deleted = true, deleted_at = NOW(), updated_at = NOW()
      WHERE id = ${id} AND user_id = ${userId}
      RETURNING id
    `;
    return result.length > 0;
  }
};

// Account queries
export const accountQueries = {
  async findById(accountId: string) {
    const [account] = await sql`
      SELECT * FROM accounts
      WHERE id = ${accountId}
    `;
    return account || null;
  },

  async findByBudgetId(budgetId: string) {
    return await sql`
      SELECT * FROM accounts
      WHERE budget_id = ${budgetId}
      ORDER BY sort_order, name
    `;
  },

  async create(budgetId: string, data: {
    name: string;
    description?: string;
    balance?: number;
    foreground_color?: string;
    background_color?: string;
    icon_name?: string;
    sort_order?: number;
  }) {
    const [account] = await sql`
      INSERT INTO accounts (
        budget_id, name, description, balance,
        foreground_color, background_color, icon_name, sort_order
      ) VALUES (
        ${budgetId}, ${data.name}, ${data.description || null}, ${data.balance || 0},
        ${data.foreground_color || null}, ${data.background_color || null},
        ${data.icon_name || null}, ${data.sort_order || 0}
      )
      RETURNING *
    `;
    return account;
  },

  async update(id: string, data: Partial<{
    name: string;
    description: string;
    balance: number;
    foreground_color: string;
    background_color: string;
    icon_name: string;
    sort_order: number;
  }>) {
    const setClauses: string[] = [];
    const values: SqlParameter[] = [id];
    let paramIndex = 2;

    Object.entries(data).forEach(([key, value]) => {
      if (value !== undefined) {
        setClauses.push(`${key} = $${paramIndex++}`);
        values.push(value);
      }
    });

    if (setClauses.length === 0) return null;

    setClauses.push('updated_at = NOW()');

    const queryText = `
      UPDATE accounts
      SET ${setClauses.join(', ')}
      WHERE id = $1
      RETURNING *
    `;

    const result = await sql.unsafe(queryText, values as SqlParameters);
    return result[0] || null;
  }
};

// Category queries
export const categoryQueries = {
  async findById(categoryId: string) {
    const [category] = await sql`
      SELECT * FROM categories
      WHERE id = ${categoryId}
    `;
    return category || null;
  },

  async findByBudgetId(budgetId: string) {
    return await sql`
      SELECT * FROM categories
      WHERE budget_id = ${budgetId}
      ORDER BY sort_order, name
    `;
  },

  async create(budgetId: string, data: {
    type: 'I' | 'E';
    name: string;
    description?: string;
    icon_name?: string;
    foreground_color?: string;
    background_color?: string;
    sort_order?: number;
    parent_id?: string;
  }) {
    const [category] = await sql`
      INSERT INTO categories (
        budget_id, type, name, description, icon_name,
        foreground_color, background_color, sort_order, parent_id
      ) VALUES (
        ${budgetId}, ${data.type}, ${data.name}, ${data.description || null},
        ${data.icon_name || null}, ${data.foreground_color || null},
        ${data.background_color || null}, ${data.sort_order || 0},
        ${data.parent_id || null}
      )
      RETURNING *
    `;
    return category;
  }
};

// Item queries
export const itemQueries = {
  async findByBudgetId(budgetId: string) {
    return await sql`
      SELECT * FROM items
      WHERE budget_id = ${budgetId}
      ORDER BY sort_order, name
    `;
  },

  async findById(id: string) {
    const result = await sql`
      SELECT * FROM items WHERE id = ${id}
    `;
    return result[0] || null;
  },

  async findByAccountId(budgetId: string, accountId: string) {
    return await sql`
      SELECT * FROM items
      WHERE budget_id = ${budgetId} AND account_id = ${accountId}
      ORDER BY sort_order, name
    `;
  },

  async findByCategoryId(budgetId: string, categoryId: string) {
    return await sql`
      SELECT * FROM items
      WHERE budget_id = ${budgetId} AND category_id = ${categoryId}
      ORDER BY sort_order, name
    `;
  },

  async create(data: {
    budget_id: string;
    account_id: string;
    category_id: string;
    name: string;
    description?: string;
    bank_description?: string;
    track_actuals?: boolean;
    auto_pay?: boolean;
    sort_order?: number;
  }) {
    const [item] = await sql`
      INSERT INTO items (
        budget_id, account_id, category_id, name, description,
        bank_description, track_actuals, auto_pay, sort_order
      ) VALUES (
        ${data.budget_id}, ${data.account_id}, ${data.category_id},
        ${data.name}, ${data.description || null},
        ${data.bank_description || null}, ${data.track_actuals || false},
        ${data.auto_pay || false}, ${data.sort_order || 0}
      )
      RETURNING *
    `;
    return item;
  },

  async update(id: string, data: Partial<{
    name: string;
    description: string;
    bank_description: string;
    track_actuals: boolean;
    auto_pay: boolean;
    sort_order: number;
    account_id: string;
    category_id: string;
  }>) {
    const setClauses: string[] = [];
    const values: SqlParameter[] = [id];
    let paramIndex = 2;

    Object.entries(data).forEach(([key, value]) => {
      if (value !== undefined) {
        setClauses.push(`${key} = $${paramIndex++}`);
        values.push(value);
      }
    });

    if (setClauses.length === 0) return null;

    setClauses.push('updated_at = NOW()');

    const queryText = `
      UPDATE items
      SET ${setClauses.join(', ')}
      WHERE id = $1
      RETURNING *
    `;

    const result = await sql.unsafe(queryText, values as SqlParameters);
    return result[0] || null;
  },

  async delete(id: string) {
    const result = await sql`
      DELETE FROM items
      WHERE id = ${id}
      RETURNING id
    `;
    return result.length > 0;
  }
};

// Schedule queries
export const scheduleQueries = {
  async findByItemId(itemId: string) {
    const schedules = await sql`
      SELECT * FROM schedules
      WHERE item_id = ${itemId}
      ORDER BY created_at
    `;

    // Get monthly dates for each schedule
    for (const schedule of schedules) {
      const monthlyDates = await sql`
        SELECT day_of_month FROM schedule_monthly_dates
        WHERE schedule_id = ${schedule.id}
        ORDER BY day_of_month
      `;
      schedule.monthly_dates = monthlyDates.map(d => d.day_of_month);

      const weekDays = await sql`
        SELECT day_of_week FROM schedule_weekdays
        WHERE schedule_id = ${schedule.id}
        ORDER BY day_of_week
      `;
      schedule.week_days = weekDays.map(d => d.day_of_week);
    }

    return schedules;
  },

  async create(itemId: string, data: {
    amount: number;
    is_repeating?: boolean;
    is_weekly?: boolean;
    interval_every?: number;
    one_time_date?: Date;
    start_date?: Date;
    has_end?: boolean;
    end_date?: Date;
    monthly_dates?: number[];
    week_days?: number[];
  }) {
    const [schedule] = await sql`
      INSERT INTO schedules (
        item_id, amount, is_repeating, is_weekly, interval_every,
        one_time_date, start_date, has_end, end_date
      ) VALUES (
        ${itemId}, ${data.amount}, ${data.is_repeating || false},
        ${data.is_weekly || false}, ${data.interval_every || null},
        ${data.one_time_date || null}, ${data.start_date || null},
        ${data.has_end || false}, ${data.end_date || null}
      )
      RETURNING *
    `;

    // Add monthly dates if provided
    if (data.monthly_dates && data.monthly_dates.length > 0) {
      for (const day of data.monthly_dates) {
        await sql`
          INSERT INTO schedule_monthly_dates (schedule_id, day_of_month)
          VALUES (${schedule.id}, ${day})
        `;
      }
    }

    // Add week days if provided
    if (data.week_days && data.week_days.length > 0) {
      for (const day of data.week_days) {
        await sql`
          INSERT INTO schedule_weekdays (schedule_id, day_of_week)
          VALUES (${schedule.id}, ${day})
        `;
      }
    }

    return schedule;
  }
};

// Item positions (resolved/deleted)
export const itemPositionQueries = {
  async getDeletedPositions(itemId: string) {
    const result = await sql`
      SELECT position FROM item_deleted_positions
      WHERE item_id = ${itemId}
      ORDER BY position
    `;
    return result.map(r => r.position);
  },

  async getResolvedPositions(itemId: string) {
    const result = await sql`
      SELECT position FROM item_resolved_positions
      WHERE item_id = ${itemId}
      ORDER BY position
    `;
    return result.map(r => r.position);
  },

  async addDeletedPosition(itemId: string, position: number) {
    await sql`
      INSERT INTO item_deleted_positions (item_id, position)
      VALUES (${itemId}, ${position})
      ON CONFLICT DO NOTHING
    `;
  },

  async addResolvedPosition(itemId: string, position: number) {
    await sql`
      INSERT INTO item_resolved_positions (item_id, position)
      VALUES (${itemId}, ${position})
      ON CONFLICT DO NOTHING
    `;
  }
};

// Transaction hash queries
export const transactionHashQueries = {
  async findByItemId(itemId: string) {
    return await sql`
      SELECT hash, processed_date, created_at
      FROM transaction_hashes
      WHERE item_id = ${itemId}
      ORDER BY created_at DESC
    `;
  },

  async create(itemId: string, hash: string, processedDate?: Date) {
    const result = await sql`
      INSERT INTO transaction_hashes (item_id, hash, processed_date)
      VALUES (${itemId}, ${hash}, ${processedDate || new Date()})
      ON CONFLICT (hash) DO NOTHING
      RETURNING *
    `;

    if (result.length === 0) {
      // Hash already exists
      const existing = await sql`
        SELECT * FROM transaction_hashes WHERE hash = ${hash}
      `;
      throw new Error(`Duplicate transaction detected. Existing item_id: ${existing[0]?.item_id}`);
    }

    return result[0];
  },

  async exists(hash: string) {
    const result = await sql`
      SELECT 1 FROM transaction_hashes WHERE hash = ${hash} LIMIT 1
    `;
    return result.length > 0;
  }
};

// Subscription queries
export const subscriptionQueries = {
  async findByUserId(userId: string) {
    const result = await sql`
      SELECT * FROM subscriptions WHERE user_id = ${userId}
    `;
    return result[0] || null;
  },

  async upsert(data: {
    user_id: string;
    stripe_customer_id?: string;
    stripe_subscription_id?: string;
    status?: string;
    tier?: string;
    source?: string;
    current_period_start?: Date;
    current_period_end?: Date;
    cancel_at?: Date;
    canceled_at?: Date;
    trial_start?: Date;
    trial_end?: Date;
  }) {
    const [subscription] = await sql`
      INSERT INTO subscriptions (
        user_id, stripe_customer_id, stripe_subscription_id,
        status, tier, source, current_period_start, current_period_end,
        cancel_at, canceled_at, trial_start, trial_end
      ) VALUES (
        ${data.user_id}, ${data.stripe_customer_id || null},
        ${data.stripe_subscription_id || null}, ${data.status || 'free'},
        ${data.tier || 'free'}, ${data.source || null},
        ${data.current_period_start || null}, ${data.current_period_end || null},
        ${data.cancel_at || null}, ${data.canceled_at || null},
        ${data.trial_start || null}, ${data.trial_end || null}
      )
      ON CONFLICT (user_id) DO UPDATE SET
        stripe_customer_id = EXCLUDED.stripe_customer_id,
        stripe_subscription_id = EXCLUDED.stripe_subscription_id,
        status = EXCLUDED.status,
        tier = EXCLUDED.tier,
        source = EXCLUDED.source,
        current_period_start = EXCLUDED.current_period_start,
        current_period_end = EXCLUDED.current_period_end,
        cancel_at = EXCLUDED.cancel_at,
        canceled_at = EXCLUDED.canceled_at,
        trial_start = EXCLUDED.trial_start,
        trial_end = EXCLUDED.trial_end,
        updated_at = NOW()
      RETURNING *
    `;
    return subscription;
  }
};

// Helper to get complete item with all relations
export async function getItemWithRelations(itemId: string): Promise<DbItemWithRelations | null> {
  const item = await itemQueries.findById(itemId);
  if (!item) return null;

  const [schedules, deletedPositions, resolvedPositions, transactionHashes, category, account] = await Promise.all([
    scheduleQueries.findByItemId(itemId),
    itemPositionQueries.getDeletedPositions(itemId),
    itemPositionQueries.getResolvedPositions(itemId),
    transactionHashQueries.findByItemId(itemId),
    item.category_id ? categoryQueries.findById(item.category_id) : Promise.resolve(null),
    item.account_id ? accountQueries.findById(item.account_id) : Promise.resolve(null)
  ]);

  return {
    id: item.id,
    budget_id: item.budget_id,
    account_id: item.account_id,
    category_id: item.category_id,
    name: item.name,
    description: item.description,
    bank_description: item.bank_description,
    track_actuals: item.track_actuals,
    auto_pay: item.auto_pay,
    sort_order: item.sort_order,
    created_at: item.created_at,
    updated_at: item.updated_at,
    schedules: schedules as unknown as DbSchedule[],
    deleted_positions: deletedPositions,
    resolved_positions: resolvedPositions,
    transaction_hashes: transactionHashes as unknown as DbTransactionHash[],
    category: category as unknown as DbCategory | null,
    account: account as unknown as DbAccount | null
  };
}

// Helper to get complete budget with all items
export async function getBudgetWithItems(budgetId: string) {
  const [budget, accounts, categories, items] = await Promise.all([
    budgetQueries.findById(budgetId),
    accountQueries.findByBudgetId(budgetId),
    categoryQueries.findByBudgetId(budgetId),
    itemQueries.findByBudgetId(budgetId)
  ]);

  if (!budget) return null;

  // Get all item details
  const itemsWithRelations = await Promise.all(
    items.map(item => getItemWithRelations(item.id))
  );

  return {
    ...budget,
    accounts,
    categories,
    items: itemsWithRelations
  };
}