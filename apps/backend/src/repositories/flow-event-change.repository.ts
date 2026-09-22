import { BaseRepository, RepositoryOptions } from './base.repository';
import { FlowEventChange } from '@my-eb-app/shared/types/budget-tracker';
import { ACCESS_TYPE } from '@my-eb-app/shared/schemas';
import { createFlowEventChangeEvent, BulkChangeEvent } from '../types/events';
import { VersionConflictError } from '../errors/version-conflict.error';
import { createAccountRepository } from './account.repository';
import type { ChangeWithFlowData } from '../services/history-builder.service';

/**
 * FlowEventChangeRepository - Backend repository for flow event change
 * operations (historically ItemEventChangeRepository; the old class/factory
 * names remain as deprecated aliases in `flow-event-change.repository.ts`).
 * Returns data in exact frontend format for compatibility.
 *
 * Item -> Flow rename status: the SSE event type renamed to 'flow-event' in
 * slice 5.2; migration 107 (slice 6.1) renamed the DB (`flow_event_changes`
 * table, `flow_id` column). The `itemId` WIRE field on the FlowEventChange
 * payload keeps its name (recorded accepted debt: it rides the shared
 * FlowEventChange type, not the DB) - the SELECT aliases
 * `c.flow_id as "itemId"` bridge the renamed column to that stable wire key.
 *
 * SECURITY MODEL:
 * Authorization is enforced at the route level via requireBudgetAccess middleware.
 * All queries operate on budget-scoped data (WHERE budget_id = ${budgetId}).
 *
 * row-security-ignore: All queries filter by budget_id parameter from authorized route context
 */
export class FlowEventChangeRepository extends BaseRepository<FlowEventChange> {
  constructor(options?: RepositoryOptions) {
    super(options);
  }

  /**
   * Type for database row with aliased columns from find queries
   * Used for type-safe transformation to frontend format
   */
  private AliasedChangeRow!: {
    id: string;
    budgetId: string;
    itemId: string;
    schId: string; // Schedule ID (positions are per-schedule)
    pos: number; // Schedule-local position
    nm: string | null;
    des: string | null;
    cat: string | null;
    act: string | null;
    sort: number | null;
    amt: string | number | null;
    sts: string | null;
    payOn: Date | null;
    pdOn: Date | null;
    version?: number;
    updated_at: Date;
  };

  /**
   * Transform database row (with aliased columns) to frontend format
   * Extracted from 4 duplicate implementations in find methods
   */
  private transformToFrontend(
    change: typeof this.AliasedChangeRow,
  ): FlowEventChange {
    return {
      id: change.id,
      budgetId: change.budgetId,
      itemId: change.itemId,
      schId: change.schId, // Schedule ID (positions are per-schedule)
      pos: change.pos,
      ...(change.nm !== null && change.nm !== undefined
        ? { nm: change.nm }
        : {}),
      ...(change.des !== null && change.des !== undefined
        ? { des: change.des }
        : {}),
      ...(change.cat !== null && change.cat !== undefined
        ? { cat: change.cat }
        : {}),
      ...(change.act !== null && change.act !== undefined
        ? { act: change.act }
        : {}),
      ...(change.sort != null ? { sort: Number(change.sort) } : {}),
      ...(change.amt != null ? { amt: Number(change.amt) } : {}),
      ...(change.sts !== null && change.sts !== undefined
        ? { sts: change.sts }
        : {}),
      ...(change.payOn != null
        ? { payOn: this.normalizeDateToNoonUTC(change.payOn) }
        : {}),
      ...(change.pdOn != null
        ? { pdOn: this.normalizeDateToNoonUTC(change.pdOn) }
        : {}),
      upd: change.updated_at.toISOString(),
      ver: change.version,
    } as FlowEventChange;
  }

  /**
   * Transform a transactions row to the frontend `txs` entry shape.
   * Extracted from the per-find duplicates. `receipt_id` maps to `rcptId`:
   * the event editor renders receipt-linked transactions read-only (edits
   * belong on the receipt) and `updateTransactions` refuses to touch them.
   */
  private mapTxRowToFrontend(
    row: object,
  ): NonNullable<FlowEventChange['txs']>[number] {
    // postgres.js untyped rows arrive as `Row`; one cast here beats a generic
    // annotation on every SELECT that feeds this mapper.
    const tx = row as {
      id: string;
      amount: number | string;
      date: Date | string;
      description?: string | null;
      receipt_id?: string | null;
      balance_deferred?: boolean | null;
      source?: string | null;
    };
    return {
      id: tx.id,
      amount: Number(tx.amount),
      date: this.normalizeDateToNoonUTC(tx.date)!,
      ...(tx.description !== null && tx.description !== undefined
        ? { description: tx.description }
        : {}),
      ...(tx.receipt_id ? { rcptId: tx.receipt_id } : {}),
      ...(tx.balance_deferred ? { def: true } : {}),
      ...(tx.source === 'bank-reconciled' ? { bnk: true } : {}),
    };
  }

  /**
   * Get all changes for a budget
   * Defense-in-depth: RLS via INNER JOIN budget_access
   */
  async findByBudgetId(
    pgUserId: string,
    budgetId: string,
    includeInHistory = false,
  ): Promise<FlowEventChange[]> {
    // Defense-in-depth: RLS via INNER JOIN budget_access
    const changes = includeInHistory
      ? await this.sqlClient`
          SELECT
            c.id,
            c.budget_id as "budgetId",
            c.flow_id as "itemId",
            c.schedule_id as "schId",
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
            c.in_history,
            c.version,
            c.updated_at
          FROM flow_event_changes c
          INNER JOIN budget_access ba ON ba.budget_id = c.budget_id
          WHERE c.budget_id = ${budgetId}
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
          ORDER BY c.schedule_id, c.position
        `
      : await this.sqlClient`
          SELECT
            c.id,
            c.budget_id as "budgetId",
            c.flow_id as "itemId",
            c.schedule_id as "schId",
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
            c.in_history,
            c.version,
            c.updated_at
          FROM flow_event_changes c
          INNER JOIN budget_access ba ON ba.budget_id = c.budget_id
          WHERE c.budget_id = ${budgetId}
            AND c.in_history = false
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
          ORDER BY c.schedule_id, c.position
        `;

    // Get transactions for all changes (join on schedule_id + position for schedule-level positions)
    const changeIds = changes.map((c) => c.id);
    // row-security-ignore: Called after route-level authorization verifies budget access
    const transactions =
      changeIds.length > 0
        ? // row-security-ignore: transactions scoped via INNER JOIN on budget-filtered flow_event_changes (changeIds)
          await this.sqlClient`
      SELECT
        t.id,
        c.id as change_id,
        t.amount,
        t.date,
        t.description,
        t.receipt_id, t.balance_deferred, t.source
      FROM transactions t
      INNER JOIN flow_event_changes c ON t.schedule_id = c.schedule_id AND t.position = c.position
      WHERE c.id = ANY(${changeIds})
        AND t.in_history = false
      ORDER BY t.date DESC
    `
        : [];

    // Group transactions by change
    const transactionsByChangeId = new Map();
    for (const tx of transactions) {
      if (!transactionsByChangeId.has(tx.change_id)) {
        transactionsByChangeId.set(tx.change_id, []);
      }
      transactionsByChangeId
        .get(tx.change_id)
        .push(this.mapTxRowToFrontend(tx));
    }

    // Transform to frontend format - cast needed because postgres.js doesn't infer column types from SQL
    const result = changes.map((change) => {
      const transformed = this.transformToFrontend(
        change as typeof this.AliasedChangeRow,
      );
      const txs = transactionsByChangeId.get(change.id);
      if (txs && txs.length > 0) {
        transformed.txs = txs;
      }
      return transformed;
    });

    this.emit('changes:loaded', { budgetId, changes: result });
    return result;
  }

