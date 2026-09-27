import { BaseRepository, RepositoryOptions } from './base.repository';
import {
  HistoryItem,
  FlowEventStatus,
  NumberUtils,
  DateUtils,
  EntityHasher,
  ACCESS_TYPE,
} from '@my-eb-app/shared';
import { createCompositeEvent } from '../types/events';
import { createFlowRepository } from './flow.repository';
import { createAccountRepository } from './account.repository';
import { createReceiptRepository } from './receipt.repository';

// Backend-specific types
interface HistoryOptions {
  status?: FlowEventStatus | FlowEventStatus[];
  searchText?: string;
  startDate?: Date;
  endDate?: Date;
  limit?: number;
  offset?: number;
  lastDoc?: string; // For pagination
}

interface HistoryTransaction {
  id: string;
  amount: number;
  date: Date;
  description?: string;
}

interface HistoryChange {
  id: string;
  budgetId: string | null;
  itemId: string | null;
  pos: number | null;
  nm?: string;
  des?: string;
  amt?: number;
  payOn?: Date | null;
  pdOn?: Date | null;
  sort?: number;
  txs?: HistoryTransaction[];
}

// Database result types
interface SearchHistoryRow {
  id: string;
  status: string;
  created_at: Date | string; // Changed from 'date' - this is TIMESTAMPTZ
  due_date: Date | string;
  pay_on_date: Date | string | null; // Effective date (user-adjusted or same as due_date)
  name: string;
  description: string | null;
  amount: number;
  budgeted_amount: number | null;
  paid_date: Date | string | null;
  budget_id: string;
  flow_id: string;
  schedule_id: string | null;
  position: number;
  account_id: string | null;
  account_name: string | null;
  category_id: string;
  category_type: string;
  category_name: string;
  icon_name: string | null;
  // Palette color fields
  palette_index: number | null;
  is_income: boolean | null;
  is_subcategory: boolean | null;
  // Hash fields
  schedule_hash: string | null;
  account_hash: string | null;
  category_hash: string | null;
  transaction_hash: string | null;
  change_id: string | null;
  chg_id: string | null;
  chg_budget_id: string | null;
  chg_flow_id: string | null;
  chg_position: number | null;
  chg_name: string | null;
  chg_description: string | null;
  chg_amount: number | null;
  chg_pay_on_date: Date | string | null;
  chg_paid_date: Date | string | null;
  chg_sort_order: number | null;
}

interface HistoryRow {
  id: string;
  sts: string;
  dt: Date | string;
  bgtId: string;
  flowId: string;
  schId: string | null;
  pos: number;
  due: Date | string;
  payOn: Date | string | null; // Effective date (user-adjusted or same as due)
  nm: string;
  des: string | null;
  amt: number;
  bgtAmt: number | null;
  pd: Date | string | null;
  actId: string | null;
  actNm: string | null;
  catId: string;
  catTyp: string;
  catNm: string;
  clr: string | null;
  icn: string | null;
  // Palette color fields
  palIdx: number | null;
  isInc: boolean | null;
  isSub: boolean | null;
  // Hash fields
  schHash: string | null;
  actHash: string | null;
  catHash: string | null;
  txHsh: string | null;
  chg_id: string | null;
  chg_budgetId: string | null;
  chg_flowId: string | null;
  chg_pos: number | null;
  chg_nm: string | null;
  chg_des: string | null;
  chg_amt: number | null;
  chg_payOn: Date | string | null;
  chg_pdOn: Date | string | null;
  chg_sort: number | null;
}

interface HistoryTransactionRow {
  history_id: string;
  flow_id: string;
  position: number;
  amount: number;
  date: Date | string;
  description: string | null;
  source: string;
}

/** An archived transaction row restored by the undo paths (in_history flag
 * cleared); `hash`-carrying rows also re-assert their registry guards via
 * reassertRestoredHashGuards. */
interface RestoredTxRow {
  flow_id: string;
  position: number;
  amount: number;
  date: Date | string;
  description: string | null;
  source: string | null;
  hash: string | null;
}

/**
 * HistoryRepository - Backend repository for history operations
 * Returns data in exact frontend format for compatibility
 *
 * SECURITY MODEL:
 * Authorization is enforced at the route level via requireBudgetAccess middleware.
 * All queries operate on budget-scoped data (WHERE budget_id = ${budgetId}).
 *
 * row-security-ignore: All queries filter by budget_id parameter from authorized route context
 */
export class HistoryRepository extends BaseRepository<HistoryItem> {
  constructor(options?: RepositoryOptions) {
    super(options);
  }
  /**
   * Load history items with search and pagination
   * @param pgUserId - PostgreSQL user UUID for RLS verification (NOT Firebase UID)
   */
  async loadHistory(
    pgUserId: string,
    budgetId: string,
    options?: HistoryOptions,
  ): Promise<HistoryItem[]> {
    // Defense-in-depth: Verify user has any permission on budget (read operation)
    // Check both budget_access (owned/shared) and public_budget_users (public budgets)
    // toctou-ignore: Read-only operation; permission revocation during request is not a threat model
    const [hasAccess] = await this.sqlClient`
      SELECT 1 WHERE EXISTS (
        -- User has access via budget_access (owned or shared)
        SELECT 1 FROM budget_access ba
        WHERE ba.budget_id = ${budgetId}::uuid
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
      ) OR EXISTS (
        -- User has access via public budget subscription
        SELECT 1 FROM budgets b
        INNER JOIN public_budget_users pbu ON b.id = pbu.budget_id
        WHERE b.id = ${budgetId}::uuid
          AND pbu.user_id = ${pgUserId}::uuid
          AND b.access_type = ${ACCESS_TYPE.PUBLIC}
      )
    `;
    if (!hasAccess) {
      throw new Error('Access denied: no permission to read history');
    }

    // Get user's timezone for date normalization
    // toctou-ignore: Read-only lookup of user preferences; no state-dependent action follows
    const [settings] = await this.sqlClient`
      SELECT timezone FROM user_settings WHERE user_id = ${pgUserId}
    `;
    const timezone = settings?.timezone || 'UTC';

    // Use FTS function for search queries - now returns all data in single query
    if (options?.searchText) {
      // Determine status filter: single status character or null for all
      let statusParam = null;
      if (options?.status) {
        const statuses = Array.isArray(options.status)
          ? options.status
          : [options.status];
        // If single status, pass it; if multiple, pass null to show all
        statusParam = statuses.length === 1 ? statuses[0] : null;
      } else {
        // Default to resolved only
        statusParam = FlowEventStatus.Resolved;
      }

      const result = await this.sqlClient`
        SELECT * FROM fn_search_history(
          ${pgUserId},
          ${budgetId},
          ${options.searchText},
          ${timezone},
          ${statusParam},
          ${options?.limit || 50},
          ${options?.offset || 0}
        )
      `;

      if (result.length === 0) {
        return [];
      }

      // Fetch transactions for all history items with RLS
      const historyIds = result.map((r) => r.id);
      let transactions: HistoryTransactionRow[] = [];
      if (historyIds.length > 0) {
        // Defense-in-depth: RLS via budget_access OR public_budget_users
        transactions = await this.sqlClient`
          SELECT
            t.history_id,
            t.flow_id,
            t.position,
            t.amount,
            t.date,
            t.description,
            t.source
          FROM transactions t
          INNER JOIN history h ON t.history_id = h.id
          WHERE t.budget_id = ${budgetId}
            AND t.history_id = ANY(${historyIds})
            AND t.in_history = true
            AND h.budget_id = ${budgetId}
            AND (
              -- User has access via budget_access (owned or shared)
              EXISTS (
                SELECT 1 FROM budget_access ba
                WHERE ba.budget_id = h.budget_id
                  AND ba.shared_with_user_id = ${pgUserId}::uuid
                  AND ba.accepted_at IS NOT NULL
              )
              OR
              -- User has access via public budget subscription
              EXISTS (
                SELECT 1 FROM budgets b
                INNER JOIN public_budget_users pbu ON b.id = pbu.budget_id
                WHERE b.id = h.budget_id
                  AND pbu.user_id = ${pgUserId}::uuid
                  AND b.access_type = ${ACCESS_TYPE.PUBLIC}
              )
            )
          ORDER BY t.date ASC, t.position ASC
        `;
      }

      // Transform the results - fn_search_history now includes all fields
      return this.transformSearchResults(
        result as unknown as SearchHistoryRow[],
        timezone,
        transactions,
      );
    }

    // Standard query without search
    // Defense-in-depth: RLS via budget_access OR public_budget_users check
    // Access already verified above, but we still filter to the user's accessible data
    let query = this.sqlClient`
      SELECT
        h.id,
        h.status as sts,
        h.created_at as dt,
        h.budget_id as "bgtId",
        h.flow_id as "flowId",
        h.schedule_id as "schId",
        h.position as pos,
        h.due_date as due,
        h.pay_on_date as "payOn",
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
        h.icon_name as icn,
        h.palette_index as "palIdx",
        (h.category_type = 'I') as "isInc",
        (h.category_parent_id IS NOT NULL) as "isSub",
        h.schedule_hash as "schHash",
        h.account_hash as "actHash",
        h.category_hash as "catHash",
        h.transaction_hash as "txHsh",
        h.change_id,
        c.id as "chg_id",
        c.budget_id as "chg_budgetId",
        c.flow_id as "chg_flowId",
        c.position as "chg_pos",
        c.name as "chg_nm",
        c.description as "chg_des",
        c.amount as "chg_amt",
        c.pay_on_date as "chg_payOn",
        c.paid_date as "chg_pdOn",
        c.sort_order as "chg_sort"
      FROM history h
      LEFT JOIN flow_event_changes c ON h.change_id = c.id AND c.budget_id = ${budgetId}
      WHERE h.budget_id = ${budgetId}
        AND (
          -- User has access via budget_access (owned or shared)
          EXISTS (
            SELECT 1 FROM budget_access ba
            WHERE ba.budget_id = h.budget_id
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
          )
          OR
          -- User has access via public budget subscription
          EXISTS (
            SELECT 1 FROM budgets b
            INNER JOIN public_budget_users pbu ON b.id = pbu.budget_id
            WHERE b.id = h.budget_id
              AND pbu.user_id = ${pgUserId}::uuid
              AND b.access_type = ${ACCESS_TYPE.PUBLIC}
          )
        )
    `;

    // Add status filter
    if (options?.status) {
      const statuses = Array.isArray(options.status)
        ? options.status
        : [options.status];
      query = this.sqlClient`${query} AND h.status = ANY(${statuses})`;
    } else {
      // Default to resolved
      query = this
        .sqlClient`${query} AND h.status = ${FlowEventStatus.Resolved}`;
    }

    // Add date filters
    if (options?.startDate) {
      query = this.sqlClient`${query} AND h.created_at >= ${options.startDate}`;
    }
    if (options?.endDate) {
      query = this.sqlClient`${query} AND h.created_at <= ${options.endDate}`;
    }

    // Add pagination if lastDoc provided
    if (options?.lastDoc) {
      query = this.sqlClient`${query} AND h.id > ${options.lastDoc}`;
    }

    // Add order, limit, offset
    query = this.sqlClient`
      ${query}
      ORDER BY h.created_at DESC, h.id
      LIMIT ${options?.limit || 50}
      ${options?.offset ? this.sqlClient`OFFSET ${options.offset}` : this.sqlClient``}
    `;

    const result = await query;

    // Fetch transactions for all history items with RLS
    const historyIds = result.map((r) => r.id);
    let transactions: HistoryTransactionRow[] = [];
    if (historyIds.length > 0) {
      // Defense-in-depth: RLS via budget_access OR public_budget_users
      transactions = await this.sqlClient`
        SELECT
          t.history_id,
          t.flow_id,
          t.position,
          t.amount,
          t.date,
          t.description,
          t.source
        FROM transactions t
        INNER JOIN history h ON t.history_id = h.id
        WHERE t.budget_id = ${budgetId}
          AND t.history_id = ANY(${historyIds})
          AND t.in_history = true
          AND h.budget_id = ${budgetId}
          AND (
            -- User has access via budget_access (owned or shared)
            EXISTS (
              SELECT 1 FROM budget_access ba
              WHERE ba.budget_id = h.budget_id
                AND ba.shared_with_user_id = ${pgUserId}::uuid
                AND ba.accepted_at IS NOT NULL
            )
            OR
            -- User has access via public budget subscription
            EXISTS (
              SELECT 1 FROM budgets b
              INNER JOIN public_budget_users pbu ON b.id = pbu.budget_id
              WHERE b.id = h.budget_id
                AND pbu.user_id = ${pgUserId}::uuid
                AND b.access_type = ${ACCESS_TYPE.PUBLIC}
            )
          )
        ORDER BY t.date ASC, t.position ASC
      `;
    }

    return this.transformHistoryResults(
      result as unknown as HistoryRow[],
      timezone,
      transactions,
    );
  }

