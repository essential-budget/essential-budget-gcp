/**
 * Query helpers for efficiently retrieving normalized data and
 * returning it in the denormalized format expected by the frontend
 */

import { sql } from './config';
// import { mappers } from '../utils/field-mappers'; // Will be used for field mapping

/**
 * Get complete user data with all related preferences
 * Returns data in frontend format with abbreviated field names
 */
export async function getUserComplete(firebaseUid: string) {
  const result = await sql`
    SELECT
      u.id,
      u.firebase_uid,
      u.email,
      u.display_name,
      u.provider,
      u.locale,
      u.last_login,
      u.is_deleted,
      u.deleted_at,
      u.created_at,
      -- Email preferences
      ep.opt_out_all as email_opt_out_all,
      ep.opt_out_service_updates as email_opt_out_service,
      ep.opt_out_features as email_opt_out_features,
      -- AI preferences
      ap.ai_enabled,
      ap.provider as ai_provider,
      ap.reasoning_level as ai_reasoning_level,
      -- Subscription info
      s.status as subscription_status,
      s.tier as subscription_tier,
      s.source as subscription_source,
      s.expires_at as subscription_expires_at,
      s.stripe_customer_id,
      s.stripe_subscription_id,
      -- Settings
      us.last_selected_budget_id,
      us.planner_header_type
    FROM users u
    LEFT JOIN email_preferences ep ON u.id = ep.user_id
    LEFT JOIN ai_preferences ap ON u.id = ap.user_id
    LEFT JOIN subscriptions s ON u.id = s.user_id
    LEFT JOIN user_settings us ON u.id = us.user_id
    WHERE u.firebase_uid = ${firebaseUid}
  `;

  if (result.length === 0) return null;

  const user = result[0];

  // Transform to frontend format
  return {
    id: user.firebase_uid, // Frontend uses firebase_uid as id
    eml: user.email,
    nm: user.display_name,
    prv: user.provider,
    loc: user.locale,
    in: user.last_login,
    up: user.created_at,
    x: user.is_deleted,
    ddt: user.deleted_at,
    emlPref: user.email_opt_out_all !== null ? {
      optOut: user.email_opt_out_all,
      svcUpdates: user.email_opt_out_service,
      features: user.email_opt_out_features,
    } : undefined,
    aiPreferences: user.ai_enabled !== null ? {
      aiEnabled: user.ai_enabled,
      provider: user.ai_provider,
      reasoningLevel: user.ai_reasoning_level,
    } : undefined,
    subscription: user.subscription_status ? {
      status: user.subscription_tier === 'free' ? 'free' : 'premium',
      source: user.subscription_source,
      expiresAt: user.subscription_expires_at,
      stripeCustomerId: user.stripe_customer_id,
      stripeSubscriptionId: user.stripe_subscription_id,
    } : undefined,
  };
}

/**
 * Get all budgets for a user in frontend format
 */
export async function getUserBudgets(userId: string) {
  const result = await sql`
    SELECT
      id,
      name,
      currency,
      sort_order,
      is_deleted,
      deleted_at,
      is_ai_generated,
      is_integrated_ai
    FROM budgets
    WHERE user_id = ${userId}
      AND is_deleted = false
    ORDER BY sort_order, name
  `;

  return result.map(budget => ({
    id: budget.id,
    usr: userId,
    nm: budget.name,
    cur: budget.currency,
    sort: budget.sort_order,
    x: budget.is_deleted,
    ddt: budget.deleted_at,
    ai: budget.is_ai_generated,
    int: budget.is_integrated_ai,
  }));
}

/**
 * Get all accounts for a budget in frontend format
 */
export async function getBudgetAccounts(budgetId: string) {
  const result = await sql`
    SELECT
      id,
      name,
      description,
      balance,
      foreground_color,
      background_color,
      icon_name,
      sort_order
    FROM accounts
    WHERE budget_id = ${budgetId}
    ORDER BY sort_order, name
  `;

  return result.map(account => ({
    id: account.id,
    bgt: budgetId,
    nm: account.name,
    des: account.description,
    bal: Number(account.balance),
    clr: account.foreground_color,
    bg: account.background_color,
    icn: account.icon_name,
    sort: account.sort_order,
  }));
}

/**
 * Get all categories for a budget with hierarchy in frontend format
 */