  /**
   * Get all changes for a PUBLIC budget (access via public_budget_users).
   * Mirrors findByBudgetId, but RLS goes through access_type = PUBLIC plus a
   * public_budget_users join — public subscribers don't have a budget_access
   * row.
   */
  async findByPublicBudget(
    pgUserId: string,
    budgetId: string,
    includeInHistory = false,
  ): Promise<FlowEventChange[]> {
    const historyFilter = includeInHistory
      ? this.sqlClient``
      : this.sqlClient`AND c.in_history = false`;

    const changes = await this.sqlClient`
      SELECT
        c.id,
        c.budget_id as "budgetId",
        c.flow_id as "itemId",
        c.schedule_id as "schId",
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
        c.in_history,
        c.version,
        c.updated_at
      FROM flow_event_changes c
      INNER JOIN budgets b ON b.id = c.budget_id
      INNER JOIN public_budget_users pbu ON pbu.budget_id = c.budget_id
      WHERE c.budget_id = ${budgetId}
        ${historyFilter}
        AND b.access_type = ${ACCESS_TYPE.PUBLIC}
        AND pbu.user_id = ${pgUserId}::uuid
      ORDER BY c.schedule_id, c.position
    `;

    const changeIds = changes.map((c) => c.id);
    // row-security-ignore: transactions scoped via INNER JOIN on budget-filtered flow_event_changes (changeIds)
    const transactions =
      changeIds.length > 0
        ? await this.sqlClient`
      SELECT
        t.id,
        c.id as change_id,
        t.amount,
        t.date,
        t.description,
        t.receipt_id, t.balance_deferred, t.source
      FROM transactions t
      INNER JOIN flow_event_changes c ON t.schedule_id = c.schedule_id AND t.position = c.position
      WHERE c.id = ANY(${changeIds})
        AND t.in_history = false
      ORDER BY t.date DESC
    `
        : [];

    const transactionsByChangeId = new Map();
    for (const tx of transactions) {
      if (!transactionsByChangeId.has(tx.change_id)) {
        transactionsByChangeId.set(tx.change_id, []);
      }
      transactionsByChangeId
        .get(tx.change_id)
        .push(this.mapTxRowToFrontend(tx));
    }

    const result = changes.map((change) => {
      const transformed = this.transformToFrontend(
        change as typeof this.AliasedChangeRow,
      );
      const txs = transactionsByChangeId.get(change.id);
      if (txs && txs.length > 0) {
        transformed.txs = txs;
      }
      return transformed;
    });

    this.emit('changes:loaded', { budgetId, changes: result });
    return result;
  }

  /**
   * Get changes for a specific flow (across all its schedules)
   * Defense-in-depth: RLS via INNER JOIN budget_access
   */
  async findByFlowId(
    pgUserId: string,
    flowId: string,
    budgetId: string,
  ): Promise<FlowEventChange[]> {
    // Defense-in-depth: RLS via INNER JOIN budget_access
    const changes = await this.sqlClient`
      SELECT
        c.id,
        c.budget_id as "budgetId",
        c.flow_id as "itemId",
        c.schedule_id as "schId",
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
        c.version,
        c.updated_at
      FROM flow_event_changes c
      INNER JOIN budget_access ba ON ba.budget_id = c.budget_id
      WHERE c.flow_id = ${flowId}
        AND c.budget_id = ${budgetId}
        AND c.in_history = false
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
      ORDER BY c.schedule_id, c.position
    `;

    return changes.map((change) =>
      this.transformToFrontend(change as typeof this.AliasedChangeRow),
    );
  }

  /**
   * Get a change for a specific schedule position
   * Defense-in-depth: RLS via INNER JOIN budget_access
   * @param scheduleId - The schedule ID (positions are per-schedule)
   * @param position - The schedule-local position
   */
  async findBySchedulePosition(
    pgUserId: string,
    scheduleId: string,
    position: number,
    budgetId: string,
  ): Promise<FlowEventChange | null> {
    // Defense-in-depth: RLS via INNER JOIN budget_access
    const [change] = await this.sqlClient`
      SELECT
        c.id,
        c.budget_id as "budgetId",
        c.flow_id as "itemId",
        c.schedule_id as "schId",
        c.position as pos,
        c.name as nm,
        c.description as des,
        c.category_id as cat,
        c.account_id as act,
        c.transfer_to_account_id as xfr,
        c.sort_order as sort,
        c.amount as amt,
        c.status as sts,
        c.pay_on_date as "payOn",
        c.paid_date as "pdOn",
        c.version,
        c.updated_at
      FROM flow_event_changes c
      INNER JOIN budget_access ba ON ba.budget_id = c.budget_id
      WHERE c.schedule_id = ${scheduleId}
        AND c.position = ${position}
        AND c.budget_id = ${budgetId}
        AND c.in_history = false
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
    `;

    if (!change) return null;

    // Get transactions if any (join on schedule_id + position)
    // toctou-ignore: Read operation within authorized transaction
    // row-security-ignore: Called after route-level authorization verifies budget access
    const transactions = await this.sqlClient`
      SELECT
        t.id,
        t.amount,
        t.date,
        t.description,
        t.receipt_id, t.balance_deferred, t.source
      FROM transactions t
      WHERE t.schedule_id = ${change.schId}
        AND t.position = ${change.pos}
        AND t.in_history = false
      ORDER BY t.date DESC
    `;

    const result = this.transformToFrontend(
      change as typeof this.AliasedChangeRow,
    );

    if (transactions.length > 0) {
      result.txs = transactions.map((tx) => this.mapTxRowToFrontend(tx));
    }

    return result;
  }

  /**
   * Get a change for a specific flow position (DEPRECATED - use findBySchedulePosition)
   * Kept for backwards compatibility during migration
   * Defense-in-depth: RLS via INNER JOIN budget_access
   */
  async findByPosition(
    pgUserId: string,
    flowId: string,
    position: number,
    budgetId: string,
  ): Promise<FlowEventChange | null> {
    // Defense-in-depth: RLS via INNER JOIN budget_access
    const [change] = await this.sqlClient`
      SELECT
        c.id,
        c.budget_id as "budgetId",
        c.flow_id as "itemId",
        c.schedule_id as "schId",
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
        c.version,
        c.updated_at
      FROM flow_event_changes c
      INNER JOIN budget_access ba ON ba.budget_id = c.budget_id
      WHERE c.flow_id = ${flowId}
        AND c.position = ${position}
        AND c.budget_id = ${budgetId}
        AND c.in_history = false
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
    `;

    if (!change) return null;

    // Get transactions if any (join on schedule_id + position)
    // toctou-ignore: Read operation within authorized transaction
    // row-security-ignore: Called after route-level authorization verifies budget access
    const transactions = await this.sqlClient`
      SELECT
        t.id,
        t.amount,
        t.date,
        t.description,
        t.receipt_id, t.balance_deferred, t.source
      FROM transactions t
      WHERE t.schedule_id = ${change.schId}
        AND t.position = ${change.pos}
        AND t.in_history = false
      ORDER BY t.date DESC
    `;

    const result = this.transformToFrontend(
      change as typeof this.AliasedChangeRow,
    );

    if (transactions.length > 0) {
      result.txs = transactions.map((tx) => this.mapTxRowToFrontend(tx));
    }

    return result;
  }

  /**
   * Find multiple changes by schedule ID and position pairs
   * Used for SSE events when tracking flows have transactions added
   * Defense-in-depth: RLS via INNER JOIN budget_access
   */
  async findBySchedulePositions(
    pgUserId: string,
    budgetId: string,
    schedulePositions: Array<{ scheduleId: string; position: number }>,
  ): Promise<FlowEventChange[]> {
    if (schedulePositions.length === 0) return [];

    // Build arrays for the query
    const scheduleIds = schedulePositions.map((sp) => sp.scheduleId);
    const positions = schedulePositions.map((sp) => sp.position);

    // Defense-in-depth: RLS via INNER JOIN budget_access
    // toctou-ignore: Read-only query; no mutation follows
    const changes = await this.sqlClient`
      SELECT
        c.id,
        c.budget_id as "budgetId",
        c.flow_id as "itemId",
        c.schedule_id as "schId",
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
        c.version,
        c.updated_at
      FROM flow_event_changes c
      INNER JOIN budget_access ba ON ba.budget_id = c.budget_id
      WHERE c.budget_id = ${budgetId}
        AND c.in_history = false
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM unnest(${scheduleIds}::uuid[], ${positions}::int[]) AS t(schedule_id, position)
          WHERE t.schedule_id = c.schedule_id AND t.position = c.position
        )
    `;

    if (changes.length === 0) return [];

    // Get transactions for all changes (by schedule_id + position)
    const changeScheduleIds = changes.map((c) => c.schId);
    const changePositions = changes.map((c) => c.pos);

    // toctou-ignore: Read operation within authorized transaction
    // row-security-ignore: Called after route-level authorization verifies budget access
    const transactions = await this.sqlClient`
      SELECT
        t.id,
        t.schedule_id,
        t.position,
        t.amount,
        t.date,
        t.description,
        t.receipt_id, t.balance_deferred, t.source
      FROM transactions t
      WHERE t.in_history = false
        AND EXISTS (
          SELECT 1 FROM unnest(${changeScheduleIds}::uuid[], ${changePositions}::int[]) AS t2(schedule_id, position)
          WHERE t2.schedule_id = t.schedule_id AND t2.position = t.position
        )
      ORDER BY t.date DESC
    `;

    // Group transactions by schedule_id|position
    type TransactionRow = (typeof transactions)[number];
    const transactionsByKey = new Map<string, TransactionRow[]>();
    for (const tx of transactions) {
      const key = `${tx.schedule_id}|${tx.position}`;
      if (!transactionsByKey.has(key)) {
        transactionsByKey.set(key, []);
      }
      transactionsByKey.get(key)!.push(tx);
    }

    // Transform to frontend format
    return changes.map((change) => {
      const key = `${change.schId}|${change.pos}`;
      const txs = transactionsByKey.get(key) || [];
      const result = this.transformToFrontend(
        change as typeof this.AliasedChangeRow,
      );

      if (txs.length > 0) {
        result.txs = txs.map((tx) => this.mapTxRowToFrontend(tx));
      }

      return result;
    });
  }