  /**
   * Transform search results from fn_search_history to frontend format
   */
  private transformSearchResults(
    result: SearchHistoryRow[],
    timezone: string,
    transactions: HistoryTransactionRow[] = [],
  ): HistoryItem[] {
    // Group transactions by history_id
    const transactionsByHistoryId = new Map<
      string,
      Array<{
        id: string;
        amount: number;
        date: Date;
        description?: string;
      }>
    >();
    transactions.forEach((tx) => {
      const historyId = tx.history_id;
      if (!transactionsByHistoryId.has(historyId)) {
        transactionsByHistoryId.set(historyId, []);
      }
      const txList = transactionsByHistoryId.get(historyId)!;
      // Include index within this history's transactions to ensure unique keys
      txList.push({
        id: `${tx.history_id}-${tx.flow_id}-${tx.position}-${txList.length}`,
        amount: Number(tx.amount),
        date: this.normalizeDateToNoonUTC(tx.date)!,
        ...(tx.description && { description: tx.description }),
      });
    });
    const items = result.map((h) => {
      // Extract and structure change data if present
      let chg: HistoryChange | undefined = undefined;
      const historyTransactions = transactionsByHistoryId.get(h.id);

      if (h.chg_id) {
        chg = {
          id: h.chg_id,
          budgetId: h.chg_budget_id,
          itemId: h.chg_flow_id,
          pos: h.chg_position,
          ...(h.chg_name && { nm: h.chg_name }),
          ...(h.chg_description && { des: h.chg_description }),
          ...(h.chg_amount && { amt: Number(h.chg_amount) }),
          ...(h.chg_pay_on_date && {
            payOn: this.normalizeDateToNoonUTC(h.chg_pay_on_date),
          }), // DATE field
          ...(h.chg_paid_date && {
            pdOn: this.normalizeDateToNoonUTC(h.chg_paid_date),
          }), // DATE field
          ...(h.chg_sort_order != null && { sort: Number(h.chg_sort_order) }),
        };

        // Add transactions if they exist for this history item
        if (historyTransactions && historyTransactions.length > 0) {
          chg.txs = historyTransactions;
        }
      } else if (historyTransactions && historyTransactions.length > 0) {
        // No change record, but we have transactions (from AI transaction matching)
        // Create a minimal chg object just to hold the transactions
        chg = {
          id: h.id, // Use history ID as a placeholder
          budgetId: h.budget_id,
          itemId: h.flow_id,
          pos: h.position,
          txs: historyTransactions,
        };
      }

      const item: HistoryItem = {
        id: h.id,
        sts: h.status as FlowEventStatus,
        dt: DateUtils.toDateAtNoon(h.created_at, timezone), // TIMESTAMPTZ - use timezone
        ...(h.budget_id && { bgtId: h.budget_id }),
        ...(h.flow_id && { flowId: h.flow_id }),
        ...(h.schedule_id && { schId: h.schedule_id }),
        pos: h.position,
        due: this.normalizeDateToNoonUTC(h.due_date)!, // DATE field - no timezone needed
        // payOn: Effective date (user-adjusted or same as due). Use for chart date filtering.
        ...(h.pay_on_date
          ? { payOn: this.normalizeDateToNoonUTC(h.pay_on_date)! }
          : {}),
        nm: h.name,
        ...(h.description && { des: h.description }),
        amt: Number(h.amount),
        ...(h.paid_date
          ? { pd: this.normalizeDateToNoonUTC(h.paid_date)! }
          : {}), // DATE field
        ...(h.budgeted_amount != null && { bgtAmt: Number(h.budgeted_amount) }),
        ...(h.account_id && { actId: h.account_id }),
        ...(h.account_name && { actNm: h.account_name }),
        catId: h.category_id,
        catTyp: h.category_type,
        catNm: h.category_name,
        ...(h.icon_name && { icn: h.icon_name }),
        // Palette color fields for themed icons
        ...(h.palette_index != null && { palIdx: h.palette_index }),
        ...(h.is_subcategory != null && {
          catPar: h.is_subcategory ? 'subcategory' : undefined,
        }),
        ...(h.schedule_hash && { schHash: h.schedule_hash }),
        ...(h.account_hash && { actHash: h.account_hash }),
        ...(h.category_hash && { catHash: h.category_hash }),
        ...(h.transaction_hash && { txHsh: h.transaction_hash }),
        ...(chg && { chg }),
        upd: (typeof h.created_at === 'string'
          ? new Date(h.created_at)
          : h.created_at
        ).toISOString(),
      };

      return item;
    });

    this.emit('history:loaded', {
      budgetId: result[0]?.budget_id || '',
      items,
    });
    return items;
  }

  /**
   * Transform raw history results to frontend format
   */
  private transformHistoryResults(
    result: HistoryRow[],
    timezone: string,
    transactions: HistoryTransactionRow[] = [],
  ): HistoryItem[] {
    // Group transactions by history_id
    const transactionsByHistoryId = new Map<
      string,
      Array<{
        id: string;
        amount: number;
        date: Date;
        description?: string;
      }>
    >();
    transactions.forEach((tx) => {
      const historyId = tx.history_id;
      if (!transactionsByHistoryId.has(historyId)) {
        transactionsByHistoryId.set(historyId, []);
      }
      const txList = transactionsByHistoryId.get(historyId)!;
      // Include index within this history's transactions to ensure unique keys
      txList.push({
        id: `${tx.history_id}-${tx.flow_id}-${tx.position}-${txList.length}`,
        amount: Number(tx.amount),
        date: this.normalizeDateToNoonUTC(tx.date)!,
        ...(tx.description && { description: tx.description }),
      });
    });
    const items = result.map((h) => {
      // Extract and structure change data if present
      let chg: HistoryChange | undefined = undefined;
      const historyTransactions = transactionsByHistoryId.get(h.id);

      if (h.chg_id) {
        chg = {
          id: h.chg_id,
          budgetId: h.chg_budgetId,
          itemId: h.chg_flowId,
          pos: h.chg_pos,
          ...(h.chg_nm && { nm: h.chg_nm }),
          ...(h.chg_des && { des: h.chg_des }),
          ...(h.chg_amt && { amt: Number(h.chg_amt) }),
          ...(h.chg_payOn && {
            payOn: this.normalizeDateToNoonUTC(h.chg_payOn),
          }), // DATE field
          ...(h.chg_pdOn && { pdOn: this.normalizeDateToNoonUTC(h.chg_pdOn) }), // DATE field
          ...(h.chg_sort != null && { sort: Number(h.chg_sort) }),
        };

        // Add transactions if they exist for this history item
        if (historyTransactions && historyTransactions.length > 0) {
          chg.txs = historyTransactions;
        }
      } else if (historyTransactions && historyTransactions.length > 0) {
        // No change record, but we have transactions (from AI transaction matching)
        // Create a minimal chg object just to hold the transactions
        chg = {
          id: h.id, // Use history ID as a placeholder
          budgetId: h.bgtId,
          itemId: h.flowId,
          pos: h.pos,
          txs: historyTransactions,
        };
      }

      const item: HistoryItem = {
        id: h.id,
        sts: h.sts as FlowEventStatus,
        dt: DateUtils.toDateAtNoon(h.dt, timezone), // TIMESTAMPTZ - use timezone
        ...(h.bgtId && { bgtId: h.bgtId }),
        ...(h.flowId && { flowId: h.flowId }),
        ...(h.schId && { schId: h.schId }),
        pos: h.pos,
        due: this.normalizeDateToNoonUTC(h.due)!, // DATE field - no timezone needed
        nm: h.nm,
        ...(h.des && { des: h.des }),
        amt: Number(h.amt),
        ...(h.pd ? { pd: this.normalizeDateToNoonUTC(h.pd)! } : {}), // DATE field
        ...(h.bgtAmt != null && { bgtAmt: Number(h.bgtAmt) }),
        ...(h.actId && { actId: h.actId }),
        ...(h.actNm && { actNm: h.actNm }),
        catId: h.catId,
        catTyp: h.catTyp,
        catNm: h.catNm,
        ...(h.clr && { clr: h.clr }),
        ...(h.icn && { icn: h.icn }),
        // Palette color fields for themed icons
        ...(h.palIdx != null && { palIdx: h.palIdx }),
        ...(h.isSub != null && { catPar: h.isSub ? 'subcategory' : undefined }),
        ...(h.schHash && { schHash: h.schHash }),
        ...(h.actHash && { actHash: h.actHash }),
        ...(h.catHash && { catHash: h.catHash }),
        ...(h.txHsh && { txHsh: h.txHsh }),
        ...(chg && { chg }),
        upd: (typeof h.dt === 'string' ? new Date(h.dt) : h.dt).toISOString(),
      };

      return item;
    });

    this.emit('history:loaded', { budgetId: result[0]?.bgtId || '', items });
    return items;
  }

  /**
   * Generates a hash for a single schedule to detect timing changes that would affect undo safety.
   * Only hashes timing properties, excluding amounts.
   * This allows undo even when amounts or other non-timing properties change.
   */
  private async generateScheduleHash(
    scheduleId: string,
    budgetId: string,
  ): Promise<string> {
    // Fetch schedule with its timing data (verify budget ownership via flows table)
    // row-security-ignore: JOINs through flows table which has budget_id filter
    const [schedule] = await this.sqlClient`
      SELECT
        s.is_repeating, s.is_weekly, s.interval_every,
        s.one_time_date, s.start_date, s.end_date, s.has_end
      FROM schedules s
      JOIN flows i ON s.flow_id = i.id
      WHERE s.id = ${scheduleId} AND i.budget_id = ${budgetId}
    `;

    if (!schedule) {
      // If schedule not found, return empty hash (should not happen in practice)
      return '';
    }

    // Get monthly dates (join with flows to verify budget ownership)
    // row-security-ignore: JOINs through flows table which has budget_id filter
    const monthlyDates = await this.sqlClient`
      SELECT smd.day_of_month FROM schedule_monthly_dates smd
      JOIN schedules s ON s.id = smd.schedule_id
      JOIN flows i ON s.flow_id = i.id
      WHERE smd.schedule_id = ${scheduleId} AND i.budget_id = ${budgetId}
      ORDER BY smd.day_of_month
    `;

    // Get weekdays (join with flows to verify budget ownership)
    // row-security-ignore: JOINs through flows table which has budget_id filter
    const weekdays = await this.sqlClient`
      SELECT sw.day_of_week FROM schedule_weekdays sw
      JOIN schedules s ON s.id = sw.schedule_id
      JOIN flows i ON s.flow_id = i.id
      WHERE sw.schedule_id = ${scheduleId} AND i.budget_id = ${budgetId}
      ORDER BY sw.day_of_week
    `;

    // Build timing properties object (matching frontend Schedule format)
    // IMPORTANT: Dates must be normalized to noon UTC to match frontend format
    // The frontend receives dates as ISO strings at noon UTC from the API
    const timingProps = {
      rep: schedule.is_repeating,
      weekly: schedule.is_weekly,
      evy: schedule.interval_every,
      on: this.normalizeDateToNoonUTC(schedule.one_time_date),
      beg: this.normalizeDateToNoonUTC(schedule.start_date),
      end: this.normalizeDateToNoonUTC(schedule.end_date),
      hasEnd: schedule.has_end,
      dts: (monthlyDates as unknown as Array<{ day_of_month: number }>).map(
        (m) => m.day_of_month,
      ),
      dys: (weekdays as unknown as Array<{ day_of_week: number }>).map(
        (w) => w.day_of_week,
      ),
    };

    return await EntityHasher.hash(timingProps);
  }