export async function getBudgetCategories(budgetId: string) {
  const result = await sql`
    SELECT
      id,
      parent_id,
      type,
      name,
      description,
      icon_name,
      foreground_color,
      background_color,
      sort_order
    FROM categories
    WHERE budget_id = ${budgetId}
    ORDER BY sort_order, name
  `;

  // Build hierarchy
  const categoriesById = new Map();
  const rootCategories = [];

  // First pass: create all categories
  for (const cat of result) {
    const category = {
      id: cat.id,
      bgt: budgetId,
      typ: cat.type,
      nm: cat.name,
      des: cat.description,
      icn: cat.icon_name,
      clr: cat.foreground_color,
      bg: cat.background_color,
      sort: cat.sort_order,
      par: cat.parent_id,
      children: [],
    };
    categoriesById.set(cat.id, category);
  }

  // Second pass: build hierarchy
  for (const cat of result) {
    const category = categoriesById.get(cat.id);
    if (cat.parent_id) {
      const parent = categoriesById.get(cat.parent_id);
      if (parent) {
        parent.children.push(category);
      }
    } else {
      rootCategories.push(category);
    }
  }

  return rootCategories;
}

/**
 * Get items with all their schedules and related data
 */
export async function getBudgetItems(budgetId: string) {
  // Get items with their basic data
  const items = await sql`
    SELECT
      i.id,
      i.name,
      i.description,
      i.bank_description,
      i.track_actuals,
      i.auto_pay,
      i.sort_order,
      i.account_id,
      i.category_id,
      -- Account data
      a.name as account_name,
      a.balance as account_balance,
      -- Category data
      c.name as category_name,
      c.type as category_type
    FROM items i
    JOIN accounts a ON i.account_id = a.id
    JOIN categories c ON i.category_id = c.id
    WHERE i.budget_id = ${budgetId}
    ORDER BY i.sort_order, i.name
  `;

  // Get schedules for all items
  const itemIds = items.map(i => i.id);

  const schedules = await sql`
    SELECT
      s.id,
      s.item_id,
      s.amount,
      s.is_repeating,
      s.is_weekly,
      s.interval_every,
      s.one_time_date,
      s.start_date,
      s.has_end,
      s.end_date
    FROM schedules s
    WHERE s.item_id = ANY(${itemIds})
  `;

  // Get schedule monthly dates
  const scheduleIds = schedules.map(s => s.id);

  const monthlyDates = await sql`
    SELECT schedule_id, day_of_month
    FROM schedule_monthly_dates
    WHERE schedule_id = ANY(${scheduleIds})
    ORDER BY schedule_id, day_of_month
  `;

  // Get schedule weekdays
  const weekdays = await sql`
    SELECT schedule_id, day_of_week
    FROM schedule_weekdays
    WHERE schedule_id = ANY(${scheduleIds})
    ORDER BY schedule_id, day_of_week
  `;

  // Get deleted positions
  const deletedPositions = await sql`
    SELECT item_id, position
    FROM item_deleted_positions
    WHERE item_id = ANY(${itemIds})
    ORDER BY item_id, position
  `;

  // Get resolved positions
  const resolvedPositions = await sql`
    SELECT item_id, position
    FROM item_resolved_positions
    WHERE item_id = ANY(${itemIds})
    ORDER BY item_id, position
  `;

  // Get transaction hashes
  const txHashes = await sql`
    SELECT item_id, hash, processed_date
    FROM transaction_hashes
    WHERE item_id = ANY(${itemIds})
    ORDER BY item_id, processed_date DESC
  `;

  // Build the complete item objects
  const schedulesByItemId = new Map();
  const monthlyDatesByScheduleId = new Map();
  const weekdaysByScheduleId = new Map();
  const deletedByItemId = new Map();
  const resolvedByItemId = new Map();
  const hashesByItemId = new Map();

  // Group monthly dates by schedule
  for (const md of monthlyDates) {
    if (!monthlyDatesByScheduleId.has(md.schedule_id)) {
      monthlyDatesByScheduleId.set(md.schedule_id, []);
    }
    monthlyDatesByScheduleId.get(md.schedule_id).push(md.day_of_month);
  }

  // Group weekdays by schedule
  for (const wd of weekdays) {
    if (!weekdaysByScheduleId.has(wd.schedule_id)) {
      weekdaysByScheduleId.set(wd.schedule_id, []);
    }
    weekdaysByScheduleId.get(wd.schedule_id).push(wd.day_of_week);
  }

  // Group schedules by item
  for (const schedule of schedules) {
    if (!schedulesByItemId.has(schedule.item_id)) {
      schedulesByItemId.set(schedule.item_id, []);
    }

    schedulesByItemId.get(schedule.item_id).push({
      amt: Number(schedule.amount),
      rep: schedule.is_repeating,
      weekly: schedule.is_weekly,
      evy: schedule.interval_every,
      on: schedule.one_time_date,
      dts: monthlyDatesByScheduleId.get(schedule.id),
      beg: schedule.start_date,
      hasEnd: schedule.has_end,
      end: schedule.end_date,
      dys: weekdaysByScheduleId.get(schedule.id),
    });
  }

  // Group deleted positions by item
  for (const dp of deletedPositions) {
    if (!deletedByItemId.has(dp.item_id)) {
      deletedByItemId.set(dp.item_id, []);
    }
    deletedByItemId.get(dp.item_id).push(dp.position);
  }

  // Group resolved positions by item
  for (const rp of resolvedPositions) {
    if (!resolvedByItemId.has(rp.item_id)) {
      resolvedByItemId.set(rp.item_id, []);
    }
    resolvedByItemId.get(rp.item_id).push(rp.position);
  }

  // Group transaction hashes by item
  for (const th of txHashes) {
    if (!hashesByItemId.has(th.item_id)) {
      hashesByItemId.set(th.item_id, []);
    }
    hashesByItemId.get(th.item_id).push({
      h: th.hash,
      d: th.processed_date,
    });
  }

  // Build final item objects in frontend format
  return items.map(item => ({
    id: item.id,
    bgt: budgetId,
    nm: item.name,
    des: item.description,
    act: item.account_id,
    cat: item.category_id,
    auto: item.auto_pay,
    sort: item.sort_order,
    bnk: item.bank_description,
    trk: item.track_actuals,
    del: deletedByItemId.get(item.id),
    res: resolvedByItemId.get(item.id),
    txHsh: hashesByItemId.get(item.id),
    sch: schedulesByItemId.get(item.id) || [],
    // These are added at runtime by frontend
    // category: { ... }
    // account: { ... }
  }));
}