  /**
   * Find multiple changes by flow ID and position pairs (DEPRECATED - use findBySchedulePositions)
   * Kept for backwards compatibility during migration
   * Defense-in-depth: RLS via INNER JOIN budget_access
   */
  async findByFlowPositions(
    pgUserId: string,
    budgetId: string,
    flowPositions: Array<{ flowId: string; position: number }>,
  ): Promise<FlowEventChange[]> {
    if (flowPositions.length === 0) return [];

    // Build arrays for the query
    const flowIds = flowPositions.map((ip) => ip.flowId);
    const positions = flowPositions.map((ip) => ip.position);

    // Defense-in-depth: RLS via INNER JOIN budget_access
    // toctou-ignore: Read-only query; no mutation follows
    const changes = await this.sqlClient`
      SELECT
        c.id,
        c.budget_id as "budgetId",
        c.flow_id as "itemId",
        c.schedule_id as "schId",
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
        c.version,
        c.updated_at
      FROM flow_event_changes c
      INNER JOIN budget_access ba ON ba.budget_id = c.budget_id
      WHERE c.budget_id = ${budgetId}
        AND c.in_history = false
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM unnest(${flowIds}::uuid[], ${positions}::int[]) AS t(flow_id, position)
          WHERE t.flow_id = c.flow_id AND t.position = c.position
        )
    `;

    if (changes.length === 0) return [];

    // Get transactions for all changes (by schedule_id + position)
    const changeScheduleIds = changes.map((c) => c.schId);
    const changePositions = changes.map((c) => c.pos);

    // toctou-ignore: Read operation within authorized transaction
    // row-security-ignore: Called after route-level authorization verifies budget access
    const transactions = await this.sqlClient`
      SELECT
        t.id,
        t.schedule_id,
        t.position,
        t.amount,
        t.date,
        t.description,
        t.receipt_id, t.balance_deferred, t.source
      FROM transactions t
      WHERE t.in_history = false
        AND EXISTS (
          SELECT 1 FROM unnest(${changeScheduleIds}::uuid[], ${changePositions}::int[]) AS t2(schedule_id, position)
          WHERE t2.schedule_id = t.schedule_id AND t2.position = t.position
        )
      ORDER BY t.date DESC
    `;

    // Group transactions by schedule_id|position
    type TransactionRow = (typeof transactions)[number];
    const transactionsByKey = new Map<string, TransactionRow[]>();
    for (const tx of transactions) {
      const key = `${tx.schedule_id}|${tx.position}`;
      if (!transactionsByKey.has(key)) {
        transactionsByKey.set(key, []);
      }
      transactionsByKey.get(key)!.push(tx);
    }

    // Transform to frontend format
    return changes.map((change) => {
      const key = `${change.schId}|${change.pos}`;
      const txs = transactionsByKey.get(key) || [];
      const result = this.transformToFrontend(
        change as typeof this.AliasedChangeRow,
      );

      if (txs.length > 0) {
        result.txs = txs.map((tx) => this.mapTxRowToFrontend(tx));
      }

      return result;
    });
  }

  /**
   * Create or update a change atomically using ON CONFLICT
   * @param pgUserId - PostgreSQL user ID (NOT used for SSE - firebaseUid from options is used)
   * @param change - Must include schId (schedule ID) since positions are per-schedule
   */
  async upsert(
    pgUserId: string,
    change: Omit<FlowEventChange, 'id'> & { id?: string },
    suppressEvent = false,
  ): Promise<FlowEventChange> {
    if (!change.schId) {
      throw new Error(
        'schId (schedule ID) is required for upsert - positions are per-schedule',
      );
    }

    // Extract version for optimistic locking (if provided)
    const expectedVersion = change.ver;

    try {
      // Wrap version check + upsert in a transaction so FOR UPDATE lock is held
      // until the INSERT...ON CONFLICT completes (prevents TOCTOU race)
      const { transformed, existingTransactions } =
        await this.executeInTransaction(async () => {
          // Check for version conflict on update (not insert)
          if (expectedVersion !== undefined) {
            const [existing] = await this.sqlClient<
              Array<{ id: string; version: number }>
            >`
            SELECT c.id, c.version FROM flow_event_changes c
            INNER JOIN budget_access ba ON ba.budget_id = c.budget_id
            WHERE c.schedule_id = ${change.schId}
              AND c.position = ${change.pos}
              AND c.budget_id = ${change.budgetId}
              AND c.in_history = false
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
              AND ba.permission IN ('edit', 'owner')
            FOR UPDATE OF c
          `;
            if (existing && existing.version !== expectedVersion) {
              const currentChange = await this.findBySchedulePosition(
                pgUserId,
                change.schId,
                change.pos,
                change.budgetId,
              );
              throw new VersionConflictError(
                'Flow event change was modified by another user. Please refresh and try again.',
                existing.version,
                currentChange,
              );
            }
          }

          // Use atomic INSERT...ON CONFLICT to prevent race conditions
          // Unique constraint is now on (schedule_id, position, in_history, budget_id)
          // Defense-in-depth: RLS check embedded in INSERT via WHERE EXISTS
          // toctou-ignore: INSERT...SELECT is atomic; EXISTS check embedded in same statement
          const [result] = await this.sqlClient`
          INSERT INTO flow_event_changes (
            budget_id,
            flow_id,
            schedule_id,
            position,
            name,
            description,
            category_id,
            account_id,
            transfer_to_account_id,
            sort_order,
            amount,
            status,
            pay_on_date,
            paid_date,
            in_history
          )
          SELECT
            ${change.budgetId},
            ${change.itemId},
            ${change.schId},
            ${change.pos},
            ${change.nm ?? null},
            ${change.des ?? null},
            ${change.cat ?? null},
            ${change.act ?? null},
            ${change.xfr ?? null},
            ${change.sort ?? null},
            ${change.amt ?? null},
            ${change.sts ?? null},
            ${change.payOn ?? null},
            ${change.pdOn ?? null},
            false
          WHERE EXISTS (
            SELECT 1 FROM budget_access ba
            WHERE ba.budget_id = ${change.budgetId}::uuid
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
              AND ba.permission IN ('edit', 'owner')
          )
          ON CONFLICT (schedule_id, position, in_history, budget_id) DO UPDATE SET
            name = EXCLUDED.name,
            description = EXCLUDED.description,
            category_id = EXCLUDED.category_id,
            account_id = EXCLUDED.account_id,
            transfer_to_account_id = EXCLUDED.transfer_to_account_id,
            sort_order = EXCLUDED.sort_order,
            amount = EXCLUDED.amount,
            status = EXCLUDED.status,
            pay_on_date = EXCLUDED.pay_on_date,
            paid_date = EXCLUDED.paid_date,
            updated_at = NOW()
          RETURNING *
        `;

          if (!result) {
            throw new Error(
              'Access denied: insufficient permission to create/update flow event change',
            );
          }

          const txformed = {
            id: result.id,
            budgetId: result.budget_id,
            itemId: result.flow_id,
            schId: result.schedule_id,
            pos: result.position,
            ...(result.name !== null && result.name !== undefined
              ? { nm: result.name }
              : {}),
            ...(result.description !== null && result.description !== undefined
              ? { des: result.description }
              : {}),
            ...(result.category_id !== null && result.category_id !== undefined
              ? { cat: result.category_id }
              : {}),
            ...(result.account_id !== null && result.account_id !== undefined
              ? { act: result.account_id }
              : {}),
            ...(result.transfer_to_account_id !== null &&
            result.transfer_to_account_id !== undefined
              ? { xfr: result.transfer_to_account_id }
              : {}),
            ...(result.sort_order != null
              ? { sort: Number(result.sort_order) }
              : {}),
            ...(result.amount != null ? { amt: Number(result.amount) } : {}),
            ...(result.status !== null && result.status !== undefined
              ? { sts: result.status }
              : {}),
            ...(result.pay_on_date != null
              ? { payOn: this.normalizeDateToNoonUTC(result.pay_on_date) }
              : {}),
            ...(result.paid_date != null
              ? { pdOn: this.normalizeDateToNoonUTC(result.paid_date) }
              : {}),
            upd: result.updated_at.toISOString(),
            ver: result.version,
          } as FlowEventChange;

          // Fetch existing transactions to include in SSE event (by schedule_id + position)
          // This ensures SSE events contain complete data and don't cause txs to disappear
          // toctou-ignore: Read operation within authorized transaction
          // row-security-ignore: Called after route-level authorization verifies budget access
          const txRows = await this.sqlClient<
            Array<{
              id: string;
              amount: number;
              date: string;
              description?: string;
              receipt_id?: string | null;
            }>
          >`
          SELECT t.id, t.amount, t.date, t.description, t.receipt_id, t.balance_deferred, t.source
          FROM transactions t
          WHERE t.schedule_id = ${change.schId}
            AND t.position = ${change.pos}
            AND t.in_history = false
          ORDER BY t.date DESC
        `;

          return { transformed: txformed, existingTransactions: txRows };
        });

      if (existingTransactions.length > 0) {
        transformed.txs = existingTransactions.map((tx) =>
          this.mapTxRowToFrontend(tx),
        );
      }

      this.emit('change:updated', transformed);

      // Publish event (unless suppressed - caller will publish after adding
      // transactions). Recipient lookup lives inside the guard: it costs 2 DB
      // round-trips and is wasted when the event is suppressed (B-M4).
      if (!suppressEvent) {
        const sharedUsers = await this.getBudgetUserIds(
          pgUserId,
          change.budgetId,
        );
        if (!this.firebaseUid) {
          throw new Error(
            '[FLOW-EVENT UPSERT] Missing firebaseUid in repository options. SSE events require Firebase UID.',
          );
        }
        await this.publishEvent(
          createFlowEventChangeEvent(
            'updated',
            transformed.id,
            change.budgetId,
            change.itemId,
            transformed,
            this.firebaseUid,
            sharedUsers,
            this.correlationId,
          ),
        );
      }

      return transformed;
    } catch (error) {
      console.error('SQL Error in upsert:', error);
      console.error('Change data:', change);
      throw error;
    }
  }