  /**
   * Create a history entry when resolving/deleting an item
   * @param pgUserId - PostgreSQL user UUID (NOT Firebase UID)
   */
  async createHistoryEntry(
    pgUserId: string,
    budgetId: string,
    itemEvent: {
      id?: string; // Optional - not actually used, kept for compatibility
      schId: string; // Schedule ID (required for schedule-level positions)
      pos: number; // Schedule-local position
      dueOn?: Date;
      payOn?: Date; // Effective date (user-adjusted via change, or same as dueOn)
      amt?: number;
      actualAmount?: number; // Sum of the event's transactions, when any were recorded
      schedule?: {
        amt?: number;
      };
      item: {
        id: string;
        nm?: string;
        des?: string;
        act?: string;
        cat?: string;
        xfr?: string;
      };
      change?: {
        id?: string;
        nm?: string;
        des?: string;
        amt?: number;
        act?: string;
        cat?: string;
        xfr?: string;
        pdOn?: Date;
      };
    },
    status: FlowEventStatus.Resolved | FlowEventStatus.Deleted,
    options?: { skipSSE?: boolean },
  ): Promise<string> {
    const { item, change, schId } = itemEvent;

    return await this.executeInTransaction(async () => {
      // Note: this.sqlClient is automatically bound to the transaction context
      // by executeInTransaction, so all queries here are transactional

      // Generate schedule hash for undo validation
      const scheduleHash = await this.generateScheduleHash(schId, budgetId);

      // Get budget currency for formatting (with access verification for defense-in-depth)
      // Defense-in-depth: Verify user has edit/owner permission on budget
      // toctou-ignore: Auth check throws early; subsequent SELECTs gather data, INSERT has atomic EXISTS check
      const [budget] = await this.sqlClient`
        SELECT b.currency FROM budgets b
        WHERE b.id = ${budgetId}
          AND EXISTS (
            SELECT 1 FROM budget_access ba
            WHERE ba.budget_id = b.id
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
              AND ba.permission IN ('edit', 'owner')
          )
      `;
      if (!budget) {
        throw new Error(
          'Access denied: insufficient permission to create history entry',
        );
      }
      const currency = budget.currency || 'USD';

      // Idempotent delete: if this event is already deleted (its position is in
      // schedule_deleted_positions), a second delete - e.g. a double-tap, or
      // deleting an event that "reappeared" before the first delete confirmed -
      // must NOT insert a duplicate 'D' history row. Return the existing entry.
      // A delete -> undo -> delete sequence still creates a fresh row, because
      // undo removes the deleted position from schedule_deleted_positions.
      if (status === FlowEventStatus.Deleted) {
        // row-security-ignore: caller's edit/owner access verified above; scoped to this budget_id
        const [existingDeleted] = await this.sqlClient<Array<{ id: string }>>`
          SELECT h.id
          FROM history h
          WHERE h.budget_id = ${budgetId}
            AND h.schedule_id = ${schId}
            AND h.position = ${itemEvent.pos}
            AND h.status = ${FlowEventStatus.Deleted}
            AND EXISTS (
              SELECT 1 FROM schedule_deleted_positions sdp
              WHERE sdp.schedule_id = ${schId}
                AND sdp.position = ${itemEvent.pos}
            )
          ORDER BY h.created_at DESC
          LIMIT 1
        `;
        if (existingDeleted) {
          return existingDeleted.id;
        }
      }

      // Get current account and category info with RLS join
      const [account] = await this.sqlClient`
        SELECT a.id, a.name FROM accounts a
        INNER JOIN budget_access ba ON ba.budget_id = a.budget_id
        WHERE a.id = ${change?.act || item.act || null}
          AND a.budget_id = ${budgetId}
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
      `;

      const [category] = await this.sqlClient`
        SELECT c.id, c.name, c.type, c.icon_name, c.parent_id, c.sort_order
        FROM categories c
        INNER JOIN budget_access ba ON ba.budget_id = c.budget_id
        WHERE c.id = ${change?.cat || item.cat || null}
          AND c.budget_id = ${budgetId}
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
      `;

      // Calculate palette index for themed icon colors: the category's
      // top-level ancestor's position among top-level E/T categories.
      // One recursive CTE replaces the previous one-query-per-parent-level
      // walk plus a full top-level list fetch, all inside this resolve
      // transaction (B-M5). RLS lives on the anchor (same budget_access
      // predicate as before); the recursion never leaves the budget.
      let paletteIndex: number | null = null;

      if (category && category.type !== 'I') {
        const [palette] = await this.sqlClient<
          Array<{ palette_index: number }>
        >`
          WITH RECURSIVE ancestry AS (
            SELECT c.id, c.parent_id
            FROM categories c
            INNER JOIN budget_access ba ON ba.budget_id = c.budget_id
            WHERE c.id = ${category.id}
              AND c.budget_id = ${budgetId}
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
            UNION ALL
            SELECT p.id, p.parent_id
            FROM categories p
            INNER JOIN ancestry a ON p.id = a.parent_id
            WHERE p.budget_id = ${budgetId}
          ),
          top_level AS (
            SELECT id FROM ancestry WHERE parent_id IS NULL LIMIT 1
          ),
          ranked AS (
            SELECT c.id,
              ROW_NUMBER() OVER (ORDER BY c.sort_order ASC) - 1 AS palette_index
            FROM categories c
            WHERE c.budget_id = ${budgetId}
              AND c.parent_id IS NULL
              AND c.type IN ('E', 'T')
          )
          SELECT r.palette_index
          FROM ranked r
          INNER JOIN top_level t ON t.id = r.id
        `;
        // Fallback 0 matches the old findIndex === -1 behavior (broken
        // parent chain or ancestor missing from the E/T ranking).
        paletteIndex = palette ? Number(palette.palette_index) : 0;
      }

      // For Transfer-type categories, also get the destination account with RLS join
      let transferToAccount = null;
      if (category?.type === 'T') {
        // Get transfer destination account from change or item
        const transferToAccountId = change?.xfr || item.xfr;
        if (transferToAccountId) {
          const [toAccount] = await this.sqlClient`
            SELECT a.id, a.name FROM accounts a
            INNER JOIN budget_access ba ON ba.budget_id = a.budget_id
            WHERE a.id = ${transferToAccountId}
              AND a.budget_id = ${budgetId}
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
          `;
          transferToAccount = toAccount;
          if (!toAccount) {
            console.error(
              '[HISTORY] Transfer destination account not found in database:',
              {
                transferToAccountId,
                budgetId,
              },
            );
          }
        } else {
          console.error(
            '[HISTORY] Transfer category but no xfr field on item or change:',
            {
              flowId: item.id,
              categoryId: category.id,
              hasChange: !!change,
            },
          );
        }
      }

      // If there's a change record, mark it as in_history with RLS check
      // Use RETURNING to verify the change exists - if not found, changeId stays null
      // This handles the case where the change was deleted (e.g., frequency changed)
      let changeId = null;
      if (change?.id) {
        // toctou-ignore: UPDATE with atomic EXISTS check embedded
        const [updatedChange] = await this.sqlClient`
          UPDATE flow_event_changes c
          SET in_history = true
          WHERE c.id = ${change.id}
            AND c.budget_id = ${budgetId}
            AND EXISTS (
              SELECT 1 FROM budget_access ba
              WHERE ba.budget_id = c.budget_id
                AND ba.shared_with_user_id = ${pgUserId}::uuid
                AND ba.accepted_at IS NOT NULL
                AND ba.permission IN ('edit', 'owner')
            )
          RETURNING c.id
        `;
        // Only set changeId if the change record was actually found and updated
        changeId = updatedChange?.id || null;
      }

      // Insert history record
      // Required fields: name and amount must not be NULL
      const name = change?.nm || item.nm || 'Unknown Flow';
      // Use actualAmount (the sum of the event's transactions) if provided
      // Otherwise fall back to change amount or scheduled amount
      const amount =
        itemEvent.actualAmount ?? change?.amt ?? itemEvent.amt ?? 0;

      // Build searchable text with formatted values
      // Include multiple representations of amount for better searchability:
      // - Formatted: "$125.00" → tokenizes to '125.00'
      // - Whole number: "125" → tokenizes to '125'
      // - Decimal part: "00" → tokenizes to '00' (handles "$125.00" search)
      // - Minor units: "12500" → tokenizes to '12500'
      // The decimal part is crucial: when users search "$125.00", the decimal point
      // is removed, creating search terms "125" AND "00". Without a separate "00" token,
      // the search fails even though we have the '125.00' token.
      const majorUnits = NumberUtils.currencyToMajorUnits(amount, currency);
      const decimals = NumberUtils.getDecimalPlaces(currency);
      const decimalPart =
        decimals > 0
          ? majorUnits.toFixed(decimals).split('.')[1] || '0'.repeat(decimals)
          : null;

      const amountSearchTerms = [
        NumberUtils.formatCurrency(amount, currency), // "$125.00"
        Math.floor(majorUnits).toString(), // "125"
        decimalPart, // "00" or "50" etc
        amount.toString(), // "12500"
      ].filter(Boolean);

      // Build search text with user-entered data only (no action date)
      // Note: Action date (created_at) is excluded because it's timezone-dependent and
      // would become incorrect if user changes timezone. The created_at TIMESTAMPTZ
      // field handles date filtering directly without needing to be in search_text.
      const searchText = [
        name,
        change?.des || item.des || '',
        category?.name || '',
        account?.name || '',
        ...amountSearchTerms,
        // Due date and paid date (these are DATE fields, not TIMESTAMPTZ, so they're timezone-independent)
        DateUtils.formatDateForSearch(itemEvent.dueOn), // Due date
        DateUtils.formatDateForSearch(change?.pdOn), // Paid date (if exists)
        // Status formatted
        status === FlowEventStatus.Resolved ? 'Resolved' : 'Deleted',
      ]
        .filter(Boolean)
        .join(' ');

      // Atomic INSERT with RLS check - only inserts if user has edit/owner permission
      // toctou-ignore: INSERT...SELECT is atomic; EXISTS check embedded in same statement
      const [history] = await this.sqlClient`
        INSERT INTO history (
          budget_id,
          flow_id,
          schedule_id,
          position,
          status,
          due_date,
          pay_on_date,
          name,
          description,
          amount,
          budgeted_amount,
          paid_date,
          account_id,
          account_name,
          transfer_to_account_id,
          transfer_to_account_name,
          category_id,
          category_type,
          category_name,
          icon_name,
          palette_index,
          category_parent_id,
          schedule_hash,
          change_id,
          search_text
        )
        SELECT
          ${budgetId},
          ${item.id},
          ${schId},
          ${itemEvent.pos},
          ${status},
          ${itemEvent.dueOn || null},
          ${itemEvent.payOn || itemEvent.dueOn || null},
          ${name},
          ${change?.des || item.des || null},
          ${amount},
          ${itemEvent.schedule?.amt ?? itemEvent.amt ?? null},
          ${change?.pdOn || null},
          ${account?.id || null},
          ${account?.name || null},
          ${transferToAccount?.id || null},
          ${transferToAccount?.name || null},
          ${category?.id || null},
          ${category?.type || null},
          ${category?.name || null},
          ${category?.icon_name || null},
          ${paletteIndex},
          ${category?.parent_id || null},
          ${scheduleHash || null},
          ${changeId},
          ${searchText}
        WHERE EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = ${budgetId}::uuid
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
            AND ba.permission IN ('edit', 'owner')
        )
        RETURNING id
      `;

      if (!history) {
        throw new Error(
          'Access denied: insufficient permission to create history entry',
        );
      }

      // Update schedule's resolved/deleted positions with RLS check via schedule→item→budget_access
      if (status === FlowEventStatus.Resolved) {
        // toctou-ignore: INSERT...SELECT is atomic; EXISTS check embedded in same statement
        await this.sqlClient`
          INSERT INTO schedule_resolved_positions (schedule_id, position)
          SELECT ${schId}, ${itemEvent.pos}
          WHERE EXISTS (
            SELECT 1 FROM schedules s
            INNER JOIN flows i ON i.id = s.flow_id
            INNER JOIN budget_access ba ON ba.budget_id = i.budget_id
            WHERE s.id = ${schId}::uuid
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
              AND ba.permission IN ('edit', 'owner')
          )
          ON CONFLICT (schedule_id, position) DO NOTHING
        `;
      } else if (status === FlowEventStatus.Deleted) {
        // toctou-ignore: INSERT...SELECT is atomic; EXISTS check embedded in same statement
        await this.sqlClient`
          INSERT INTO schedule_deleted_positions (schedule_id, position)
          SELECT ${schId}, ${itemEvent.pos}
          WHERE EXISTS (
            SELECT 1 FROM schedules s
            INNER JOIN flows i ON i.id = s.flow_id
            INNER JOIN budget_access ba ON ba.budget_id = i.budget_id
            WHERE s.id = ${schId}::uuid
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
              AND ba.permission IN ('edit', 'owner')
          )
          ON CONFLICT (schedule_id, position) DO NOTHING
        `;
      }

      // Receipt lifecycle hooks (receipt plan 1 section 6), same
      // transaction: resolving stamps history_id on receipts attached at
      // this (schedule_id, position) - schId/pos stay for undo; deleting
      // the event detaches them instead. Receipt SSE events ride the shared
      // post-commit queue alongside this method's own publish.
      {
        const receiptRepository = createReceiptRepository({
          transactionClient: this.transactionClient,
          firebaseUid: this.firebaseUid,
          correlationId: this.correlationId,
          eventQueue: this.eventQueue,
        });
        if (status === FlowEventStatus.Resolved) {
          await receiptRepository.stampHistoryId(
            pgUserId,
            budgetId,
            schId,
            itemEvent.pos,
            history.id,
          );
        } else if (status === FlowEventStatus.Deleted) {
          await receiptRepository.detachReceiptsAtPosition(
            pgUserId,
            budgetId,
            schId,
            itemEvent.pos,
          );
        }
      }

      // Fetch active transactions with RLS check via schedule→item→budget_access
      const transactions = await this.sqlClient`
        SELECT t.id, t.flow_id, t.schedule_id, t.position, t.amount, t.date, t.description, t.source, t.hash, t.balance_deferred
        FROM transactions t
        INNER JOIN schedules s ON s.id = t.schedule_id
        INNER JOIN flows i ON i.id = s.flow_id
        INNER JOIN budget_access ba ON ba.budget_id = i.budget_id
        WHERE t.schedule_id = ${schId}
          AND t.position = ${itemEvent.pos}
          AND t.in_history = false
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
      `;

      // Deferred receipt rows have not moved the balance yet. Applying them
      // here is the Resolve Event path. Inert rows stay inert. The no-tx
      // branch below still moves the planned amount when nothing was posted.
      if (status === FlowEventStatus.Resolved) {
        const { applyDeferredBalance } = await import(
          '../services/receipt/apply-deferred-balance'
        );
        await applyDeferredBalance(
          this.sqlClient,
          pgUserId,
          budgetId,
          { scheduleId: schId, position: itemEvent.pos },
          {
            correlationId: this.correlationId,
            firebaseUid: this.firebaseUid,
            eventQueue: this.eventQueue,
          },
        );
      }

      // If resolved, update account balance(s) — but ONLY for the no-tx
      // case (manual "mark paid" with no specific transactions). When
      // transactions exist on the event, their balance impact has already
      // been applied at insert time (see
      // accountRepository.applyTransactionBalanceImpact called from the
      // bulk-resolve and manual-add paths). Skipping here prevents the
      // double-count that would otherwise happen when a tracking event
      // crosses its budget threshold and resolves.
      //
      // The `transactions.amount` column stores unsigned magnitudes by
      // design; sign is derived from category.type (income adds, expense
      // subtracts, transfer source -/dest +).
      if (
        status === FlowEventStatus.Resolved &&
        account &&
        transactions.length === 0
      ) {
        // Attribute the balance change to this user (accounts.last_modified_by,
        // migration 154), so a stale account save names who moved it.
        await this.setTransactionActor(pgUserId);
        if (category?.type === 'T') {
          // TRANSFER: Update TWO accounts atomically
          // For transfers, use absolute value (transfers are always positive direction)
          if (!transferToAccount) {
            const transferToAccountId = change?.xfr || item.xfr;
            const errorDetails = transferToAccountId
              ? `Destination account ${transferToAccountId} not found in budget ${budgetId}`
              : `No destination account (xfr) specified on item ${item.id}. Item xfr: ${item.xfr}, Change xfr: ${change?.xfr}`;
            throw new Error(
              `Transfer flows require a valid destination account. ${errorDetails}`,
            );
          }

          const transferAmount = Math.abs(amount);

          // Debit source account with RLS check
          // toctou-ignore: UPDATE with atomic EXISTS check embedded
          await this.sqlClient`
            UPDATE accounts a
            SET balance = a.balance - ${transferAmount}
            WHERE a.id = ${account.id}
              AND a.budget_id = ${budgetId}
              AND EXISTS (
                SELECT 1 FROM budget_access ba
                WHERE ba.budget_id = a.budget_id
                  AND ba.shared_with_user_id = ${pgUserId}::uuid
                  AND ba.accepted_at IS NOT NULL
                  AND ba.permission IN ('edit', 'owner')
              )
          `;

          // Credit destination account with RLS check
          // toctou-ignore: UPDATE with atomic EXISTS check embedded
          await this.sqlClient`
            UPDATE accounts a
            SET balance = a.balance + ${transferAmount}
            WHERE a.id = ${transferToAccount.id}
              AND a.budget_id = ${budgetId}
              AND EXISTS (
                SELECT 1 FROM budget_access ba
                WHERE ba.budget_id = a.budget_id
                  AND ba.shared_with_user_id = ${pgUserId}::uuid
                  AND ba.accepted_at IS NOT NULL
                  AND ba.permission IN ('edit', 'owner')
              )
          `;
        } else {
          // INCOME/EXPENSE: Update ONE account with RLS check.
          // Sign comes from category.type — income adds, expense subtracts.
          const balanceChange = category?.type === 'I' ? amount : -amount;
          // toctou-ignore: UPDATE with atomic EXISTS check embedded
          await this.sqlClient`
            UPDATE accounts a
            SET balance = a.balance + ${balanceChange}
            WHERE a.id = ${account.id}
              AND a.budget_id = ${budgetId}
              AND EXISTS (
                SELECT 1 FROM budget_access ba
                WHERE ba.budget_id = a.budget_id
                  AND ba.shared_with_user_id = ${pgUserId}::uuid
                  AND ba.accepted_at IS NOT NULL
                  AND ba.permission IN ('edit', 'owner')
              )
          `;
        }
      }

      // Archive transactions: Set in_history flag and link to history record with RLS check
      if (transactions.length > 0) {
        // toctou-ignore: UPDATE with atomic EXISTS check embedded
        await this.sqlClient`
          UPDATE transactions t
          SET in_history = true, history_id = ${history.id}
          WHERE t.flow_id = ${item.id}
            AND t.position = ${itemEvent.pos}
            AND t.in_history = false
            AND EXISTS (
              SELECT 1 FROM flows i
              INNER JOIN budget_access ba ON ba.budget_id = i.budget_id
              WHERE i.id = t.flow_id
                AND ba.shared_with_user_id = ${pgUserId}::uuid
                AND ba.accepted_at IS NOT NULL
                AND ba.permission IN ('edit', 'owner')
            )
        `;

        // Hash deletion: only on DELETE (not RESOLVE - a resolved event's
        // hashes stay registered so the same bank transaction / receipt-item
        // pair cannot re-match a new event while the actual sits in History).
        // ROW-SCOPED: delete exactly the archived rows' own hashes. The
        // previous item-wide delete (no hash filter) wiped guards belonging
        // to the item's OTHER events. Undo restores these from the archived
        // rows' hash column.
        if (status === FlowEventStatus.Deleted) {
          const archivedHashes = [
            ...new Set(
              transactions.filter((t) => t.hash).map((t) => t.hash as string),
            ),
          ];

          if (archivedHashes.length > 0) {
            // Delete transaction hashes with RLS check
            await this.sqlClient`
              DELETE FROM transaction_hashes th
              USING flows i
              INNER JOIN budget_access ba ON ba.budget_id = i.budget_id
              WHERE th.flow_id = i.id
                AND th.flow_id = ${item.id}
                AND i.budget_id = ${budgetId}
                AND th.hash = ANY(${archivedHashes})
                AND ba.shared_with_user_id = ${pgUserId}::uuid
                AND ba.accepted_at IS NOT NULL
                AND ba.permission IN ('edit', 'owner')
            `;
          }
        }
      }

      this.emit('history:created', { historyId: history.id, status });

      // Fetch COMPLETE item with category/account objects to include in SSE event
      // CRITICAL for scalability: prevents N clients from making M fetches each
      // CRITICAL for correctness: must include full category/account objects
      const flowRepository = createFlowRepository({
        transactionClient: this.transactionClient,
        firebaseUid: this.firebaseUid,
        correlationId: this.correlationId,
        eventQueue: this.eventQueue,
        suppressEvents: true, // Don't publish events for this read operation
      });
      const updatedItem = await flowRepository.findById(
        pgUserId,
        item.id,
        budgetId,
      );

      // Defense-in-depth: RLS via INNER JOIN budget_access
      const [historyRecord] = await this.sqlClient`
        SELECT
          h.id,
          h.status as sts,
          h.created_at as dt,
          h.flow_id as "flowId",
          h.schedule_id as "schId",
          h.position as pos,
          h.due_date as due,
          h.pay_on_date as "payOn",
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
          h.schedule_hash as "schHash",
          h.palette_index as "palIdx",
          (h.category_type = 'I') as "isInc",
          (h.category_parent_id IS NOT NULL) as "isSub",
          h.icon_name as icn,
          h.created_at
        FROM history h
        INNER JOIN budget_access ba ON ba.budget_id = h.budget_id
        WHERE h.id = ${history.id}
          AND h.budget_id = ${budgetId}
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
      `;

      const historyItem = historyRecord
        ? {
            id: historyRecord.id,
            sts: historyRecord.sts,
            dt: this.normalizeDateToNoonUTC(historyRecord.dt)!,
            cre: this.normalizeDateToNoonUTC(historyRecord.created_at)!, // Resolution timestamp for year cache
            ...(historyRecord.flowId && { flowId: historyRecord.flowId }),
            ...(historyRecord.schId && { schId: historyRecord.schId }),
            pos: historyRecord.pos,
            due: this.normalizeDateToNoonUTC(historyRecord.due)!,
            ...(historyRecord.payOn && {
              payOn: this.normalizeDateToNoonUTC(historyRecord.payOn)!,
            }),
            nm: historyRecord.nm,
            ...(historyRecord.des && { des: historyRecord.des }),
            amt: Number(historyRecord.amt),
            ...(historyRecord.pd && {
              pd: this.normalizeDateToNoonUTC(historyRecord.pd),
            }),
            ...(historyRecord.bgtAmt != null && {
              bgtAmt: Number(historyRecord.bgtAmt),
            }),
            ...(historyRecord.actNm && { actNm: historyRecord.actNm }),
            catId: historyRecord.catId || '',
            catTyp: historyRecord.catTyp,
            catNm: historyRecord.catNm,
            // Item hash for undo validation
            ...(historyRecord.schHash && { schHash: historyRecord.schHash }),
            // Palette color fields for themed icons
            ...(historyRecord.palIdx != null && {
              palIdx: historyRecord.palIdx,
            }),
            ...(historyRecord.isSub && { catPar: 'subcategory' }),
            // Icon fields for frontend rendering
            ...(historyRecord.icn && { icn: historyRecord.icn }),
            upd: (
              historyRecord as { created_at: Date }
            ).created_at.toISOString(),
          }
        : null;

      let updatedAccount = null;
      let updatedTransferToAccount = null;
      if (status === FlowEventStatus.Resolved && account) {
        // Fetch COMPLETE account with all fields to include in SSE event
        // CRITICAL: Must use accountRepository.findById() to get complete object including upd field
        const accountRepository = createAccountRepository({
          transactionClient: this.transactionClient,
          firebaseUid: this.firebaseUid,
          correlationId: this.correlationId,
          eventQueue: this.eventQueue,
          suppressEvents: true, // Don't publish events for this read operation
        });
        updatedAccount = await accountRepository.findById(pgUserId, account.id);

        // For transfers, also fetch the destination account
        if (category?.type === 'T' && transferToAccount) {
          updatedTransferToAccount = await accountRepository.findById(
            pgUserId,
            transferToAccount.id,
          );
        }
      }

      // Publish composite event for resolution/deletion
      // Include account(s) in the event if balance was updated
      const entities = [
        { entityType: 'flow', entityId: item.id },
        { entityType: 'history', entityId: history.id },
      ];
      if (status === FlowEventStatus.Resolved && account) {
        entities.push({ entityType: 'account', entityId: account.id });

        // Add destination account for transfers
        if (category?.type === 'T' && transferToAccount) {
          entities.push({
            entityType: 'account',
            entityId: transferToAccount.id,
          });
        }
      }

      const accounts = [updatedAccount, updatedTransferToAccount].filter(
        Boolean,
      );

      // Skip SSE when called from bulk operations (caller publishes consolidated event)
      if (!options?.skipSSE) {
        // Get shared users for SSE event distribution
        const sharedUsers = await this.getBudgetUserIds(pgUserId, budgetId);

        await this.publishEvent(
          createCompositeEvent(
            status === FlowEventStatus.Resolved
              ? 'flowResolved'
              : 'flowDeleted',
            entities,
            budgetId,
            this.firebaseUid,
            this.correlationId,
            {
              flows: updatedItem ? [updatedItem] : [],
              history: historyItem ? [historyItem] : [],
              accounts,
            },
            sharedUsers,
          ),
        );
      }

      return history.id;
    });
  }