/**
 * Get item event changes for a budget
 */
export async function getItemEventChanges(budgetId: string, includeInHistory = false) {
  const changes = await sql`
    SELECT
      c.id,
      c.budget_id as "budgetId",
      c.item_id as "itemId",
      c.position as pos,
      c.name as nm,
      c.description as des,
      c.category_id as cat,
      c.account_id as act,
      c.sort_order as sort,
      c.amount as amt,
      c.status as sts,
      c.pay_on_date as "payOn",
      c.paid_date as "pdOn",
      c.is_in_history
    FROM item_event_changes c
    WHERE c.budget_id = ${budgetId}
      ${includeInHistory ? sql`` : sql`AND c.is_in_history = false`}
    ORDER BY c.item_id, c.position
  `;

  // Get transactions for all changes
  const changeIds = changes.map(c => c.id);

  const transactions = await sql`
    SELECT
      t.id,
      t.item_event_change_id,
      t.amount,
      t.date,
      t.description
    FROM transactions t
    WHERE t.item_event_change_id = ANY(${changeIds})
    ORDER BY t.date DESC
  `;

  // Group transactions by change
  const transactionsByChangeId = new Map();
  for (const tx of transactions) {
    if (!transactionsByChangeId.has(tx.item_event_change_id)) {
      transactionsByChangeId.set(tx.item_event_change_id, []);
    }
    transactionsByChangeId.get(tx.item_event_change_id).push({
      id: tx.id,
      amount: Number(tx.amount),
      date: tx.date,
      description: tx.description,
    });
  }

  // Build frontend format (already using correct field names from query)
  return changes.map(change => ({
    ...change,
    txs: transactionsByChangeId.get(change.id),
  }));
}

/**
 * Create or update an item event change
 */