  /**
   * Upsert a change and replace its transactions in ONE transaction (B-M4).
   *
   * The routes previously ran upsert (transaction #1, commit) and then
   * updateTransactions (transaction #2), paying double BEGIN/COMMIT and
   * exposing a window where the change existed without its transactions.
   * Both inner methods use executeInTransaction, which joins this outer
   * transaction instead of opening their own; their SSE events queue and
   * flush together after the single commit.
   */
  async upsertWithTransactions(
    pgUserId: string,
    change: Omit<FlowEventChange, 'id'> & { id?: string },
    transactions: Array<{
      id?: string;
      date: string;
      description: string;
      amount: number;
      hash?: string;
    }>,
  ): Promise<FlowEventChange> {
    return this.executeInTransaction(async () => {
      // suppressEvent: updateTransactions publishes the complete event
      // (change + transactions) itself.
      const transformed = await this.upsert(pgUserId, change, true);
      await this.updateTransactions(
        pgUserId,
        transformed.id,
        change.budgetId,
        change.itemId,
        transactions,
      );
      return transformed;
    });
  }

  /**
   * Find change by ID
   * Defense-in-depth: RLS via INNER JOIN budget_access
   */
  async findById(
    pgUserId: string,
    changeId: string,
    budgetId: string,
  ): Promise<FlowEventChange | null> {
    // Defense-in-depth: RLS via INNER JOIN budget_access
    const [change] = await this.sqlClient`
      SELECT
        c.id,
        c.budget_id,
        c.flow_id,
        c.schedule_id,
        c.position,
        c.name,
        c.description,
        c.category_id,
        c.account_id,
        c.sort_order,
        c.amount,
        c.status,
        c.pay_on_date,
        c.paid_date,
        c.version,
        c.updated_at
      FROM flow_event_changes c
      INNER JOIN budget_access ba ON ba.budget_id = c.budget_id
      WHERE c.id = ${changeId}
        AND c.budget_id = ${budgetId}
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
    `;

    if (!change) return null;

    // Get transactions if any (join on schedule_id + position)
    // toctou-ignore: Read operation within authorized transaction
    // row-security-ignore: Called after route-level authorization verifies budget access
    const transactions = await this.sqlClient`
      SELECT
        t.id,
        t.amount,
        t.date,
        t.description,
        t.receipt_id, t.balance_deferred, t.source
      FROM transactions t
      WHERE t.schedule_id = ${change.schedule_id}
        AND t.position = ${change.position}
        AND t.in_history = false
      ORDER BY t.date DESC
    `;

    const result = {
      id: change.id,
      budgetId: change.budget_id,
      itemId: change.flow_id,
      schId: change.schedule_id,
      pos: change.position,
      ...(change.name !== null && change.name !== undefined
        ? { nm: change.name }
        : {}),
      ...(change.description !== null && change.description !== undefined
        ? { des: change.description }
        : {}),
      ...(change.category_id !== null && change.category_id !== undefined
        ? { cat: change.category_id }
        : {}),
      ...(change.account_id !== null && change.account_id !== undefined
        ? { act: change.account_id }
        : {}),
      ...(change.sort_order != null ? { sort: Number(change.sort_order) } : {}),
      ...(change.amount != null ? { amt: Number(change.amount) } : {}),
      ...(change.status !== null && change.status !== undefined
        ? { sts: change.status }
        : {}),
      ...(change.pay_on_date != null
        ? { payOn: this.normalizeDateToNoonUTC(change.pay_on_date) }
        : {}),
      ...(change.paid_date != null
        ? { pdOn: this.normalizeDateToNoonUTC(change.paid_date) }
        : {}),
      upd: change.updated_at.toISOString(),
      ver: change.version,
    } as FlowEventChange;

    if (transactions.length > 0) {
      result.txs = transactions.map((tx) => this.mapTxRowToFrontend(tx));
    }

    return result;
  }

  /**
   * Delete a change
   * Defense-in-depth: RLS via EXISTS budget_access check
   * @param pgUserId - PostgreSQL user ID (NOT used for SSE - firebaseUid from options is used)
   */
  async delete(
    pgUserId: string,
    budgetId: string,
    changeId: string,
  ): Promise<void> {
    // Get change details before deletion (now with RLS)
    const change = await this.findById(pgUserId, changeId, budgetId);
    if (!change) return;

    // Defense-in-depth: RLS check embedded in WHERE clause
    // toctou-ignore: findById is for SSE event data; DELETE with atomic EXISTS is the security boundary
    await this.sqlClient`
      DELETE FROM flow_event_changes iec
      WHERE iec.id = ${changeId}
        AND iec.budget_id = ${budgetId}
        AND EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = iec.budget_id
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
            AND ba.permission IN ('edit', 'owner')
        )
    `;

    this.emit('change:deleted', { changeId });

    // Get shared users for SSE event distribution
    const sharedUsers = await this.getBudgetUserIds(pgUserId, budgetId);

    // Publish event
    if (!this.firebaseUid) {
      throw new Error(
        '[FLOW-EVENT DELETE] Missing firebaseUid in repository options. SSE events require Firebase UID.',
      );
    }
    await this.publishEvent(
      createFlowEventChangeEvent(
        'deleted',
        changeId,
        change.budgetId,
        change.itemId,
        {} as FlowEventChange, // Empty data for deletion
        this.firebaseUid,
        sharedUsers,
        this.correlationId,
      ),
    );
  }