  /**
   * Delete a history entry
   * Note: This is a hard delete that does NOT reverse account balances or restore schedule positions.
   * Use undoHistoryItem() for a full undo operation.
   * @param pgUserId - PostgreSQL user UUID for RLS verification
   */
  async deleteHistoryEntry(
    pgUserId: string,
    historyId: string,
    budgetId: string,
  ): Promise<void> {
    await this.executeInTransaction(async () => {
      // Lock the history record with RLS check
      const [history] = await this.sqlClient`
        SELECT h.change_id FROM history h
        INNER JOIN budget_access ba ON ba.budget_id = h.budget_id
        WHERE h.id = ${historyId}
          AND h.budget_id = ${budgetId}
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
          AND ba.permission IN ('edit', 'owner')
        FOR UPDATE OF h
      `;

      if (!history) {
        throw new Error('History item not found or access denied');
      }

      // Restore the archived change with RLS check
      if (history.change_id) {
        await this.sqlClient`
          UPDATE flow_event_changes c
          SET in_history = false
          WHERE c.id = ${history.change_id}
            AND c.budget_id = ${budgetId}
            AND EXISTS (
              SELECT 1 FROM budget_access ba
              WHERE ba.budget_id = c.budget_id
                AND ba.shared_with_user_id = ${pgUserId}::uuid
                AND ba.accepted_at IS NOT NULL
                AND ba.permission IN ('edit', 'owner')
            )
        `;
      }

      // Delete the history entry with RLS check
      await this.sqlClient`
        DELETE FROM history h
        WHERE h.id = ${historyId}
          AND h.budget_id = ${budgetId}
          AND EXISTS (
            SELECT 1 FROM budget_access ba
            WHERE ba.budget_id = h.budget_id
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
              AND ba.permission IN ('edit', 'owner')
          )
      `;
    });

    this.emit('history:deleted', { historyId });

    // Get shared users for SSE event distribution
    const sharedUsers = await this.getBudgetUserIds(pgUserId, budgetId);

    // Publish composite event for deletion
    await this.publishEvent(
      createCompositeEvent(
        'deleted',
        [{ entityType: 'history', entityId: historyId }],
        budgetId,
        this.firebaseUid, // Use repository firebaseUid (usually set from token)
        this.correlationId,
        undefined, // No entity data for deletion
        sharedUsers,
      ),
    );
  }