export async function upsertItemEventChange(
  budgetId: string,
  itemId: string,
  position: number,
  changeData: {
    name?: string;
    description?: string;
    categoryId?: string;
    accountId?: string;
    sortOrder?: number;
    amount?: number;
    status?: 'S' | 'P' | 'R' | 'D';
    payOnDate?: Date;
    paidDate?: Date;
  }
) {
  // Check if a change already exists for this position
  const [existing] = await sql`
    SELECT id FROM item_event_changes
    WHERE item_id = ${itemId} AND position = ${position}
  `;

  if (existing) {
    // Update existing change
    const updates: Record<string, unknown> = {};
    if (changeData.name !== undefined) updates.name = changeData.name;
    if (changeData.description !== undefined) updates.description = changeData.description;
    if (changeData.categoryId !== undefined) updates.category_id = changeData.categoryId;
    if (changeData.accountId !== undefined) updates.account_id = changeData.accountId;
    if (changeData.sortOrder !== undefined) updates.sort_order = changeData.sortOrder;
    if (changeData.amount !== undefined) updates.amount = changeData.amount;
    if (changeData.status !== undefined) updates.status = changeData.status;
    if (changeData.payOnDate !== undefined) updates.pay_on_date = changeData.payOnDate;
    if (changeData.paidDate !== undefined) updates.paid_date = changeData.paidDate;

    const [updated] = await sql`
      UPDATE item_event_changes
      SET ${sql(updates)}
      WHERE id = ${existing.id}
      RETURNING *
    `;

    return updated;
  } else {
    // Create new change
    const [created] = await sql`
      INSERT INTO item_event_changes (
        budget_id,
        item_id,
        position,
        name,
        description,
        category_id,
        account_id,
        sort_order,
        amount,
        status,
        pay_on_date,
        paid_date,
        is_in_history
      ) VALUES (
        ${budgetId},
        ${itemId},
        ${position},
        ${changeData.name || null},
        ${changeData.description || null},
        ${changeData.categoryId || null},
        ${changeData.accountId || null},
        ${changeData.sortOrder || null},
        ${changeData.amount || null},
        ${changeData.status || null},
        ${changeData.payOnDate || null},
        ${changeData.paidDate || null},
        false
      )
      RETURNING *
    `;

    return created;
  }
}

/**
 * Get history items for a budget with search and pagination
 */
export async function getHistoryItems(
  budgetId: string,
  options?: {
    status?: 'R' | 'D' | ('R' | 'D')[];
    searchText?: string;
    startDate?: Date;
    endDate?: Date;
    limit?: number;
    offset?: number;
  }
) {
  let query = sql`
    SELECT DISTINCT
      h.id,
      h.status as sts,
      h.date as dt,
      h.budget_id as "bgtId",
      h.item_id as "itmId",
      h.position as pos,
      h.due_date as due,
      h.name as nm,
      h.description as des,
      h.amount as amt,
      h.budgeted_amount as "bgtAmt",
      h.paid_date as pd,
      h.account_id as "actId",
      h.account_name as "actNm",
      h.category_id as "catId",
      h.category_type as "catTyp",
      h.category_name as "catNm",
      h.foreground_color as clr,
      h.background_color as bg,
      h.icon_name as icn,
      h.item_hash as "itmHash",
      h.account_hash as "actHash",
      h.category_hash as "catHash",
      h.transaction_hash as "txHsh",
      h.change_id,
      c.id as "chg.id",
      c.budget_id as "chg.budgetId",
      c.item_id as "chg.itemId",
      c.position as "chg.pos",
      c.name as "chg.nm",
      c.description as "chg.des",
      c.amount as "chg.amt",
      c.pay_on_date as "chg.payOn",
      c.paid_date as "chg.pdOn",
      c.sort_order as "chg.sort"
    FROM history h
    LEFT JOIN item_event_changes c ON h.change_id = c.id
  `;

  // Add search join if needed
  if (options?.searchText) {
    const searchTerms = options.searchText.toLowerCase().split(' ').filter(t => t.length > 0);
    query = sql`
      ${query}
      JOIN history_search_terms hst ON h.id = hst.history_id
      WHERE h.budget_id = ${budgetId}
      AND hst.search_term = ANY(${searchTerms})
    `;
  } else {
    query = sql`${query} WHERE h.budget_id = ${budgetId}`;
  }

  // Add status filter
  if (options?.status) {
    const statuses = Array.isArray(options.status) ? options.status : [options.status];
    query = sql`${query} AND h.status = ANY(${statuses})`;
  } else {
    // Default to resolved
    query = sql`${query} AND h.status = 'R'`;
  }

  // Add date filters
  if (options?.startDate) {
    query = sql`${query} AND h.date >= ${options.startDate}`;
  }
  if (options?.endDate) {
    query = sql`${query} AND h.date <= ${options.endDate}`;
  }

  // Add order, limit, offset
  query = sql`
    ${query}
    ORDER BY h.date DESC
    LIMIT ${options?.limit || 50}
    OFFSET ${options?.offset || 0}
  `;

  const result = await query;

  // Get search terms for each history item
  const historyIds = result.map(h => h.id);
  const searchTerms = historyIds.length > 0 ? await sql`
    SELECT history_id, array_agg(search_term) as terms
    FROM history_search_terms
    WHERE history_id = ANY(${historyIds})
    GROUP BY history_id
  ` : [];

  const searchTermsMap = new Map(searchTerms.map(st => [st.history_id, st.terms]));

  // Process results to structure change data properly
  return result.map(h => {
    // Extract and structure change data if present
    let chg = null;
    if (h['chg.id']) {
      chg = {
        id: h['chg.id'],
        budgetId: h['chg.budgetId'],
        itemId: h['chg.itemId'],
        pos: h['chg.pos'],
        nm: h['chg.nm'],
        des: h['chg.des'],
        amt: h['chg.amt'],
        payOn: h['chg.payOn'],
        pdOn: h['chg.pdOn'],
        sort: h['chg.sort']
      };
    }

    // Remove change fields from main object
    const cleanedHistory = { ...h };
    Object.keys(cleanedHistory)
      .filter(key => key.startsWith('chg.'))
      .forEach(key => delete cleanedHistory[key]);
    delete cleanedHistory.change_id;

    return {
      ...cleanedHistory,
      chg,
      fullTextIndex: searchTermsMap.get(h.id) || []
    };
  });
}