  /**
   * Delete changes for a flow position
   * Defense-in-depth: RLS via EXISTS budget_access check
   * @param pgUserId - PostgreSQL user ID (NOT used for SSE - firebaseUid from options is used)
   */
  async deleteByPosition(
    pgUserId: string,
    budgetId: string,
    flowId: string,
    position: number,
  ): Promise<void> {
    // Get change details before deletion (now with RLS)
    const change = await this.findByPosition(
      pgUserId,
      flowId,
      position,
      budgetId,
    );
    if (!change) return;

    // Defense-in-depth: RLS check embedded in WHERE clause
    // toctou-ignore: findByPosition is for SSE event data; DELETE with atomic EXISTS is the security boundary
    await this.sqlClient`
      DELETE FROM flow_event_changes iec
      WHERE iec.flow_id = ${flowId}
        AND iec.position = ${position}
        AND iec.budget_id = ${budgetId}
        AND EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = iec.budget_id
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
            AND ba.permission IN ('edit', 'owner')
        )
    `;

    this.emit('change:deleted', { flowId, position });

    // Get shared users for SSE event distribution
    const sharedUsers = await this.getBudgetUserIds(pgUserId, budgetId);

    // Publish event
    if (!this.firebaseUid) {
      throw new Error(
        '[FLOW-EVENT DELETE-BY-POSITION] Missing firebaseUid in repository options. SSE events require Firebase UID.',
      );
    }
    await this.publishEvent(
      createFlowEventChangeEvent(
        'deleted',
        change.id,
        budgetId,
        flowId,
        {} as FlowEventChange, // Empty data for deletion
        this.firebaseUid,
        sharedUsers,
        this.correlationId,
      ),
    );
  }

  /**
   * Add a transaction to a change
   * Defense-in-depth: RLS via EXISTS budget_access check
   * @param pgUserId - PostgreSQL user ID for RLS verification (NOT Firebase UID)
   */
  async addTransaction(
    pgUserId: string,
    changeId: string,
    budgetId: string,
    transaction: {
      amount: number;
      date: Date;
      description?: string;
    },
  ): Promise<void> {
    // Get change to find schedule_id and position (now with RLS)
    const change = await this.findById(pgUserId, changeId, budgetId);
    if (!change) throw new Error('Change not found or access denied');

    // Defense-in-depth: RLS check embedded in INSERT via WHERE EXISTS
    // toctou-ignore: findById provides required schId/pos values; INSERT with atomic EXISTS is the security boundary
    const inserted = await this.sqlClient<Array<{ id: string }>>`
      INSERT INTO transactions (
        budget_id,
        flow_id,
        schedule_id,
        position,
        amount,
        date,
        description,
        source
      )
      SELECT
        ${budgetId},
        ${change.itemId},
        ${change.schId},
        ${change.pos},
        ${transaction.amount},
        ${transaction.date},
        ${transaction.description || null},
        'manual'
      WHERE EXISTS (
        SELECT 1 FROM budget_access ba
        WHERE ba.budget_id = ${budgetId}::uuid
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
          AND ba.permission IN ('edit', 'owner')
      )
      RETURNING id
    `;

    // Apply balance impact for the new transaction immediately. Sign comes
    // from the linked flow category type (income +, expense -, transfer
    // source -/dest +). Also publishes an account-update SSE for every
    // account whose balance changed so the frontend's currentAccounts
    // reflects the new balance — without this, the planner's running-
    // balance projection (Remaining-Budget model) reads a stale
    // account.bal and the UI shows the wrong delta.
    if (inserted.length > 0) {
      await this.applyBalanceImpactAndBroadcast(pgUserId, budgetId, [
        { flowId: change.itemId, amount: Math.abs(transaction.amount) },
      ]);
    }

    this.emit('transaction:added', { changeId, transaction });
  }

  /**
   * Apply per-account balance impact for transactions inserted/updated/
   * deleted via this repository, and broadcast an account-update SSE for
   * every affected account.
   *
   * Why an SSE here:
   *   `applyTransactionBalanceImpact` updates `accounts.balance` in the
   *   database. Without an explicit account-update event, the frontend's
   *   `currentAccounts` keeps the pre-update value until the next refetch,
   *   and `calculateFlowRunningTotals` projects against a stale balance.
   *
   * `items[].amount` is signed: positive means "transaction added — apply
   * impact"; negative means "transaction removed — reverse impact".
   *
   * Bulk-resolve does NOT use this helper — it batches accounts into the
   * single composite SSE event it publishes after its per-event loop, so
   * a multi-event resolve produces exactly one SSE.
   */
  private async applyBalanceImpactAndBroadcast(
    pgUserId: string,
    budgetId: string,
    flows: Array<{ flowId: string; amount: number }>,
  ): Promise<void> {
    // Share this repository's transaction + SSE context with the account repo so
    // its balance UPDATE joins this transaction and its account-update events queue
    // into the same post-commit flush (firebaseUid for routing, correlationId for
    // the own-action toast filter).
    const accountRepository = createAccountRepository({
      transactionClient: this.transactionClient,
      eventQueue: this.eventQueue,
      correlationId: this.correlationId,
      firebaseUid: this.firebaseUid,
    });
    const impact = await accountRepository.applyTransactionBalanceImpact(
      pgUserId,
      budgetId,
      flows,
    );
    // Slice 7b-3 / D9: broadcast the per-account before/after through the shared
    // broadcaster, tagged 'transaction' (a manual single-transaction edit). No-op
    // when nothing moved a balance.
    await accountRepository.broadcastBalanceChanges(
      pgUserId,
      budgetId,
      impact.balanceChanges,
      'transaction',
    );
  }