  /**
   * Undo a history item (restore from resolved/deleted)
   * @param pgUserId - PostgreSQL user UUID (NOT Firebase UID)
   */
  async undoHistoryItem(
    pgUserId: string,
    budgetId: string,
    historyId: string,
    reverseBalance: boolean = true,
  ): Promise<{
    success: boolean;
    flowId: string;
    position: number;
    changeRestored: boolean;
  }> {
    return await this.executeInTransaction(async () => {
      // Atomic: Lock history record with RLS check in single query
      const [history] = await this.sqlClient`
        SELECT h.* FROM history h
        INNER JOIN budget_access ba ON ba.budget_id = h.budget_id
        WHERE h.id = ${historyId}
          AND h.budget_id = ${budgetId}
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
          AND ba.permission IN ('edit', 'owner')
        FOR UPDATE OF h
      `;

      if (!history) {
        throw new Error('History item not found or access denied');
      }

      // === VALIDATION: Match frontend canUndoHistoryItem checks for defense in depth ===

      // 1. Status must be Resolved or Deleted
      if (
        history.status !== FlowEventStatus.Resolved &&
        history.status !== FlowEventStatus.Deleted
      ) {
        throw new Error('Only resolved and deleted events can be undone');
      }

      // 2. Item must still exist - LOCK with RLS join
      const [itemStillExists] = await this.sqlClient`
        SELECT i.id FROM flows i
        INNER JOIN budget_access ba ON ba.budget_id = i.budget_id
        WHERE i.id = ${history.flow_id}
          AND i.budget_id = ${budgetId}
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
        FOR UPDATE OF i NOWAIT
      `;

      if (!itemStillExists) {
        throw new Error(
          'Cannot undo: The budget item has been deleted. ' +
            'This history entry is preserved for reference but cannot be undone.',
        );
      }

      // 3. Schedule must still exist - LOCK with RLS join through flows
      const [scheduleStillExists] = await this.sqlClient`
        SELECT s.id FROM schedules s
        INNER JOIN flows i ON s.flow_id = i.id
        INNER JOIN budget_access ba ON ba.budget_id = i.budget_id
        WHERE s.id = ${history.schedule_id}
          AND i.budget_id = ${budgetId}
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
        FOR UPDATE OF s NOWAIT
      `;

      if (!scheduleStillExists) {
        throw new Error(
          'Cannot undo: The schedule for this event has been deleted. ' +
            'This history entry is preserved for reference but cannot be undone.',
        );
      }

      // 4. Account must still exist - LOCK with RLS join
      if (history.account_id) {
        const [accountExists] = await this.sqlClient`
          SELECT a.id FROM accounts a
          INNER JOIN budget_access ba ON ba.budget_id = a.budget_id
          WHERE a.id = ${history.account_id}
            AND a.budget_id = ${budgetId}
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
          FOR UPDATE OF a NOWAIT
        `;
        if (!accountExists) {
          throw new Error(
            'Cannot undo: The original account no longer exists.',
          );
        }
      }

      // 5. Category must still exist - LOCK with RLS join
      if (history.category_id) {
        const [categoryExists] = await this.sqlClient`
          SELECT c.id FROM categories c
          INNER JOIN budget_access ba ON ba.budget_id = c.budget_id
          WHERE c.id = ${history.category_id}
            AND c.budget_id = ${budgetId}
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
          FOR UPDATE OF c NOWAIT
        `;
        if (!categoryExists) {
          throw new Error(
            'Cannot undo: The original category no longer exists.',
          );
        }
      }

      // 6. Schedule hash must exist (legacy records without hash cannot be undone)
      if (!history.schedule_hash) {
        throw new Error(
          'Cannot undo: This event was created before undo support was introduced.',
        );
      }

      // 7. Schedule hash must match (schedule timing hasn't been modified)
      const currentScheduleHash = await this.generateScheduleHash(
        history.schedule_id,
        budgetId,
      );
      if (history.schedule_hash !== currentScheduleHash) {
        throw new Error(
          `Cannot undo: The schedule's timing has been modified since this event was ${history.status === FlowEventStatus.Resolved ? 'resolved' : 'deleted'}.`,
        );
      }

      // Track whether the undo actually moved a balance — controls
      // whether the composite SSE event includes the affected account(s)
      // below. Stays false for: deleted-undo (deletes never moved
      // balance), resolved-undo with the toggle off, and resolved-undo
      // for events whose txs already moved balance at insert time.
      let appliedBalanceReversal = false;

      // If there's an associated change, mark it as not in history
      if (history.change_id) {
        // Defense-in-depth: RLS check embedded in WHERE clause
        await this.sqlClient`
          UPDATE flow_event_changes iec
          SET in_history = false
          WHERE iec.id = ${history.change_id}
            AND iec.budget_id = ${budgetId}
            AND EXISTS (
              SELECT 1 FROM budget_access ba
              WHERE ba.budget_id = iec.budget_id
                AND ba.shared_with_user_id = ${pgUserId}::uuid
                AND ba.accepted_at IS NOT NULL
                AND ba.permission IN ('edit', 'owner')
            )
        `;
      }

      // Remove from resolved/deleted positions (schedule-level)
      if (history.status === FlowEventStatus.Resolved) {
        // Defense-in-depth: RLS check via schedule → item → budget_access
        await this.sqlClient`
          DELETE FROM schedule_resolved_positions srp
          WHERE srp.schedule_id = ${history.schedule_id}
            AND srp.position = ${history.position}
            AND EXISTS (
              SELECT 1 FROM schedules s
              INNER JOIN flows i ON s.flow_id = i.id
              INNER JOIN budget_access ba ON ba.budget_id = i.budget_id
              WHERE s.id = srp.schedule_id
                AND i.budget_id = ${budgetId}
                AND ba.shared_with_user_id = ${pgUserId}::uuid
                AND ba.accepted_at IS NOT NULL
                AND ba.permission IN ('edit', 'owner')
            )
        `;

        // Reverse the account balance change (if requested AND applicable).
        //
        // Insert-time-balance model: when an event resolves with archived
        // transactions, the resolve flow does NOT move account.bal — the
        // transactions had already moved it at insert time (see
        // accountRepository.applyTransactionBalanceImpact). The undo path
        // restores those transactions to active state below
        // (in_history = false), so they keep their original balance
        // impact. Reversing here in the txs-present case would
        // double-decrement (the dialog defaults the toggle off for that
        // case for the same reason; this gate enforces it server-side so
        // a manual override can't produce an inconsistent balance).
        //
        // The reversal therefore only runs for the no-tx case (manual
        // "mark paid" with no specific transactions): the resolve moved
        // balance by ±|history.amount| with category sign, and we negate
        // that here.
        if (reverseBalance && history.account_id) {
          // Defense-in-depth: RLS check via budget_access
          const historyTransactions = await this.sqlClient<
            Array<{ amount: string }>
          >`
            SELECT t.amount FROM transactions t
            INNER JOIN budget_access ba ON ba.budget_id = t.budget_id
            WHERE t.budget_id = ${budgetId}
              AND t.history_id = ${historyId}
              AND t.in_history = true
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
          `;

          if (historyTransactions.length === 0) {
            const amount = Number(history.amount);
            // Attribute the reversal to this user (migration 154).
            await this.setTransactionActor(pgUserId);

            if (history.category_type === 'T') {
              // TRANSFER (no-tx mark-paid): reverse BOTH accounts.
              // Reverse the debit (add back to source account)
              // Defense-in-depth: RLS check embedded in WHERE clause
              await this.sqlClient`
                UPDATE accounts a
                SET balance = a.balance + ${amount}
                WHERE a.id = ${history.account_id}
                  AND a.budget_id = ${budgetId}
                  AND EXISTS (
                    SELECT 1 FROM budget_access ba
                    WHERE ba.budget_id = a.budget_id
                      AND ba.shared_with_user_id = ${pgUserId}::uuid
                      AND ba.accepted_at IS NOT NULL
                      AND ba.permission IN ('edit', 'owner')
                  )
              `;

              // Reverse the credit (subtract from destination account)
              if (history.transfer_to_account_id) {
                // Defense-in-depth: RLS check embedded in WHERE clause
                await this.sqlClient`
                  UPDATE accounts a
                  SET balance = a.balance - ${amount}
                  WHERE a.id = ${history.transfer_to_account_id}
                    AND a.budget_id = ${budgetId}
                    AND EXISTS (
                      SELECT 1 FROM budget_access ba
                      WHERE ba.budget_id = a.budget_id
                        AND ba.shared_with_user_id = ${pgUserId}::uuid
                        AND ba.accepted_at IS NOT NULL
                        AND ba.permission IN ('edit', 'owner')
                    )
                `;
              }
            } else {
              // INCOME/EXPENSE (no-tx mark-paid): reverse ONE account.
              // Resolve set balance += (type === 'I' ? amount : -amount);
              // negate to reverse.
              const balanceChange =
                history.category_type === 'I' ? -amount : amount;

              // Defense-in-depth: RLS check embedded in WHERE clause
              await this.sqlClient`
                UPDATE accounts a
                SET balance = a.balance + ${balanceChange}
                WHERE a.id = ${history.account_id}
                  AND a.budget_id = ${budgetId}
                  AND EXISTS (
                    SELECT 1 FROM budget_access ba
                    WHERE ba.budget_id = a.budget_id
                      AND ba.shared_with_user_id = ${pgUserId}::uuid
                      AND ba.accepted_at IS NOT NULL
                      AND ba.permission IN ('edit', 'owner')
                  )
              `;
            }

            appliedBalanceReversal = true;
          }
          // else: txs > 0 — leave balance untouched. The transactions
          // are restored to active below and retain their insert-time
          // balance impact, which matches the post-undo state of the
          // event being back in the planner with its txs.
        }
      } else if (history.status === FlowEventStatus.Deleted) {
        // Defense-in-depth: RLS check via schedule → item → budget_access
        await this.sqlClient`
          DELETE FROM schedule_deleted_positions sdp
          WHERE sdp.schedule_id = ${history.schedule_id}
            AND sdp.position = ${history.position}
            AND EXISTS (
              SELECT 1 FROM schedules s
              INNER JOIN flows i ON s.flow_id = i.id
              INNER JOIN budget_access ba ON ba.budget_id = i.budget_id
              WHERE s.id = sdp.schedule_id
                AND i.budget_id = ${budgetId}
                AND ba.shared_with_user_id = ${pgUserId}::uuid
                AND ba.accepted_at IS NOT NULL
                AND ba.permission IN ('edit', 'owner')
            )
        `;

        // Note: Deleted events never affected the balance, so we don't reverse it
      }

      // Transaction hash handling for DELETED events
      // When events are DELETED (not resolved), their rows' hashes were
      // removed from the registry so bank transactions could be re-matched to
      // different events. Before undoing, check whether any of those hashes
      // HAVE since been re-matched to a different item (conflict -> block the
      // undo). The registry entries themselves are re-created after the rows
      // are restored below, derived from the rows' own hash column - the
      // durable copy - for BOTH undo paths, so no hash needs separate storage.
      if (history.status === FlowEventStatus.Deleted) {
        // Get archived transactions with their stored hashes (bank-reconciled
        // matches AND receipt postings - a receipt hash is (receipt, item)
        // scoped so it can never conflict on a different item, making it safe
        // to run through the same check).
        // Defense-in-depth: RLS check via budget_access
        const archivedWithHashes = await this.sqlClient`
          SELECT t.hash
          FROM transactions t
          INNER JOIN budget_access ba ON ba.budget_id = t.budget_id
          WHERE t.budget_id = ${budgetId}
            AND t.history_id = ${historyId}
            AND t.in_history = true
            AND t.hash IS NOT NULL
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
        `;

        if (archivedWithHashes.length > 0) {
          const hashes = archivedWithHashes.map((h) => h.hash);

          // Check if any of these hashes have been re-matched to different flows
          // Defense-in-depth: RLS check via flows → budget_access
          const conflicts = await this.sqlClient`
            SELECT th.flow_id, th.hash
            FROM transaction_hashes th
            INNER JOIN flows i ON th.flow_id = i.id
            INNER JOIN budget_access ba ON ba.budget_id = i.budget_id
            WHERE th.hash = ANY(${hashes})
              AND th.flow_id != ${history.flow_id}
              AND i.budget_id = ${budgetId}
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
          `;

          if (conflicts.length > 0) {
            throw new Error(
              'Cannot undo: Bank transactions have been matched to other events. ' +
                'Please remove those matches before undoing this deletion.',
            );
          }
        } else {
          // Check if there are bank-reconciled transactions without hashes (legacy data)
          // toctou-ignore: Informational query only; logs warning but takes no state-changing action
          const legacyBankReconciled = await this.sqlClient`
            SELECT COUNT(*)::INTEGER as count
            FROM transactions
            WHERE budget_id = ${budgetId}
              AND history_id = ${historyId}
              AND in_history = true
              AND source = 'bank-reconciled'
              AND hash IS NULL
          `;

          if (legacyBankReconciled[0]?.count > 0) {
            console.warn(
              '[HISTORY UNDO] Undoing deletion with legacy bank-reconciled transactions (no stored hash). ' +
                'Hashes cannot be restored - potential for duplicate matching.',
              {
                historyId,
                legacyTransactionCount: legacyBankReconciled[0].count,
              },
            );
          }
        }
      }

      // Restore transactions: Clear in_history flag to make them active again
      // This restores the event to its original state with all transaction data
      // Defense-in-depth: RLS check via budget_access
      const archivedTransactions = await this.sqlClient<RestoredTxRow[]>`
        SELECT t.flow_id, t.position, t.amount, t.date, t.description, t.source, t.hash
        FROM transactions t
        INNER JOIN budget_access ba ON ba.budget_id = t.budget_id
        WHERE t.budget_id = ${budgetId}
          AND t.history_id = ${historyId}
          AND t.in_history = true
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
      `;

      if (archivedTransactions.length > 0) {
        // Restore transactions by clearing in_history flag
        // IMPORTANT: Must clear history_id BEFORE deleting history record to avoid CASCADE delete
        // Defense-in-depth: RLS check embedded in WHERE clause
        await this.sqlClient`
          UPDATE transactions t
          SET in_history = false, history_id = NULL
          WHERE t.budget_id = ${budgetId}
            AND t.history_id = ${historyId}
            AND t.in_history = true
            AND EXISTS (
              SELECT 1 FROM budget_access ba
              WHERE ba.budget_id = t.budget_id
                AND ba.shared_with_user_id = ${pgUserId}::uuid
                AND ba.accepted_at IS NOT NULL
                AND ba.permission IN ('edit', 'owner')
            )
        `;

        // Re-assert the restored rows' hash guards in the registry, derived
        // from the rows themselves (the durable copy). For a DELETED event
        // this re-creates the guards its deletion removed - including receipt
        // postings, which the old restore skipped (it was filtered to
        // bank-reconciled rows). For a RESOLVED event resolve kept the
        // guards, but the 90-day retention may have expired them - this
        // idempotent upsert self-heals that.
        await this.reassertRestoredHashGuards(
          pgUserId,
          budgetId,
          archivedTransactions,
        );

        // Ensure an item_event_change record exists for these transactions
        // The frontend displays transactions via flow_event_changes, so we need a change record
        // If the event was resolved without a change record (e.g., via AI bulk matching),
        // we need to create one now so transactions are visible in the UI
        // Use atomic INSERT ... WHERE NOT EXISTS to prevent TOCTOU race condition
        // Defense-in-depth: RLS check embedded in WHERE clause
        if (!history.change_id) {
          await this.sqlClient`
            INSERT INTO flow_event_changes (
              budget_id, flow_id, schedule_id, position, in_history
            )
            SELECT ${budgetId}, ${history.flow_id}, ${history.schedule_id}, ${history.position}, false
            WHERE NOT EXISTS (
              SELECT 1 FROM flow_event_changes
              WHERE flow_id = ${history.flow_id}
                AND schedule_id = ${history.schedule_id}
                AND position = ${history.position}
                AND budget_id = ${budgetId}
            )
            AND EXISTS (
              SELECT 1 FROM budget_access ba
              WHERE ba.budget_id = ${budgetId}::uuid
                AND ba.shared_with_user_id = ${pgUserId}::uuid
                AND ba.accepted_at IS NOT NULL
                AND ba.permission IN ('edit', 'owner')
            )
          `;
        }
      }

      // Receipt lifecycle hook (receipt plan 1 section 6 - undo resolve):
      // null history_id on receipts stamped with this history row; their
      // (schedule_id, position) attachment remains valid, so they re-attach
      // to the re-opened event. Same transaction as the history delete.
      const receiptRepository = createReceiptRepository({
        transactionClient: this.transactionClient,
        firebaseUid: this.firebaseUid,
        correlationId: this.correlationId,
        eventQueue: this.eventQueue,
      });
      await receiptRepository.unstampHistoryId(pgUserId, budgetId, historyId);

      // Delete the history record (transactions already restored above)
      // Defense-in-depth: RLS check embedded in WHERE clause
      await this.sqlClient`
        DELETE FROM history h
        WHERE h.id = ${historyId}
          AND h.budget_id = ${budgetId}
          AND EXISTS (
            SELECT 1 FROM budget_access ba
            WHERE ba.budget_id = h.budget_id
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
              AND ba.permission IN ('edit', 'owner')
          )
      `;

      const result = {
        success: true,
        flowId: history.flow_id,
        position: history.position,
        changeRestored: !!history.change_id,
      };

      this.emit('history:undone', result);

      // Fetch updated Item with full details
      const flowRepository = createFlowRepository({
        transactionClient: this.transactionClient,
        firebaseUid: this.firebaseUid,
        correlationId: this.correlationId,
        eventQueue: this.eventQueue,
        suppressEvents: true,
      });
      const updatedItem = await flowRepository.findById(
        pgUserId,
        history.flow_id,
        budgetId,
      );

      // Fetch updated Accounts only if we actually moved balance above —
      // skipping the fetch+broadcast for resolved-with-txs avoids an
      // unnecessary account SSE that would carry the unchanged balance.
      let updatedAccount = null;
      let updatedTransferToAccount = null;
      if (appliedBalanceReversal && history.account_id) {
        const accountRepository = createAccountRepository({
          transactionClient: this.transactionClient,
          firebaseUid: this.firebaseUid,
          correlationId: this.correlationId,
          eventQueue: this.eventQueue,
          suppressEvents: true,
        });
        updatedAccount = await accountRepository.findById(
          pgUserId,
          history.account_id,
        );

        if (history.category_type === 'T' && history.transfer_to_account_id) {
          updatedTransferToAccount = await accountRepository.findById(
            pgUserId,
            history.transfer_to_account_id,
          );
        }
      }

      const accounts = [updatedAccount, updatedTransferToAccount].filter(
        Boolean,
      );

      // Get shared users for SSE event distribution
      const sharedUsers = await this.getBudgetUserIds(
        pgUserId,
        history.budget_id,
      );

      // Publish composite event for undo with updated data
      // Include account(s) in the event only if balance was actually reversed
      const undoEntities = [
        { entityType: 'history', entityId: historyId },
        { entityType: 'flow', entityId: history.flow_id },
      ];
      if (appliedBalanceReversal && history.account_id) {
        undoEntities.push({
          entityType: 'account',
          entityId: history.account_id,
        });
        // Add destination account for transfers
        if (history.category_type === 'T' && history.transfer_to_account_id) {
          undoEntities.push({
            entityType: 'account',
            entityId: history.transfer_to_account_id,
          });
        }
      }

      await this.publishEvent(
        createCompositeEvent(
          'historyUndone',
          undoEntities,
          history.budget_id,
          this.firebaseUid,
          this.correlationId,
          {
            flows: updatedItem ? [updatedItem] : [],
            accounts,
            history: [], // History item is deleted, so empty array
          },
          sharedUsers,
        ),
      );

      return result;
    });
  }