/**
 * Resolve or delete an item event (adds to history)
 * This follows the new workflow where changes stay in item_event_changes
 * and are marked with is_in_history flag
 */
export async function resolveOrDeleteItemEvent(
  budgetId: string,
  itemEvent: {
    id: string;
    pos: number;
    dueOn?: Date;
    amt?: number;
    schedule?: {
      amt?: number;
    };
    item: {
      id: string;
      nm?: string;
      des?: string;
      act?: string;
      cat?: string;
    };
    change?: {
      id?: string;
      nm?: string;
      des?: string;
      amt?: number;
      act?: string;
      cat?: string;
      pdOn?: Date;
    };
  },
  status: 'R' | 'D'
) {
  const { item, change } = itemEvent;

  return await sql.begin(async sql => {
    // Get current account and category info with additional fields for history
    const [account] = await sql`
      SELECT id, name FROM accounts WHERE id = ${change?.act || item.act || null}
    `;

    const [category] = await sql`
      SELECT id, name, type, foreground_color, background_color, icon_name
      FROM categories WHERE id = ${change?.cat || item.cat || null}
    `;

    // If there's a change record, mark it as in history
    let changeId = null;
    if (change?.id) {
      await sql`
        UPDATE item_event_changes
        SET is_in_history = true
        WHERE id = ${change.id}
      `;
      changeId = change.id;
    }

    // Insert history record with reference to change
    const [history] = await sql`
      INSERT INTO history (
        budget_id,
        item_id,
        position,
        status,
        date,
        due_date,
        name,
        description,
        amount,
        budgeted_amount,
        paid_date,
        account_id,
        account_name,
        category_id,
        category_type,
        category_name,
        foreground_color,
        background_color,
        icon_name,
        change_id
      ) VALUES (
        ${budgetId},
        ${item.id},
        ${itemEvent.pos},
        ${status},
        ${new Date()},
        ${itemEvent.dueOn || null},
        ${change?.nm || item.nm || null},
        ${change?.des || item.des || null},
        ${change?.amt || itemEvent.amt || null},
        ${itemEvent.schedule?.amt || itemEvent.amt || null},
        ${change?.pdOn || null},
        ${account?.id || null},
        ${account?.name || null},
        ${category?.id || null},
        ${category?.type || null},
        ${category?.name || null},
        ${category?.foreground_color || null},
        ${category?.background_color || null},
        ${category?.icon_name || null},
        ${changeId}
      )
      RETURNING id
    `;

    // Update item's resolved/deleted positions
    if (status === 'R') {
      await sql`
        INSERT INTO item_resolved_positions (item_id, position)
        VALUES (${item.id}, ${itemEvent.pos})
        ON CONFLICT (item_id, position) DO NOTHING
      `;
    } else if (status === 'D') {
      await sql`
        INSERT INTO item_deleted_positions (item_id, position)
        VALUES (${item.id}, ${itemEvent.pos})
        ON CONFLICT (item_id, position) DO NOTHING
      `;
    }

    // If resolved, update account balance
    if (status === 'R' && account) {
      const balanceChange = category?.type === 'I' ? (itemEvent.amt || 0) : -(itemEvent.amt || 0);
      await sql`
        UPDATE accounts
        SET balance = balance + ${balanceChange}
        WHERE id = ${account.id}
      `;
    }

    return history.id;
  });
}