  /**
   * Update transactions for a change and update flow hash registry
   * Uses normalized database structure - transactions in separate table
   * @param pgUserId - PostgreSQL user ID (NOT used for SSE - firebaseUid from options is used)
   */
  async updateTransactions(
    pgUserId: string,
    changeId: string,
    budgetId: string,
    flowId: string,
    transactions: Array<{
      id?: string;
      date: string;
      description: string;
      amount: number;
      hash?: string;
    }>,
  ): Promise<void> {
    await this.executeInTransaction(async () => {
      // Lock and fetch change inside transaction to prevent TOCTOU race condition
      // Defense-in-depth: RLS check embedded in SELECT FOR UPDATE
      const [changeRow] = await this.sqlClient<
        Array<{
          id: string;
          flow_id: string;
          schedule_id: string;
          position: number;
        }>
      >`
        SELECT iec.id, iec.flow_id, iec.schedule_id, iec.position
        FROM flow_event_changes iec
        INNER JOIN budget_access ba ON ba.budget_id = iec.budget_id
        WHERE iec.id = ${changeId}
          AND iec.budget_id = ${budgetId}
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
          AND ba.permission IN ('edit', 'owner')
        FOR UPDATE OF iec
      `;
      if (!changeRow) throw new Error('Change not found or access denied');

      // Diff-based update: fetch the current rows in full, then partition
      // the incoming array into INSERT / UPDATE / DELETE groups by id.
      // Rows whose id matches an existing UUID and whose fields are
      // unchanged are left alone — preserving their UUIDs across saves so
      // unrelated field edits (nm, sts, sort, payOn) don't churn tx IDs.
      // row-security-ignore: Called after route-level authorization verifies budget access
      const allRows = await this.sqlClient<
        Array<{
          id: string;
          amount: string;
          date: Date;
          description: string | null;
          hash: string | null;
          receipt_id: string | null;
        }>
      >`
        SELECT id, amount, date, description, hash, receipt_id
        FROM transactions
        WHERE schedule_id = ${changeRow.schedule_id}
          AND position = ${changeRow.position}
          AND in_history = false
      `;

      // Receipt-posted rows are READ-ONLY here: their amounts come from the
      // receipt's lines (edits belong on the receipt; re-confirm re-posts),
      // so the event-save diff never updates or deletes them and their
      // amounts stay out of both balance sums. An incoming row claiming a
      // protected id is dropped; an omitted protected row is retained.
      const protectedRows = allRows.filter((r) => r.receipt_id !== null);
      const protectedIds = new Set(protectedRows.map((r) => r.id));
      const existingRows = allRows.filter((r) => r.receipt_id === null);
      const editableIncoming = transactions.filter(
        (t) => !t.id || !protectedIds.has(t.id),
      );

      const existingById = new Map<string, (typeof existingRows)[0]>();
      for (const r of existingRows) existingById.set(r.id, r);

      const sameDate = (a: Date | string, b: Date | string): boolean => {
        const aIso =
          a instanceof Date ? a.toISOString() : new Date(a).toISOString();
        const bIso =
          b instanceof Date ? b.toISOString() : new Date(b).toISOString();
        return aIso.split('T')[0] === bIso.split('T')[0];
      };

      const claimedIds = new Set<string>();
      const rowsToInsert: typeof transactions = [];
      const rowsToUpdate: Array<{
        id: string;
        amount: number;
        date: string;
        description: string;
      }> = [];

      for (const t of editableIncoming) {
        const existing = t.id ? existingById.get(t.id) : undefined;
        if (existing) {
          claimedIds.add(existing.id);
          const unchanged =
            Number(existing.amount) === Number(t.amount) &&
            sameDate(existing.date, t.date) &&
            (existing.description ?? '') === (t.description ?? '');
          if (!unchanged) {
            rowsToUpdate.push({
              id: existing.id,
              amount: t.amount,
              date: t.date,
              description: t.description,
            });
          }
        } else {
          // Either no id, a temp id (e.g., "tx_..." from the modal), or a
          // UUID that no longer exists in DB — all treated as new inserts.
          // The DB generates the real UUID; the frontend reconciles via SSE.
          rowsToInsert.push(t);
        }
      }

      const idsToDelete = existingRows
        .map((r) => r.id)
        .filter((id) => !claimedIds.has(id));

      const oldSumAbs = existingRows.reduce(
        (s, r) => s + Math.abs(Number(r.amount)),
        0,
      );
      const newSumAbs = editableIncoming.reduce(
        (s, t) => s + Math.abs(Number(t.amount)),
        0,
      );

      if (idsToDelete.length > 0) {
        // row-security-ignore: Called after route-level authorization verifies budget access
        await this.sqlClient`
          DELETE FROM transactions
          WHERE id = ANY(${idsToDelete}::uuid[])
            AND schedule_id = ${changeRow.schedule_id}
            AND position = ${changeRow.position}
            AND in_history = false
            AND receipt_id IS NULL
        `;
      }

      if (rowsToInsert.length > 0) {
        // Set source based on whether transaction has a hash (bank-reconciled) or not (manual).
        // The hash is stored ON the row: the row is the durable ledger the
        // registry (and any undo restore) is derived from.
        // row-security-ignore: Called after route-level authorization verifies budget access
        await this.sqlClient`
          INSERT INTO transactions ${this.sqlClient(
            rowsToInsert.map((t) => ({
              budget_id: budgetId,
              flow_id: changeRow.flow_id,
              schedule_id: changeRow.schedule_id,
              position: changeRow.position,
              amount: t.amount,
              date: t.date,
              description: t.description || null,
              hash: t.hash || null,
              source: t.hash ? 'bank-reconciled' : 'manual',
            })),
          )}
        `;
      }

      for (const row of rowsToUpdate) {
        // row-security-ignore: Called after route-level authorization verifies budget access
        // toctou-ignore: schedule_id+position scope set by the parent change record (locked above)
        await this.sqlClient`
          UPDATE transactions
          SET amount = ${row.amount},
              date = ${row.date},
              description = ${row.description || null}
          WHERE id = ${row.id}
            AND schedule_id = ${changeRow.schedule_id}
            AND position = ${changeRow.position}
            AND in_history = false
            AND receipt_id IS NULL
        `;
      }

      // Apply the net balance delta (newSumAbs - oldSumAbs) using the
      // category-derived sign and broadcast an account-update SSE for every
      // account whose balance changed. If the net is zero this is a no-op
      // (e.g., the user only re-saved without modifying tx amounts).
      const balanceDelta = newSumAbs - oldSumAbs;
      if (balanceDelta !== 0) {
        await this.applyBalanceImpactAndBroadcast(pgUserId, budgetId, [
          { flowId: changeRow.flow_id, amount: balanceDelta },
        ]);
      }

      // ROW-SCOPED registry maintenance: the registry (transaction_hashes) is
      // a derived index over the transaction rows, so this save removes
      // exactly the hashes of the rows it deleted (read off those rows) and
      // adds exactly the hashes of the rows it inserted. The previous
      // flow-wide diff (all registry hashes for the flow vs this ONE event's
      // incoming array) silently dropped guards belonging to the flow OTHER
      // events and to receipt postings, letting the bank feed re-match the
      // same bank transaction twice and a receipt re-confirm double-post.
      const deletedIdSet = new Set(idsToDelete);
      const hashesToRemove = [
        ...new Set(
          existingRows
            .filter((r) => deletedIdSet.has(r.id) && r.hash)
            .map((r) => r.hash!),
        ),
      ];
      const hashRowsToAdd = rowsToInsert.filter((t) => t.hash);

      // Remove the deleted rows' hashes
      // Join with flows table to verify budget ownership (defense-in-depth)
      if (hashesToRemove.length > 0) {
        // row-security-ignore: Called after route-level authorization verifies budget access
        await this.sqlClient`
          DELETE FROM transaction_hashes th
          USING flows i
          WHERE th.flow_id = i.id
            AND i.id = ${changeRow.flow_id}
            AND i.budget_id = ${budgetId}
            AND th.hash = ANY(${hashesToRemove})
        `;
      }

      // Register the inserted rows' hashes (idempotent via the (flow_id, hash)
      // unique key). processed_date is the transaction date, matching the
      // engine's bulkInsertHashes, so the 90-day retention window lines up.
      // Verify flow belongs to budget before inserting (defense-in-depth)
      if (hashRowsToAdd.length > 0) {
        // row-security-ignore: Called after route-level authorization verifies budget access
        await this.sqlClient`
          INSERT INTO transaction_hashes (flow_id, hash, processed_date)
          SELECT
            unnest(${hashRowsToAdd.map(() => changeRow.flow_id)}::uuid[]),
            unnest(${hashRowsToAdd.map((t) => t.hash!)}::text[]),
            unnest(${hashRowsToAdd.map((t) => t.date)}::date[])
          WHERE EXISTS (
            SELECT 1 FROM flows WHERE id = ${changeRow.flow_id} AND budget_id = ${budgetId}
          )
          ON CONFLICT (flow_id, hash) DO NOTHING
        `;
      }
    });

    this.emit('transactions:updated', {
      changeId,
      flowId,
      count: transactions.length,
    });

    // Get change details for event (now with RLS)
    const change = await this.findById(pgUserId, changeId, budgetId);
    if (change) {
      // Get shared users for SSE event distribution
      const sharedUsers = await this.getBudgetUserIds(pgUserId, budgetId);

      // Publish event
      if (!this.firebaseUid) {
        throw new Error(
          '[FLOW-EVENT UPDATE-TRANSACTIONS] Missing firebaseUid in repository options. SSE events require Firebase UID.',
        );
      }
      await this.publishEvent(
        createFlowEventChangeEvent(
          'updated',
          changeId,
          budgetId,
          flowId,
          change,
          this.firebaseUid,
          sharedUsers,
          this.correlationId,
        ),
      );
    }
  }

  /**
   * Mark change as in history (when resolved/deleted)
   * Defense-in-depth: RLS via EXISTS budget_access check
   * @param pgUserId - PostgreSQL user ID (NOT used for SSE - firebaseUid from options is used)
   */
  async markAsInHistory(
    pgUserId: string,
    changeId: string,
    budgetId: string,
  ): Promise<void> {
    // Get change details before updating (now with RLS)
    const change = await this.findById(pgUserId, changeId, budgetId);
    if (!change) return;

    // Defense-in-depth: RLS via EXISTS budget_access check
    await this.sqlClient`
      UPDATE flow_event_changes iec
      SET in_history = true
      WHERE iec.id = ${changeId}
        AND iec.budget_id = ${budgetId}
        AND EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = iec.budget_id
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
            AND ba.permission IN ('edit', 'owner')
        )
    `;

    this.emit('change:in-history', { changeId });

    // Get shared users for SSE event distribution
    const sharedUsers = await this.getBudgetUserIds(pgUserId, budgetId);

    // Publish event to pub/sub
    if (!this.firebaseUid) {
      throw new Error(
        '[FLOW-EVENT MARK-IN-HISTORY] Missing firebaseUid in repository options. SSE events require Firebase UID.',
      );
    }
    await this.publishEvent(
      createFlowEventChangeEvent(
        'updated',
        changeId,
        change.budgetId,
        change.itemId,
        change,
        this.firebaseUid,
        sharedUsers,
        this.correlationId,
      ),
    );
  }