  /**
   * Re-assert restored transactions' hash guards in the registry (the undo
   * paths above restore archived transactions; their hashes must guard
   * against re-import). Idempotent via the (flow_id, hash) unique key; rows
   * without a hash are skipped.
   *
   * Dates are bound through toDateArrayParam: the postgres client binds a JS
   * Date[] as a single scalar timestamptz, which Postgres refuses to cast to
   * date[] (SQLSTATE 42846) and the WHOLE undo transaction aborts - the exact
   * regression that shipped in PR #514 and broke every undo of an event whose
   * archived transactions carried hashes.
   *
   * Defense-in-depth: budget_access RLS embedded in the INSERT.
   */
  async reassertRestoredHashGuards(
    pgUserId: string,
    budgetId: string,
    rows: RestoredTxRow[],
  ): Promise<void> {
    const withHashes = rows.filter((t) => t.hash);
    if (withHashes.length === 0) return;
    await this.sqlClient`
      INSERT INTO transaction_hashes (flow_id, hash, processed_date)
      SELECT
        unnest(${withHashes.map((t) => t.flow_id)}::uuid[]),
        unnest(${withHashes.map((t) => t.hash)}::text[]),
        unnest(${withHashes.map((t) => this.toDateArrayParam(t.date))}::date[])
      WHERE EXISTS (
        SELECT 1 FROM budget_access ba
        WHERE ba.budget_id = ${budgetId}::uuid
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
          AND ba.permission IN ('edit', 'owner')
      )
      ON CONFLICT (flow_id, hash) DO NOTHING
    `;
  }