/**
 * Legacy function for backwards compatibility
 */
export async function createHistoryEntry(
  budgetId: string,
  itemEvent: {
    id: string;
    pos: number;
    nm?: string;
    des?: string;
    amt?: number;
    payOn?: Date;
    pdOn?: Date;
    sts?: string;
    item: {
      id: string;
      act?: string;
      cat?: string;
    };
  },
  status: 'R' | 'D'
) {
  return resolveOrDeleteItemEvent(budgetId, itemEvent, status);
}

/**
 * Get history items for a specific item
 */
export async function getHistoryByItemId(itemId: string) {
  const result = await sql`
    SELECT
      h.id,
      h.status as sts,
      h.date as dt,
      h.position as pos,
      h.due_date as due,
      h.name as nm,
      h.description as des,
      h.amount as amt,
      h.budgeted_amount as "bgtAmt",
      h.paid_date as pd,
      h.account_name as "actNm",
      h.category_name as "catNm",
      h.category_type as "catTyp"
    FROM history h
    WHERE h.item_id = ${itemId}
    ORDER BY h.date DESC
  `;

  return result;
}

/**
 * Get resolved items for a date range (for charts)
 */
export async function getResolvedHistoryForDateRange(
  budgetId: string,
  startDate: Date,
  endDate: Date
) {
  const result = await sql`
    SELECT
      h.id,
      h.item_id as "itmId",
      h.position as pos,
      h.due_date as due,
      h.name as nm,
      h.amount as amt,
      h.budgeted_amount as "bgtAmt",
      h.category_id as "catId",
      h.category_type as "catTyp",
      h.category_name as "catNm"
    FROM history h
    WHERE h.budget_id = ${budgetId}
      AND h.status = 'R'
      AND h.due_date >= ${startDate}
      AND h.due_date < ${endDate}
    ORDER BY h.due_date ASC
  `;

  return result;
}

/**
 * Delete a history entry
 */
export async function deleteHistoryEntry(historyId: string) {
  await sql`
    DELETE FROM history WHERE id = ${historyId}
  `;
}

/**
 * Undo a history item (restore from resolved/deleted)
 * This reverses all changes made when the item was resolved/deleted
 */
export async function undoHistoryItem(historyId: string) {
  return await sql.begin(async sql => {
    // Get the history record with all details
    const [history] = await sql`
      SELECT * FROM history WHERE id = ${historyId}
    `;

    if (!history) {
      throw new Error('History item not found');
    }

    // If there's an associated change, mark it as not in history
    if (history.change_id) {
      await sql`
        UPDATE item_event_changes
        SET is_in_history = false
        WHERE id = ${history.change_id}
      `;
    }

    // Remove from resolved/deleted positions
    if (history.status === 'R') {
      await sql`
        DELETE FROM item_resolved_positions
        WHERE item_id = ${history.item_id} AND position = ${history.position}
      `;

      // Reverse the account balance change
      if (history.account_id) {
        const balanceChange = history.category_type === 'I'
          ? -history.amount  // Subtract income that was previously added
          : history.amount;  // Add back expense that was previously subtracted

        await sql`
          UPDATE accounts
          SET balance = balance + ${balanceChange}
          WHERE id = ${history.account_id}
        `;
      }
    } else if (history.status === 'D') {
      await sql`
        DELETE FROM item_deleted_positions
        WHERE item_id = ${history.item_id} AND position = ${history.position}
      `;
    }

    // Remove transaction hash if it was from transaction matching
    if (history.transaction_hash) {
      await sql`
        DELETE FROM item_transaction_hashes
        WHERE item_id = ${history.item_id} AND hash = ${history.transaction_hash}
      `;
    }

    // Delete the history record and its search terms
    await sql`
      DELETE FROM history_search_terms WHERE history_id = ${historyId}
    `;

    await sql`
      DELETE FROM history WHERE id = ${historyId}
    `;

    return {
      success: true,
      itemId: history.item_id,
      position: history.position,
      changeRestored: !!history.change_id
    };
  });
}