  /**
   * Restore change from history (undo)
   * Defense-in-depth: RLS via EXISTS budget_access check
   * @param pgUserId - PostgreSQL user ID (NOT used for SSE - firebaseUid from options is used)
   */
  async restoreFromHistory(
    pgUserId: string,
    changeId: string,
    budgetId: string,
  ): Promise<void> {
    // Get change details before updating (now with RLS)
    const change = await this.findById(pgUserId, changeId, budgetId);
    if (!change) return;

    // Defense-in-depth: RLS via EXISTS budget_access check
    await this.sqlClient`
      UPDATE flow_event_changes iec
      SET in_history = false
      WHERE iec.id = ${changeId}
        AND iec.budget_id = ${budgetId}
        AND EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = iec.budget_id
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
            AND ba.permission IN ('edit', 'owner')
        )
    `;

    this.emit('change:restored', { changeId });

    // Get shared users for SSE event distribution
    const sharedUsers = await this.getBudgetUserIds(pgUserId, budgetId);

    // Publish event to pub/sub
    if (!this.firebaseUid) {
      throw new Error(
        '[FLOW-EVENT RESTORE-FROM-HISTORY] Missing firebaseUid in repository options. SSE events require Firebase UID.',
      );
    }
    await this.publishEvent(
      createFlowEventChangeEvent(
        'updated',
        changeId,
        change.budgetId,
        change.itemId,
        change,
        this.firebaseUid,
        sharedUsers,
        this.correlationId,
      ),
    );
  }

  /**
   * Bulk upsert multiple changes in a single transaction
   * Only publishes a single bulk SSE event
   * @param pgUserId - PostgreSQL user ID (NOT used for SSE - firebaseUid from options is used)
   * @param changes - Each change must include schId (schedule ID) since positions are per-schedule
   */
  async bulkUpsert(
    pgUserId: string,
    changes: Array<Omit<FlowEventChange, 'id'> & { id?: string }>,
  ): Promise<FlowEventChange[]> {
    if (changes.length === 0) return [];

    // Validate all changes have schId
    for (const change of changes) {
      if (!change.schId) {
        throw new Error(
          'schId (schedule ID) is required for bulkUpsert - positions are per-schedule',
        );
      }
    }

    const budgetId = changes[0].budgetId;
    // Reliability guard: the route stamps every row with the path budgetId,
    // so a mismatch means a caller bug; failing loudly beats a silent
    // cross-budget write or a wrong single-EXISTS RLS check below.
    for (const change of changes) {
      if (change.budgetId !== budgetId) {
        throw new Error(
          'bulkUpsert requires all changes to belong to the same budget',
        );
      }
    }
    const results: FlowEventChange[] = [];

    await this.executeInTransaction(async () => {
      // Single multi-row statement instead of one INSERT per change (B-H2):
      // identical columns, conflict target, and RLS semantics as the per-row
      // version; one round-trip inside the transaction regardless of batch
      // size. unnest arrays are positionally aligned per column.
      const flowIds = changes.map((ch) => ch.itemId);
      const schIds = changes.map((ch) => ch.schId as string);
      const positions = changes.map((ch) => ch.pos);
      const names = changes.map((ch) => ch.nm ?? null);
      const descriptions = changes.map((ch) => ch.des ?? null);
      const categoryIds = changes.map((ch) => ch.cat ?? null);
      const accountIds = changes.map((ch) => ch.act ?? null);
      const transferIds = changes.map((ch) => ch.xfr ?? null);
      const sortOrders = changes.map((ch) => ch.sort ?? null);
      const amounts = changes.map((ch) => ch.amt ?? null);
      const statuses = changes.map((ch) => ch.sts ?? null);
      // Date columns must be bound as YYYY-MM-DD strings, NOT Date objects:
      // porsager cannot serialize a Date[] into ${...}::date[] and the whole
      // statement throws (see BaseRepository.toDateArrayParam). This is the
      // single-statement equivalent of the per-row scalar date bind.
      const payOnDates = changes.map((ch) => this.toDateArrayParam(ch.payOn));
      const paidDates = changes.map((ch) => this.toDateArrayParam(ch.pdOn));

      // Defense-in-depth: RLS via WHERE EXISTS budget_access check (all rows
      // share budgetId, enforced above, so one EXISTS covers the batch)
      // toctou-ignore: INSERT...SELECT is atomic; EXISTS check embedded in same statement
      const inserted = await this.sqlClient`
        INSERT INTO flow_event_changes (
          budget_id,
          flow_id,
          schedule_id,
          position,
          name,
          description,
          category_id,
          account_id,
          transfer_to_account_id,
          sort_order,
          amount,
          status,
          pay_on_date,
          paid_date,
          in_history
        )
        SELECT
          ${budgetId},
          t.flow_id,
          t.schedule_id,
          t.position,
          t.name,
          t.description,
          t.category_id,
          t.account_id,
          t.transfer_to_account_id,
          t.sort_order,
          t.amount,
          t.status,
          t.pay_on_date,
          t.paid_date,
          false
        FROM unnest(
          ${flowIds}::uuid[],
          ${schIds}::uuid[],
          ${positions}::int[],
          ${names}::text[],
          ${descriptions}::text[],
          ${categoryIds}::uuid[],
          ${accountIds}::uuid[],
          ${transferIds}::uuid[],
          ${sortOrders}::numeric[],
          ${amounts}::int[],
          ${statuses}::text[],
          ${payOnDates}::date[],
          ${paidDates}::date[]
        ) AS t(
          flow_id, schedule_id, position, name, description, category_id,
          account_id, transfer_to_account_id, sort_order, amount, status,
          pay_on_date, paid_date
        )
        WHERE EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = ${budgetId}::uuid
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
            AND ba.permission IN ('edit', 'owner')
        )
        ON CONFLICT (schedule_id, position, in_history, budget_id) DO UPDATE SET
          name = EXCLUDED.name,
          description = EXCLUDED.description,
          category_id = EXCLUDED.category_id,
          account_id = EXCLUDED.account_id,
          transfer_to_account_id = EXCLUDED.transfer_to_account_id,
          sort_order = EXCLUDED.sort_order,
          amount = EXCLUDED.amount,
          status = EXCLUDED.status,
          pay_on_date = EXCLUDED.pay_on_date,
          paid_date = EXCLUDED.paid_date,
          updated_at = NOW()
        RETURNING *
      `;

      if (inserted.length !== changes.length) {
        // Zero rows = RLS denied; anything else is impossible for a single
        // statement, but fail loudly rather than return a partial result.
        throw new Error(
          inserted.length === 0
            ? 'Access denied: insufficient permission to create/update flow event changes'
            : `bulkUpsert affected ${inserted.length} of ${changes.length} rows`,
        );
      }

      // RETURNING order is not guaranteed; map rows back to input order via
      // the conflict key so the response order matches the request order.
      const byKey = new Map<string, (typeof inserted)[number]>();
      for (const row of inserted) {
        byKey.set(`${row.schedule_id}|${row.position}`, row);
      }

      for (const change of changes) {
        const result = byKey.get(`${change.schId}|${change.pos}`);
        if (!result) {
          throw new Error(
            `bulkUpsert missing returned row for schedule ${change.schId} position ${change.pos}`,
          );
        }

        const transformed = {
          id: result.id,
          budgetId: result.budget_id,
          itemId: result.flow_id,
          schId: result.schedule_id,
          pos: result.position,
          ...(result.name !== null && result.name !== undefined
            ? { nm: result.name }
            : {}),
          ...(result.description !== null && result.description !== undefined
            ? { des: result.description }
            : {}),
          ...(result.category_id !== null && result.category_id !== undefined
            ? { cat: result.category_id }
            : {}),
          ...(result.account_id !== null && result.account_id !== undefined
            ? { act: result.account_id }
            : {}),
          ...(result.transfer_to_account_id !== null &&
          result.transfer_to_account_id !== undefined
            ? { xfr: result.transfer_to_account_id }
            : {}),
          ...(result.sort_order != null
            ? { sort: Number(result.sort_order) }
            : {}),
          ...(result.amount != null ? { amt: Number(result.amount) } : {}),
          ...(result.status !== null && result.status !== undefined
            ? { sts: result.status }
            : {}),
          ...(result.pay_on_date != null
            ? { payOn: this.normalizeDateToNoonUTC(result.pay_on_date) }
            : {}),
          ...(result.paid_date != null
            ? { pdOn: this.normalizeDateToNoonUTC(result.paid_date) }
            : {}),
          upd: result.updated_at.toISOString(),
          ver: result.version,
        } as FlowEventChange;

        results.push(transformed);
      }
    });

    // Fetch existing transactions for all changes to include in SSE event (by schedule_id + position)
    // This ensures SSE events contain complete data and don't cause txs to disappear
    if (results.length > 0) {
      const scheduleIds = results.map((r) => r.schId);
      const positions = results.map((r) => r.pos);

      // toctou-ignore: Read operation within authorized transaction
      // row-security-ignore: Called after route-level authorization verifies budget access
      const allTransactions = await this.sqlClient`
        SELECT t.id, t.schedule_id, t.position, t.amount, t.date, t.description, t.receipt_id, t.balance_deferred, t.source
        FROM transactions t
        WHERE t.schedule_id = ANY(${scheduleIds})
          AND t.position = ANY(${positions})
          AND t.in_history = false
        ORDER BY t.date DESC
      `;

      // Group transactions by scheduleId+position
      type TxRow = {
        id: string;
        schedule_id: string;
        position: number;
        amount: number;
        date: Date;
        description: string | null;
        receipt_id: string | null;
      };
      const txsByKey = new Map<string, TxRow[]>();
      for (const tx of allTransactions) {
        const key = `${tx.schedule_id}|${tx.position}`;
        if (!txsByKey.has(key)) {
          txsByKey.set(key, []);
        }
        txsByKey.get(key)!.push(tx as TxRow);
      }

      // Add transactions to each result
      for (const result of results) {
        const key = `${result.schId}|${result.pos}`;
        const txs = txsByKey.get(key);
        if (txs && txs.length > 0) {
          result.txs = txs.map((tx) => this.mapTxRowToFrontend(tx));
        }
      }
    }

    // Publish a single bulk event
    // Get shared users for SSE event distribution
    const sharedUsers = await this.getBudgetUserIds(pgUserId, budgetId);

    // Construct the bulk event payload expected by the frontend
    if (!this.firebaseUid) {
      throw new Error(
        '[FLOW-EVENT BULK-UPSERT] Missing firebaseUid in repository options. SSE events require Firebase UID.',
      );
    }
    const bulkPayload: BulkChangeEvent = {
      eventType: 'bulk',
      operation: 'updated',
      budgetId,
      timestamp: new Date().toISOString(),
      correlationId: this.correlationId,
      userId: this.firebaseUid,
      sharedUserIds: sharedUsers,
      changes: results.map((change) => ({
        entityType: 'flow-event' as const,
        entityId: String(change.pos), // Using pos as ID for flow-event in bulk handler logic (see SSEBatchSync)
        data: change,
      })),
    };

    await this.publishEvent(bulkPayload);

    return results;
  }