  /**
   * Get history entries for a specific flow
   * Defense-in-depth: RLS via budget_access OR public_budget_users
   */
  async findByFlowId(
    pgUserId: string,
    flowId: string,
    budgetId: string,
  ): Promise<HistoryItem[]> {
    // Defense-in-depth: RLS via budget_access OR public_budget_users
    const result = await this.sqlClient`
      SELECT
        h.id,
        h.status as sts,
        h.created_at as dt,
        h.position as pos,
        h.due_date as due,
        h.pay_on_date as "payOn",
        h.name as nm,
        h.description as des,
        h.amount as amt,
        h.budgeted_amount as "bgtAmt",
        h.paid_date as pd,
        h.account_name as "actNm",
        h.category_name as "catNm",
        h.category_type as "catTyp"
      FROM history h
      WHERE h.flow_id = ${flowId}
        AND h.budget_id = ${budgetId}
        AND (
          -- User has access via budget_access (owned or shared)
          EXISTS (
            SELECT 1 FROM budget_access ba
            WHERE ba.budget_id = h.budget_id
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
          )
          OR
          -- User has access via public budget subscription
          EXISTS (
            SELECT 1 FROM budgets b
            INNER JOIN public_budget_users pbu ON b.id = pbu.budget_id
            WHERE b.id = h.budget_id
              AND pbu.user_id = ${pgUserId}::uuid
              AND b.access_type = ${ACCESS_TYPE.PUBLIC}
          )
        )
      ORDER BY h.created_at DESC
    `;

    return result.map((h) => ({
      id: h.id,
      sts: h.sts,
      dt: this.normalizeDateToNoonUTC(h.dt)!, // NOT NULL in schema
      flowId,
      pos: h.pos,
      due: this.normalizeDateToNoonUTC(h.due)!,
      ...(h.payOn && { payOn: this.normalizeDateToNoonUTC(h.payOn)! }),
      nm: h.nm,
      ...(h.des && { des: h.des }),
      amt: Number(h.amt),
      ...(h.pd && { pd: this.normalizeDateToNoonUTC(h.pd) }),
      ...(h.bgtAmt != null && { bgtAmt: Number(h.bgtAmt) }),
      ...(h.actNm && { actNm: h.actNm }),
      catId: '', // Not available in this query
      catTyp: h.catTyp,
      catNm: h.catNm,
      upd: (h as { created_at: Date }).created_at.toISOString(),
    }));
  }

  /**
   * Get resolved history for date range (for charts)
   * Defense-in-depth: RLS via budget_access OR public_budget_users
   */
  async getResolvedForDateRange(
    pgUserId: string,
    budgetId: string,
    startDate: Date,
    endDate: Date,
  ): Promise<HistoryItem[]> {
    // Defense-in-depth: RLS via budget_access OR public_budget_users
    const result = await this.sqlClient`
      SELECT
        h.id,
        h.created_at as dt,
        h.flow_id as "flowId",
        h.schedule_id as "schId",
        h.position as pos,
        h.due_date as due,
        h.pay_on_date as "payOn",
        h.name as nm,
        h.amount as amt,
        h.budgeted_amount as "bgtAmt",
        h.account_id as "actId",
        h.account_name as "actNm",
        h.category_id as "catId",
        h.category_type as "catTyp",
        h.category_name as "catNm",
        h.paid_date as pd,
        h.icon_name as icn,
        h.palette_index as "palIdx",
        h.category_parent_id as "catPar",
        h.schedule_hash as "schHash"
      FROM history h
      WHERE h.budget_id = ${budgetId}
        AND h.status = ${FlowEventStatus.Resolved}
        -- Use pay_on_date for filtering so resolved items appear where they were displayed on planner
        AND COALESCE(h.pay_on_date, h.due_date) >= ${startDate}::date
        AND COALESCE(h.pay_on_date, h.due_date) < ${endDate}::date
        AND (
          -- User has access via budget_access (owned or shared)
          EXISTS (
            SELECT 1 FROM budget_access ba
            WHERE ba.budget_id = h.budget_id
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
          )
          OR
          -- User has access via public budget subscription
          EXISTS (
            SELECT 1 FROM budgets b
            INNER JOIN public_budget_users pbu ON b.id = pbu.budget_id
            WHERE b.id = h.budget_id
              AND pbu.user_id = ${pgUserId}::uuid
              AND b.access_type = ${ACCESS_TYPE.PUBLIC}
          )
        )
      ORDER BY COALESCE(h.pay_on_date, h.due_date) ASC
    `;

    return result.map((h) => ({
      id: h.id,
      sts: FlowEventStatus.Resolved,
      dt: this.normalizeDateToNoonUTC(h.dt)!, // NOT NULL in schema
      flowId: h.flowId,
      schId: h.schId,
      pos: h.pos,
      due: this.normalizeDateToNoonUTC(h.due)!,
      ...(h.payOn && { payOn: this.normalizeDateToNoonUTC(h.payOn)! }),
      nm: h.nm,
      amt: Number(h.amt),
      ...(h.bgtAmt != null && { bgtAmt: Number(h.bgtAmt) }),
      ...(h.actId && { actId: h.actId }),
      ...(h.actNm && { actNm: h.actNm }),
      catId: h.catId,
      catTyp: h.catTyp,
      catNm: h.catNm,
      ...(h.pd && { pd: this.normalizeDateToNoonUTC(h.pd) }),
      ...(h.icn && { icn: h.icn }),
      ...(h.palIdx !== null && h.palIdx !== undefined && { palIdx: h.palIdx }),
      ...(h.catPar && { catPar: h.catPar }),
      ...(h.schHash && { schHash: h.schHash }),
      upd: (h.dt as Date).toISOString(), // dt is created_at, aliased in SELECT
    }));
  }