/**
 * Create or update user with all preferences
 */
export async function upsertUserComplete(firebaseUid: string, userData: {
  email: string;
  displayName?: string;
  photoUrl?: string;
  provider?: string;
  locale?: string;
  lastLogin?: Date;
  emailPreferences?: {
    optOut?: boolean;
    svcUpdates?: boolean;
    features?: boolean;
  };
  aiPreferences?: {
    aiEnabled?: boolean;
    provider?: string;
    reasoningLevel?: string;
  };
  subscription?: {
    status?: string;
    tier?: string;
    source?: string;
    expiresAt?: Date;
    stripeCustomerId?: string;
    stripeSubscriptionId?: string;
  };
}) {
  // Use a transaction to ensure consistency
  return await sql.begin(async sql => {
    // Upsert user
    const [user] = await sql`
      INSERT INTO users (
        firebase_uid,
        email,
        display_name,
        provider,
        locale,
        last_login
      ) VALUES (
        ${firebaseUid},
        ${userData.email},
        ${userData.displayName || null},
        ${userData.provider || null},
        ${userData.locale || 'en-US'},
        ${userData.lastLogin || null}
      )
      ON CONFLICT (firebase_uid) DO UPDATE SET
        email = EXCLUDED.email,
        display_name = EXCLUDED.display_name,
        provider = EXCLUDED.provider,
        locale = EXCLUDED.locale,
        last_login = EXCLUDED.last_login,
        updated_at = NOW()
      RETURNING id
    `;

    // Upsert email preferences if provided
    if (userData.emailPreferences) {
      await sql`
        INSERT INTO email_preferences (
          user_id,
          opt_out_all,
          opt_out_service_updates,
          opt_out_features
        ) VALUES (
          ${user.id},
          ${userData.emailPreferences.optOut || false},
          ${userData.emailPreferences.svcUpdates || false},
          ${userData.emailPreferences.features || false}
        )
        ON CONFLICT (user_id) DO UPDATE SET
          opt_out_all = EXCLUDED.opt_out_all,
          opt_out_service_updates = EXCLUDED.opt_out_service_updates,
          opt_out_features = EXCLUDED.opt_out_features,
          updated_at = NOW()
      `;
    }

    // Upsert AI preferences if provided
    if (userData.aiPreferences) {
      await sql`
        INSERT INTO ai_preferences (
          user_id,
          ai_enabled,
          provider,
          reasoning_level
        ) VALUES (
          ${user.id},
          ${userData.aiPreferences.aiEnabled || false},
          ${userData.aiPreferences.provider || null},
          ${userData.aiPreferences.reasoningLevel || null}
        )
        ON CONFLICT (user_id) DO UPDATE SET
          ai_enabled = EXCLUDED.ai_enabled,
          provider = EXCLUDED.provider,
          reasoning_level = EXCLUDED.reasoning_level,
          updated_at = NOW()
      `;
    }

    // Upsert subscription if provided
    if (userData.subscription) {
      await sql`
        INSERT INTO subscriptions (
          user_id,
          status,
          tier,
          source,
          expires_at,
          stripe_customer_id,
          stripe_subscription_id
        ) VALUES (
          ${user.id},
          ${userData.subscription.status === 'premium' ? 'active' : 'free'},
          ${userData.subscription.status === 'premium' ? 'premium' : 'free'},
          ${userData.subscription.source || null},
          ${userData.subscription.expiresAt || null},
          ${userData.subscription.stripeCustomerId || null},
          ${userData.subscription.stripeSubscriptionId || null}
        )
        ON CONFLICT (user_id) DO UPDATE SET
          status = EXCLUDED.status,
          tier = EXCLUDED.tier,
          source = EXCLUDED.source,
          expires_at = EXCLUDED.expires_at,
          stripe_customer_id = EXCLUDED.stripe_customer_id,
          stripe_subscription_id = EXCLUDED.stripe_subscription_id,
          updated_at = NOW()
      `;
    }

    return user.id;
  });
}