  // ============================================================================
  // RAW DATA METHODS (for AtomicOperations service - returns DB format, not frontend format)
  // ============================================================================

  /**
   * Find a single change record with joined flow data (raw DB format).
   * Used by AtomicOperations.resolveFlowEvent; the row shape is the shared
   * `ChangeWithFlowData` from history-builder.service (the old private
   * type-only getter duplicated it and was dead at runtime).
   * Defense-in-depth: RLS via INNER JOIN budget_access
   */
  async findChangeWithFlowDataRaw(
    pgUserId: string,
    flowId: string,
    position: number,
    budgetId: string,
  ): Promise<ChangeWithFlowData | null> {
    // Defense-in-depth: RLS via INNER JOIN budget_access
    const [result] = await this.sqlClient`
      SELECT
        c.*,
        i.name as flow_name,
        i.description as flow_description,
        i.account_id,
        i.category_id
      FROM flow_event_changes c
      JOIN flows i ON c.flow_id = i.id
      INNER JOIN budget_access ba ON ba.budget_id = c.budget_id
      WHERE c.flow_id = ${flowId}
        AND c.position = ${position}
        AND c.budget_id = ${budgetId}
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
    `;
    return (result as unknown as ChangeWithFlowData | undefined) ?? null;
  }

  /**
   * Database row type for change with full details (flow, account, category)
   * Used by AtomicOperations for bulk transaction resolution
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private get ChangeWithFullDetailsType(): any {
    return {} as {
      id: string;
      budget_id: string;
      flow_id: string;
      position: number;
      name: string | null;
      description: string | null;
      category_id: string | null;
      account_id: string | null;
      transfer_to_account_id: string | null;
      sort_order: number | null;
      amount: number | null;
      amt: number | null; // Alias for amount
      status: string | null;
      pay_on_date: Date | null;
      paid_date: Date | null;
      in_history: boolean;
      flow_name: string;
      flow_description: string | null;
      spans_period: boolean;
      account_name: string | null;
      category_name: string | null;
      category_type: string | null;
      icon_name: string | null;
    };
  }

  /**
   * Find change records with full details (flow, account, category) in raw DB format
   * Used by AtomicOperations.bulkResolveTransactions
   * Defense-in-depth: RLS via INNER JOIN budget_access
   */
  async findChangesWithFullDetailsRaw(
    pgUserId: string,
    budgetId: string,
    flowIds: string[],
    positions: number[],
  ): Promise<Array<typeof this.ChangeWithFullDetailsType>> {
    if (flowIds.length === 0) return [];

    // Defense-in-depth: RLS via INNER JOIN budget_access
    return await this.sqlClient`
      SELECT
        c.*,
        i.name as flow_name,
        i.description as flow_description,
        i.account_id,
        i.category_id,
        i.transfer_to_account_id,
        i.spans_period,
        a.name as account_name,
        cat.name as category_name,
        cat.type as category_type,
        cat.icon_name
      FROM flow_event_changes c
      JOIN flows i ON c.flow_id = i.id
      LEFT JOIN accounts a ON i.account_id = a.id
      LEFT JOIN categories cat ON i.category_id = cat.id
      INNER JOIN budget_access ba ON ba.budget_id = c.budget_id
      WHERE c.budget_id = ${budgetId}
        AND c.in_history = false
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
        AND (c.flow_id, c.position) IN (
          SELECT unnest(${flowIds}::uuid[]), unnest(${positions}::int[])
        )
    `;
  }

  /**
   * Bulk create minimal change records (just budget_id, flow_id, schedule_id, position, in_history)
   * Used by AtomicOperations.bulkResolveTransactions for tracking flows without existing changes
   * Defense-in-depth: RLS via WHERE EXISTS budget_access check
   * @param changes - Each change must include scheduleId since positions are per-schedule
   */
  async bulkCreateMinimal(
    pgUserId: string,
    budgetId: string,
    changes: Array<{ flowId: string; scheduleId: string; position: number }>,
  ): Promise<void> {
    if (changes.length === 0) return;

    const flowIds = changes.map((c) => c.flowId);
    const scheduleIds = changes.map((c) => c.scheduleId);
    const positions = changes.map((c) => c.position);

    // Defense-in-depth: RLS via WHERE EXISTS budget_access check
    await this.sqlClient`
      INSERT INTO flow_event_changes (budget_id, flow_id, schedule_id, position, in_history)
      SELECT
        ${budgetId},
        unnest(${flowIds}::uuid[]),
        unnest(${scheduleIds}::uuid[]),
        unnest(${positions}::int[]),
        false
      WHERE EXISTS (
        SELECT 1 FROM budget_access ba
        WHERE ba.budget_id = ${budgetId}::uuid
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
          AND ba.permission IN ('edit', 'owner')
      )
      ON CONFLICT (schedule_id, position, in_history, budget_id) DO NOTHING
    `;
  }
}

// Export singleton instance

// Factory function to create repository with options
export function createFlowEventChangeRepository(
  options?: RepositoryOptions,
): FlowEventChangeRepository {
  return new FlowEventChangeRepository(options);
}