  /**
   * Get resolved and deleted history for a calendar year (for chart caching)
   * Filters by created_at (resolution/deletion timestamp) to match frontend year calculation.
   * Includes both Resolved ('R') and Deleted ('D') status items - both needed for chart display.
   * Defense-in-depth: RLS via budget_access OR public_budget_users
   *
   * @param pgUserId - PostgreSQL user ID for RLS
   * @param budgetId - Budget ID to filter by
   * @param year - Calendar year (e.g., 2025)
   * @returns Array of resolved and deleted history items for the year
   */
  async getResolvedForYear(
    pgUserId: string,
    budgetId: string,
    year: number,
  ): Promise<HistoryItem[]> {
    // Create year boundaries in UTC
    // Filter by pay_on_date (effective/displayed date) so items appear in the year
    // they were scheduled for, not when they were resolved. This ensures:
    // - Income resolved in Dec 2025 with payOn in Jan 2026 is in the 2026 cache
    // - Deleted income with payOn in 2026 is in 2026 cache (for proper exclusion)
    const yearStart = new Date(Date.UTC(year, 0, 1, 0, 0, 0));
    const yearEnd = new Date(Date.UTC(year + 1, 0, 1, 0, 0, 0));

    // Defense-in-depth: RLS via budget_access OR public_budget_users
    const result = await this.sqlClient`
      SELECT
        h.id,
        h.status as sts,
        h.created_at as cre,
        h.flow_id as "flowId",
        h.schedule_id as "schId",
        h.position as pos,
        h.due_date as due,
        h.pay_on_date as "payOn",
        h.name as nm,
        h.amount as amt,
        h.budgeted_amount as "bgtAmt",
        h.account_id as "actId",
        h.account_name as "actNm",
        h.category_id as "catId",
        h.category_type as "catTyp",
        h.category_name as "catNm",
        h.paid_date as pd,
        h.icon_name as icn,
        h.palette_index as "palIdx",
        h.category_parent_id as "catPar",
        h.schedule_hash as "schHash"
      FROM history h
      WHERE h.budget_id = ${budgetId}
        AND h.status IN (${FlowEventStatus.Resolved}, ${FlowEventStatus.Deleted})
        -- Filter by payOn (effective date) not created_at (resolution time)
        -- This ensures items appear in the year they were scheduled for
        AND COALESCE(h.pay_on_date, h.due_date) >= ${yearStart}
        AND COALESCE(h.pay_on_date, h.due_date) < ${yearEnd}
        AND (
          -- User has access via budget_access (owned or shared)
          EXISTS (
            SELECT 1 FROM budget_access ba
            WHERE ba.budget_id = h.budget_id
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
          )
          OR
          -- User has access via public budget subscription
          EXISTS (
            SELECT 1 FROM budgets b
            INNER JOIN public_budget_users pbu ON b.id = pbu.budget_id
            WHERE b.id = h.budget_id
              AND pbu.user_id = ${pgUserId}::uuid
              AND b.access_type = ${ACCESS_TYPE.PUBLIC}
          )
        )
      ORDER BY COALESCE(h.pay_on_date, h.due_date) ASC
    `;

    return result.map((h) => ({
      id: h.id,
      sts: h.sts as FlowEventStatus,
      cre: this.normalizeDateToNoonUTC(h.cre)!, // created_at - resolution/deletion timestamp
      dt: this.normalizeDateToNoonUTC(h.cre)!, // dt alias for backward compat
      ...(h.flowId && { flowId: h.flowId }),
      ...(h.schId && { schId: h.schId }),
      pos: h.pos,
      due: this.normalizeDateToNoonUTC(h.due)!,
      ...(h.payOn && { payOn: this.normalizeDateToNoonUTC(h.payOn)! }),
      nm: h.nm,
      amt: Number(h.amt),
      ...(h.bgtAmt != null && { bgtAmt: Number(h.bgtAmt) }),
      ...(h.actId && { actId: h.actId }),
      ...(h.actNm && { actNm: h.actNm }),
      catId: h.catId,
      catTyp: h.catTyp,
      catNm: h.catNm,
      ...(h.pd && { pd: this.normalizeDateToNoonUTC(h.pd) }),
      ...(h.icn && { icn: h.icn }),
      ...(h.palIdx !== null && h.palIdx !== undefined && { palIdx: h.palIdx }),
      ...(h.catPar && { catPar: h.catPar }),
      ...(h.schHash && { schHash: h.schHash }),
      upd: (h.cre as Date).toISOString(),
    }));
  }

  /**
   * Find a single history item by ID with full details
   * Used by HistoryViewModal to fetch complete data for display and undo
   * Defense-in-depth: RLS via budget_access OR public_budget_users
   */
  async findById(
    pgUserId: string,
    budgetId: string,
    historyId: string,
  ): Promise<HistoryItem | null> {
    // Defense-in-depth: RLS via budget_access OR public_budget_users
    const result = await this.sqlClient`
      SELECT
        h.id,
        h.status as sts,
        h.created_at as dt,
        h.budget_id as "bgtId",
        h.flow_id as "flowId",
        h.schedule_id as "schId",
        h.position as pos,
        h.due_date as due,
        h.pay_on_date as "payOn",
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
        h.icon_name as icn,
        h.palette_index as "palIdx",
        h.category_parent_id as "catPar",
        (h.category_type = 'I') as "isInc",
        (h.category_parent_id IS NOT NULL) as "isSub",
        h.schedule_hash as "schHash",
        h.account_hash as "actHash",
        h.category_hash as "catHash",
        h.transaction_hash as "txHsh",
        h.change_id,
        c.id as "chg_id",
        c.budget_id as "chg_budgetId",
        c.flow_id as "chg_flowId",
        c.position as "chg_pos",
        c.name as "chg_nm",
        c.description as "chg_des",
        c.amount as "chg_amt",
        c.pay_on_date as "chg_payOn",
        c.paid_date as "chg_pdOn",
        c.sort_order as "chg_sort"
      FROM history h
      LEFT JOIN flow_event_changes c ON h.change_id = c.id AND c.budget_id = ${budgetId}
      WHERE h.id = ${historyId}
        AND h.budget_id = ${budgetId}
        AND (
          -- User has access via budget_access (owned or shared)
          EXISTS (
            SELECT 1 FROM budget_access ba
            WHERE ba.budget_id = h.budget_id
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
          )
          OR
          -- User has access via public budget subscription
          EXISTS (
            SELECT 1 FROM budgets b
            INNER JOIN public_budget_users pbu ON b.id = pbu.budget_id
            WHERE b.id = h.budget_id
              AND pbu.user_id = ${pgUserId}::uuid
              AND b.access_type = ${ACCESS_TYPE.PUBLIC}
          )
        )
    `;

    if (result.length === 0) {
      return null;
    }

    const h = result[0];

    // Fetch transactions for this history item with RLS
    const transactions: HistoryTransactionRow[] = await this.sqlClient`
      SELECT
        t.history_id,
        t.flow_id,
        t.position,
        t.amount,
        t.date,
        t.description,
        t.source
      FROM transactions t
      INNER JOIN history hist ON t.history_id = hist.id
      WHERE t.budget_id = ${budgetId}
        AND t.history_id = ${historyId}
        AND t.in_history = true
        AND hist.budget_id = ${budgetId}
        AND (
          -- User has access via budget_access (owned or shared)
          EXISTS (
            SELECT 1 FROM budget_access ba
            WHERE ba.budget_id = hist.budget_id
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
          )
          OR
          -- User has access via public budget subscription
          EXISTS (
            SELECT 1 FROM budgets b
            INNER JOIN public_budget_users pbu ON b.id = pbu.budget_id
            WHERE b.id = hist.budget_id
              AND pbu.user_id = ${pgUserId}::uuid
              AND b.access_type = ${ACCESS_TYPE.PUBLIC}
          )
        )
      ORDER BY t.date ASC, t.position ASC
    `;

    // Build change object if a change record exists OR if there are
    // archived transactions on the history row. Bulk-resolve creates the
    // change record AFTER its initial changeMap snapshot, so the history
    // row it inserts has change_id = null even though transactions are
    // archived against it (AtomicOperations.bulkResolveTransactions
    // around the bulkCreateMinimal call). Without this fallback, the
    // undo dialog reads chg.txs.length === 0 for those rows and shows
    // the reverse-balance toggle — server-side the gate still prevents
    // double-counting, but the UI control is misleading. Mirrors the
    // list transformer's fallback at line ~488.
    const txs = transactions.map((t) => ({
      id: `${t.history_id}_${t.position}`,
      amount: Number(t.amount),
      date: this.normalizeDateToNoonUTC(t.date),
      description: t.description,
      source: t.source,
    }));
    const chg = h.chg_id
      ? {
          id: h.chg_id,
          nm: h.chg_nm,
          des: h.chg_des,
          amt: h.chg_amt != null ? Number(h.chg_amt) : undefined,
          payOn: this.normalizeDateToNoonUTC(h.chg_payOn),
          pdOn: this.normalizeDateToNoonUTC(h.chg_pdOn),
          sort: h.chg_sort,
          txs,
        }
      : txs.length > 0
        ? {
            // No change record but transactions exist — synthesize a
            // minimal chg whose only meaningful field is `txs`. Use the
            // history id as a placeholder change id (matches the list
            // transformer's pattern); the dialog only reads txs.
            id: h.id,
            txs,
          }
        : undefined;

    return {
      id: h.id,
      sts: h.sts,
      dt: this.normalizeDateToNoonUTC(h.dt)!,
      bgtId: h.bgtId,
      ...(h.flowId && { flowId: h.flowId }),
      ...(h.schId && { schId: h.schId }),
      pos: h.pos,
      due: this.normalizeDateToNoonUTC(h.due)!,
      ...(h.payOn && { payOn: this.normalizeDateToNoonUTC(h.payOn)! }),
      nm: h.nm,
      ...(h.des && { des: h.des }),
      amt: Number(h.amt),
      ...(h.bgtAmt != null && { bgtAmt: Number(h.bgtAmt) }),
      ...(h.pd && { pd: this.normalizeDateToNoonUTC(h.pd) }),
      ...(h.actId && { actId: h.actId }),
      ...(h.actNm && { actNm: h.actNm }),
      catId: h.catId,
      catTyp: h.catTyp,
      catNm: h.catNm,
      ...(h.icn && { icn: h.icn }),
      ...(h.palIdx !== null && h.palIdx !== undefined && { palIdx: h.palIdx }),
      ...(h.catPar && { catPar: h.catPar }),
      isInc: h.isInc,
      isSub: h.isSub,
      ...(h.schHash && { schHash: h.schHash }),
      ...(h.actHash && { actHash: h.actHash }),
      ...(h.catHash && { catHash: h.catHash }),
      ...(h.txHsh && { txHsh: h.txHsh }),
      ...(chg && { chg }),
      upd: (h.dt as Date).toISOString(),
    };
  }

  /**
   * Get count of history records for a budget
   * Used for checking history retention limits
   * Defense-in-depth: RLS via budget_access OR public_budget_users
   */
  async getHistoryCount(pgUserId: string, budgetId: string): Promise<number> {
    // Defense-in-depth: RLS via budget_access OR public_budget_users
    const result = await this.sqlClient`
      SELECT COUNT(*)::INTEGER as count
      FROM history h
      WHERE h.budget_id = ${budgetId}
        AND (
          -- User has access via budget_access (owned or shared)
          EXISTS (
            SELECT 1 FROM budget_access ba
            WHERE ba.budget_id = h.budget_id
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
          )
          OR
          -- User has access via public budget subscription
          EXISTS (
            SELECT 1 FROM budgets b
            INNER JOIN public_budget_users pbu ON b.id = pbu.budget_id
            WHERE b.id = h.budget_id
              AND pbu.user_id = ${pgUserId}::uuid
              AND b.access_type = ${ACCESS_TYPE.PUBLIC}
          )
        )
    `;
    return result[0]?.count || 0;
  }

  /**
   * Get the date range of history items for a budget.
   * Returns the earliest and latest pay_on_date (effective date) for resolved items.
   * Used for chart navigation to determine how far back the user can navigate.
   */
  async getHistoryDateRange(
    pgUserId: string,
    budgetId: string,
  ): Promise<{ earliestDate: Date | null; latestDate: Date | null }> {
    // Defense-in-depth: RLS via budget_access OR public_budget_users
    const result = await this.sqlClient`
      SELECT
        MIN(h.pay_on_date) as earliest_date,
        MAX(h.pay_on_date) as latest_date
      FROM history h
      WHERE h.budget_id = ${budgetId}
        AND h.status = 'R'
        AND (
          -- User has access via budget_access (owned or shared)
          EXISTS (
            SELECT 1 FROM budget_access ba
            WHERE ba.budget_id = h.budget_id
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
          )
          OR
          -- User has access via public budget subscription
          EXISTS (
            SELECT 1 FROM budgets b
            INNER JOIN public_budget_users pbu ON b.id = pbu.budget_id
            WHERE b.id = h.budget_id
              AND pbu.user_id = ${pgUserId}::uuid
              AND b.access_type = ${ACCESS_TYPE.PUBLIC}
          )
        )
    `;

    const row = result[0];
    return {
      earliestDate: row?.earliest_date ? new Date(row.earliest_date) : null,
      latestDate: row?.latest_date ? new Date(row.latest_date) : null,
    };
  }
}

// Export singleton instance

// Factory function to create repository with options
export function createHistoryRepository(
  options?: RepositoryOptions,
): HistoryRepository {
  return new HistoryRepository(options);
}
