/**
 * Shopping list repository (shopping-list + recipes plan, sections 6.1, 10, 11.1).
 *
 * Budget-scoped CRUD for lists and their items. Every query carries an atomic
 * RLS check against `budget_access` (reads need any accepted access; mutations
 * need 'edit'/'owner'); all mutations run inside `executeInTransaction()` and
 * are idempotent (a repeat delete or an already-applied check-off is a no-op
 * returning existing state, D15). SSE events mirror the receipt pattern exactly:
 * complete, version-stamped objects routed to the budget's collaborators.
 *
 * pgUserId is used for ALL database operations; firebaseUid is used ONLY for SSE
 * routing (it reaches the repo via RepositoryOptions, never as a method arg).
 */

import { sql } from '../db/config';
import { BaseRepository, type RepositoryOptions } from './base.repository';
import { VersionConflictError } from '../errors/version-conflict.error';
import { AssigneeNotMemberError } from '../errors/shopping-list.errors';
import {
  createShoppingListEvent,
  createShoppingListItemEvent,
} from '../types/events';
import {
  resolveEntryCanonical,
  materializeIntoList,
  type ItemSetGroup,
} from '../services/shopping/item-set.service';
import { PRODUCT_TAXONOMY_VERSION } from '@my-eb-app/shared';
import type {
  ShoppingList,
  ShoppingListItem,
  ShoppingListSummary,
  CreateShoppingList,
  UpdateShoppingList,
  CreateShoppingListItem,
  UpdateShoppingListItem,
  CloseoutSummary,
} from '@my-eb-app/shared/schemas/budget-tracker';

interface ShoppingListRow {
  id: string;
  budget_id: string;
  name: string;
  created_by_user_id: string | null;
  archived: boolean;
  sort_order: number;
  created_at: Date;
  updated_at: Date;
  version: number;
  item_count?: number | string;
}

interface ShoppingListItemRow {
  id: string;
  list_id: string;
  budget_id: string;
  product_canonical: string | null;
  taxonomy_version: number;
  name: string;
  raw_input: string | null;
  brand: string | null;
  quantity: number | string | null;
  unit: string | null;
  category_hint: string | null;
  note: string | null;
  is_checked: boolean;
  checked_by_user_id: string | null;
  checked_at: Date | null;
  added_by_user_id: string | null;
  assigned_to_user_id: string | null;
  manual_unit_price: number | null;
  sort_order: number;
  created_at: Date;
  updated_at: Date;
  version: number;
  // Receipt close-out (migration 092). Prices are otherwise never stored (D8);
  // these capture the point-in-time close-out and are not surfaced on the item.
  closed_out_receipt_id: string | null;
  actual_unit_price: number | null;
  planned_unit_price: number | null;
}

function rowToList(row: ShoppingListRow): ShoppingList {
  return {
    id: row.id,
    bgt: row.budget_id,
    nm: row.name,
    ...(row.created_by_user_id && { by: row.created_by_user_id }),
    arch: row.archived,
    sort: row.sort_order,
    itemCount: Number(row.item_count ?? 0),
    cre: row.created_at,
    upd: row.updated_at,
    ver: row.version,
  };
}

function toListSummary(row: ShoppingListRow): ShoppingListSummary {
  return {
    id: row.id,
    bgt: row.budget_id,
    ver: row.version,
    nm: row.name,
    arch: row.archived,
    sort: row.sort_order,
    itemCount: Number(row.item_count ?? 0),
  };
}

function rowToItem(row: ShoppingListItemRow): ShoppingListItem {
  return {
    id: row.id,
    listId: row.list_id,
    bgt: row.budget_id,
    ...(row.product_canonical && { prod: row.product_canonical }),
    taxonomyVer: row.taxonomy_version,
    nm: row.name,
    ...(row.raw_input && { raw: row.raw_input }),
    ...(row.brand && { brand: row.brand }),
    qty: row.quantity == null ? 1 : Number(row.quantity),
    ...(row.unit && { unit: row.unit }),
    ...(row.category_hint && { catHint: row.category_hint }),
    ...(row.note && { note: row.note }),
    chk: row.is_checked,
    ...(row.checked_by_user_id && { chkBy: row.checked_by_user_id }),
    ...(row.checked_at && { chkAt: row.checked_at }),
    ...(row.added_by_user_id && { addBy: row.added_by_user_id }),
    ...(row.assigned_to_user_id && { asgn: row.assigned_to_user_id }),
    ...(row.manual_unit_price != null && { manPrice: row.manual_unit_price }),
    sort: row.sort_order,
    cre: row.created_at,
    upd: row.updated_at,
    ver: row.version,
  };
}

/**
 * Build the snake_case SET map for an item update, including ONLY fields the
 * patch actually changes (so re-applying a check-off, or any no-op, leaves the
 * row and its version untouched - the D15 idempotency guarantee). Toggling
 * `chk` also stamps/clears checked_by + checked_at.
 */
function buildItemUpdateFields(
  patch: UpdateShoppingListItem,
  cur: ShoppingListItemRow,
  pgUserId: string,
): Record<string, unknown> {
  const f: Record<string, unknown> = {};
  const setIfChanged = (key: string, next: unknown, prev: unknown) => {
    if (next !== undefined && next !== prev) f[key] = next;
  };

  setIfChanged('name', patch.nm, cur.name);
  setIfChanged(
    'product_canonical',
    patch.prod ?? undefined,
    cur.product_canonical,
  );
  if (patch.prod === null && cur.product_canonical !== null) {
    f.product_canonical = null;
  }
  setIfChanged('brand', patch.brand ?? undefined, cur.brand);
  if (patch.brand === null && cur.brand !== null) f.brand = null;
  if (patch.qty !== undefined && patch.qty !== Number(cur.quantity)) {
    f.quantity = patch.qty;
  }
  setIfChanged('unit', patch.unit ?? undefined, cur.unit);
  if (patch.unit === null && cur.unit !== null) f.unit = null;
  setIfChanged('category_hint', patch.catHint ?? undefined, cur.category_hint);
  if (patch.catHint === null && cur.category_hint !== null)
    f.category_hint = null;
  setIfChanged('note', patch.note ?? undefined, cur.note);
  if (patch.note === null && cur.note !== null) f.note = null;
  setIfChanged(
    'assigned_to_user_id',
    patch.asgn ?? undefined,
    cur.assigned_to_user_id,
  );
  if (patch.asgn === null && cur.assigned_to_user_id !== null) {
    f.assigned_to_user_id = null;
  }
  if (
    patch.manPrice !== undefined &&
    patch.manPrice !== cur.manual_unit_price
  ) {
    f.manual_unit_price = patch.manPrice;
  }
  setIfChanged('sort_order', patch.sort, cur.sort_order);

  // Check-off: only when it actually flips (idempotent re-check is a no-op).
  if (patch.chk !== undefined && patch.chk !== cur.is_checked) {
    f.is_checked = patch.chk;
    f.checked_by_user_id = patch.chk ? pgUserId : null;
    f.checked_at = patch.chk ? new Date() : null;
  }

  return f;
}

export class ShoppingListRepository extends BaseRepository<ShoppingList> {
  constructor(options?: RepositoryOptions) {
    super(options);
  }

  /**
   * Guard that a proposed assignee is an accepted member of this budget before
   * we write `assigned_to_user_id`. The caller's edit access is already proven
   * (route `requireBudgetAccess('edit')` + the mutation's atomic RLS), but that
   * gates the CALLER, not the ASSIGNEE; the FK to `users(id)` only proves the
   * UUID is SOME real user, not a member of THIS budget. Without this, an editor
   * could assign an item to any user UUID (pgUserIds leak via share responses /
   * SSE), injecting a cross-budget reference. The membership test mirrors the
   * assignable-members roster EXACTLY (`getAssignableMembers`): any accepted,
   * non-rejected member of this budget, regardless of permission level (a
   * view-only member is assignable). Runs inside the caller's transaction (in
   * `updateItem` the item row is already `FOR UPDATE`-locked), so it is atomic
   * with the write - no TOCTOU. A `null` assignee (clearing) is always allowed.
   * Throws `AssigneeNotMemberError` (-> 403) on a non-member so the editor gets
   * clear feedback, never a silent 0-row null or an FK 500.
   */
  private async assertAssigneeIsMember(
    budgetId: string,
    asgn: string | null | undefined,
  ): Promise<void> {
    if (asgn == null) return; // undefined = not set, null = clearing
    const rows = await this.sqlClient<Array<{ exists: boolean }>>`
      SELECT EXISTS (
        SELECT 1 FROM budget_access ba
        WHERE ba.budget_id = ${budgetId}::uuid
          AND ba.shared_with_user_id = ${asgn}::uuid
          AND ba.accepted_at IS NOT NULL
          AND ba.rejected_at IS NULL
      ) AS exists
    `;
    const isMember = rows[0]?.exists === true;
    if (!isMember) {
      throw new AssigneeNotMemberError();
    }
  }

  // --- lists ---------------------------------------------------------------

  async getLists(
    pgUserId: string,
    budgetId: string,
    includeArchived = false,
  ): Promise<ShoppingList[]> {
    const rows = await this.sqlClient<ShoppingListRow[]>`
      SELECT sl.*,
             (SELECT count(*) FROM shopping_list_items i WHERE i.list_id = sl.id) AS item_count
      FROM shopping_lists sl
      INNER JOIN budget_access ba ON ba.budget_id = sl.budget_id
      WHERE sl.budget_id = ${budgetId}::uuid
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
        ${includeArchived ? this.sqlClient`` : this.sqlClient`AND sl.archived = false`}
      ORDER BY sl.sort_order, sl.created_at
    `;
    return rows.map(rowToList);
  }

  /**
   * Most-recently-updated shopping lists across every budget the user can
   * access, for the home "Recent Shopping Lists" card. Cross-budget RLS via
   * budget_access scoped to this user (accepted, unexpired), NO single budget_id
   * filter. Lean projection (id, budgetId, label).
   */
  async listRecentAcrossBudgets(
    pgUserId: string,
    limit = 10,
  ): Promise<
    Array<{ id: string; budgetId: string; budgetName: string; label: string }>
  > {
    const clamped = Math.min(Math.max(Math.floor(limit), 1), 50);
    const rows = await this.sqlClient<
      Array<{
        id: string;
        budget_id: string;
        budget_name: string;
        label: string;
      }>
    >`
      SELECT sl.id, sl.budget_id, b.name AS budget_name, sl.name AS label
      FROM shopping_lists sl
      INNER JOIN budget_access ba ON ba.budget_id = sl.budget_id
      INNER JOIN budgets b ON b.id = sl.budget_id
      WHERE ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
        AND (ba.expires_at IS NULL OR ba.expires_at > NOW())
        AND sl.archived = false
      ORDER BY sl.updated_at DESC
      LIMIT ${clamped}
    `;
    return rows.map((l) => ({
      id: l.id,
      budgetId: l.budget_id,
      budgetName: l.budget_name,
      label: l.label,
    }));
  }

  async getListById(
    pgUserId: string,
    budgetId: string,
    listId: string,
  ): Promise<ShoppingList | null> {
    const [row] = await this.sqlClient<ShoppingListRow[]>`
      SELECT sl.*,
             (SELECT count(*) FROM shopping_list_items i WHERE i.list_id = sl.id) AS item_count
      FROM shopping_lists sl
      INNER JOIN budget_access ba ON ba.budget_id = sl.budget_id
      WHERE sl.id = ${listId}::uuid
        AND sl.budget_id = ${budgetId}::uuid
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
    `;
    return row ? rowToList(row) : null;
  }

  async createList(
    pgUserId: string,
    budgetId: string,
    input: CreateShoppingList,
  ): Promise<ShoppingList | null> {
    return this.executeInTransaction(async () => {
      const [row] = await this.sqlClient<ShoppingListRow[]>`
        INSERT INTO shopping_lists (budget_id, name, created_by_user_id, sort_order)
        SELECT ${budgetId}::uuid, ${input.nm}, ${pgUserId}::uuid,
               COALESCE((SELECT max(sort_order) + 1 FROM shopping_lists WHERE budget_id = ${budgetId}::uuid), 0)
        WHERE EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = ${budgetId}::uuid
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
            AND ba.permission IN ('edit', 'owner')
        )
        RETURNING *
      `;
      if (!row) return null;
      await this.publishListEvent('create', pgUserId, budgetId, row);
      return rowToList(row);
    });
  }

  async updateList(
    pgUserId: string,
    budgetId: string,
    listId: string,
    patch: UpdateShoppingList,
  ): Promise<ShoppingList | null> {
    return this.executeInTransaction(async () => {
      const [cur] = await this.sqlClient<ShoppingListRow[]>`
        SELECT sl.* FROM shopping_lists sl
        INNER JOIN budget_access ba ON ba.budget_id = sl.budget_id
        WHERE sl.id = ${listId}::uuid AND sl.budget_id = ${budgetId}::uuid
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
          AND ba.permission IN ('edit', 'owner')
        FOR UPDATE OF sl
      `;
      if (!cur) return null;
      if (patch.ver !== undefined && cur.version !== patch.ver) {
        throw new VersionConflictError(
          'This list was changed by someone else. Refresh and try again.',
          cur.version,
          rowToList(cur),
        );
      }

      const f: Record<string, unknown> = {};
      if (patch.nm !== undefined && patch.nm !== cur.name) f.name = patch.nm;
      if (patch.arch !== undefined && patch.arch !== cur.archived) {
        f.archived = patch.arch;
      }
      if (patch.sort !== undefined && patch.sort !== cur.sort_order) {
        f.sort_order = patch.sort;
      }
      if (Object.keys(f).length === 0) return rowToList(cur);

      const [row] = await this.sqlClient<ShoppingListRow[]>`
        UPDATE shopping_lists sl
        SET ${sql(f)}, version = sl.version + 1
        WHERE sl.id = ${listId}::uuid
        RETURNING sl.*,
          (SELECT count(*) FROM shopping_list_items i WHERE i.list_id = sl.id) AS item_count
      `;
      await this.publishListEvent('update', pgUserId, budgetId, row);
      return rowToList(row);
    });
  }

  /** Delete a list (cascades to items). Idempotent: a second delete is a no-op. */
  async deleteList(
    pgUserId: string,
    budgetId: string,
    listId: string,
  ): Promise<boolean> {
    return this.executeInTransaction(async () => {
      const [row] = await this.sqlClient<ShoppingListRow[]>`
        DELETE FROM shopping_lists sl
        WHERE sl.id = ${listId}::uuid
          AND sl.budget_id = ${budgetId}::uuid
          AND EXISTS (
            SELECT 1 FROM budget_access ba
            WHERE ba.budget_id = sl.budget_id
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
              AND ba.permission IN ('edit', 'owner')
          )
        RETURNING *
      `;
      if (!row) return false; // already gone (or no access) - idempotent no-op
      await this.publishListEvent('delete', pgUserId, budgetId, row);
      return true;
    });
  }

  // --- items ---------------------------------------------------------------

  async getItems(
    pgUserId: string,
    budgetId: string,
    listId: string,
  ): Promise<ShoppingListItem[]> {
    const rows = await this.sqlClient<ShoppingListItemRow[]>`
      SELECT i.* FROM shopping_list_items i
      INNER JOIN budget_access ba ON ba.budget_id = i.budget_id
      WHERE i.list_id = ${listId}::uuid
        AND i.budget_id = ${budgetId}::uuid
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
      ORDER BY i.sort_order, i.created_at
    `;
    return rows.map(rowToItem);
  }

  async addItem(
    pgUserId: string,
    budgetId: string,
    listId: string,
    input: CreateShoppingListItem,
  ): Promise<ShoppingListItem | null> {
    const prod = resolveEntryCanonical({ prod: input.prod, nm: input.nm });
    return this.executeInTransaction(async () => {
      // A non-null assignee must be a member of this budget (same guard as
      // updateItem); the INSERT's own EXISTS gates the CALLER's edit access.
      await this.assertAssigneeIsMember(budgetId, input.asgn);
      const [row] = await this.sqlClient<ShoppingListItemRow[]>`
        INSERT INTO shopping_list_items
          (list_id, budget_id, product_canonical, taxonomy_version, name, raw_input,
           brand, quantity, unit, category_hint, note, added_by_user_id,
           assigned_to_user_id, manual_unit_price, sort_order)
        SELECT ${listId}::uuid, ${budgetId}::uuid, ${prod}, ${PRODUCT_TAXONOMY_VERSION},
               ${input.nm}, ${input.raw ?? null}, ${input.brand ?? null},
               ${input.qty ?? 1}, ${input.unit ?? null}, ${input.catHint ?? null},
               ${input.note ?? null}, ${pgUserId}::uuid, ${input.asgn ?? null},
               ${input.manPrice ?? null},
               COALESCE((SELECT max(sort_order) + 1 FROM shopping_list_items WHERE list_id = ${listId}::uuid), 0)
        WHERE EXISTS (
          SELECT 1 FROM shopping_lists sl
          INNER JOIN budget_access ba ON ba.budget_id = sl.budget_id
          WHERE sl.id = ${listId}::uuid AND sl.budget_id = ${budgetId}::uuid
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
            AND ba.permission IN ('edit', 'owner')
        )
        RETURNING *
      `;
      if (!row) return null;
      await this.publishItemEvent('create', pgUserId, budgetId, listId, row);
      return rowToItem(row);
    });
  }

  /**
   * Materialize one or more item sets (recipes and/or past receipts, D16) into a
   * list: the shared `materializeIntoList` primitive scales each group + merges
   * by canonical, then we bulk-insert the result as new list items in ONE
   * transaction. The list is verified edit-accessible and locked FOR UPDATE once
   * for the whole batch (atomic RLS, mirroring replaceIngredients), so the
   * per-row inserts inherit that gate. Each new item fires a `shopping-list-item`
   * SSE event. Returns the inserted items, or null when the list is missing or
   * the caller lacks edit access. Prices are never stored (D8); the client
   * refetches the detail for the recomputed basket.
   */
  async materializeEntries(
    pgUserId: string,
    budgetId: string,
    listId: string,
    groups: ItemSetGroup[],
  ): Promise<ShoppingListItem[] | null> {
    const merged = materializeIntoList(groups, { mergeByCanonical: true });
    return this.executeInTransaction(async () => {
      const [list] = await this.sqlClient<Array<{ id: string }>>`
        SELECT sl.id FROM shopping_lists sl
        INNER JOIN budget_access ba ON ba.budget_id = sl.budget_id
        WHERE sl.id = ${listId}::uuid AND sl.budget_id = ${budgetId}::uuid
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
          AND ba.permission IN ('edit', 'owner')
        FOR UPDATE OF sl
      `;
      if (!list) return null;

      const [sortRow] = await this.sqlClient<Array<{ next_sort: number }>>`
        SELECT COALESCE(max(sort_order) + 1, 0) AS next_sort
        FROM shopping_list_items WHERE list_id = ${listId}::uuid
      `;
      const startSort = Number(sortRow?.next_sort ?? 0);

      const inserted: ShoppingListItemRow[] = [];
      for (let idx = 0; idx < merged.length; idx++) {
        const e = merged[idx];
        const prod = resolveEntryCanonical({ prod: e.prod, nm: e.nm });
        const [row] = await this.sqlClient<ShoppingListItemRow[]>`
          INSERT INTO shopping_list_items
            (list_id, budget_id, product_canonical, taxonomy_version, name,
             raw_input, brand, quantity, unit, category_hint, note,
             added_by_user_id, sort_order)
          VALUES
            (${listId}::uuid, ${budgetId}::uuid, ${prod}, ${PRODUCT_TAXONOMY_VERSION},
             ${e.nm}, ${e.raw ?? null}, ${e.brand ?? null}, ${e.qty ?? 1},
             ${e.unit ?? null}, ${e.catHint ?? null}, ${e.note ?? null},
             ${pgUserId}::uuid, ${startSort + idx})
          RETURNING *
        `;
        inserted.push(row);
        await this.publishItemEvent('create', pgUserId, budgetId, listId, row);
      }
      return inserted.map(rowToItem);
    });
  }

  async updateItem(
    pgUserId: string,
    budgetId: string,
    listId: string,
    itemId: string,
    patch: UpdateShoppingListItem,
  ): Promise<ShoppingListItem | null> {
    return this.executeInTransaction(async () => {
      const [cur] = await this.sqlClient<ShoppingListItemRow[]>`
        SELECT i.* FROM shopping_list_items i
        INNER JOIN budget_access ba ON ba.budget_id = i.budget_id
        WHERE i.id = ${itemId}::uuid AND i.list_id = ${listId}::uuid
          AND i.budget_id = ${budgetId}::uuid
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
          AND ba.permission IN ('edit', 'owner')
        FOR UPDATE OF i
      `;
      if (!cur) return null;
      if (patch.ver !== undefined && cur.version !== patch.ver) {
        throw new VersionConflictError(
          'This item was changed by someone else. Refresh and try again.',
          cur.version,
          rowToItem(cur),
        );
      }
      // Reassigning to a non-null user: that user must be a budget member.
      // Atomic with the write - the item is already FOR UPDATE-locked above.
      if (patch.asgn != null && patch.asgn !== cur.assigned_to_user_id) {
        await this.assertAssigneeIsMember(budgetId, patch.asgn);
      }
      const f = buildItemUpdateFields(patch, cur, pgUserId);
      if (Object.keys(f).length === 0) return rowToItem(cur); // idempotent no-op

      const [row] = await this.sqlClient<ShoppingListItemRow[]>`
        UPDATE shopping_list_items i
        SET ${sql(f)}, version = i.version + 1
        WHERE i.id = ${itemId}::uuid
        RETURNING *
      `;
      await this.publishItemEvent('update', pgUserId, budgetId, listId, row);
      return rowToItem(row);
    });
  }

  /** Delete an item. Idempotent: a second delete is a no-op. */
  async deleteItem(
    pgUserId: string,
    budgetId: string,
    listId: string,
    itemId: string,
  ): Promise<boolean> {
    return this.executeInTransaction(async () => {
      const [row] = await this.sqlClient<ShoppingListItemRow[]>`
        DELETE FROM shopping_list_items i
        WHERE i.id = ${itemId}::uuid
          AND i.list_id = ${listId}::uuid
          AND i.budget_id = ${budgetId}::uuid
          AND EXISTS (
            SELECT 1 FROM budget_access ba
            WHERE ba.budget_id = i.budget_id
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
              AND ba.permission IN ('edit', 'owner')
          )
        RETURNING *
      `;
      if (!row) return false;
      await this.publishItemEvent('delete', pgUserId, budgetId, listId, row);
      return true;
    });
  }

  // --- receipt close-out (plan 7.2, Phase 3) -------------------------------

  /**
   * Auto-check the items a finished receipt matched, recording the actual unit
   * price (and the estimate at close-out) so the list shows "planned vs paid".
   * A SUGGESTED, reversible result: the user can uncheck. Idempotent and
   * re-parse-safe (D15): an item already closed out by THIS receipt is skipped,
   * so re-parsing never fights a user who has since unchecked it; and only OPEN
   * items are touched. Each matched item fires a version-stamped
   * `shopping-list-item` SSE event so every viewer reconciles. Returns the count
   * actually checked this run.
   */
  async closeOutMatchedItems(
    pgUserId: string,
    budgetId: string,
    listId: string,
    receiptId: string,
    matches: Array<{
      itemId: string;
      actualUnitPrice: number;
      plannedUnitPrice: number | null;
    }>,
  ): Promise<number> {
    if (matches.length === 0) return 0;
    return this.executeInTransaction(async () => {
      let checked = 0;
      for (const m of matches) {
        // toctou-ignore: UPDATE with atomic RLS EXISTS + open/idempotency guard
        const [row] = await this.sqlClient<ShoppingListItemRow[]>`
          UPDATE shopping_list_items i
          SET is_checked = true,
              checked_by_user_id = ${pgUserId}::uuid,
              checked_at = now(),
              closed_out_receipt_id = ${receiptId}::uuid,
              actual_unit_price = ${m.actualUnitPrice},
              planned_unit_price = ${m.plannedUnitPrice},
              version = i.version + 1
          WHERE i.id = ${m.itemId}::uuid
            AND i.list_id = ${listId}::uuid
            AND i.budget_id = ${budgetId}::uuid
            AND i.is_checked = false
            AND (
              i.closed_out_receipt_id IS NULL
              OR i.closed_out_receipt_id <> ${receiptId}::uuid
            )
            AND EXISTS (
              SELECT 1 FROM budget_access ba
              WHERE ba.budget_id = i.budget_id
                AND ba.shared_with_user_id = ${pgUserId}::uuid
                AND ba.accepted_at IS NOT NULL
                AND ba.permission IN ('edit', 'owner')
            )
          RETURNING *
        `;
        if (row) {
          await this.publishItemEvent(
            'update',
            pgUserId,
            budgetId,
            listId,
            row,
          );
          checked++;
        }
      }
      return checked;
    });
  }

  /**
   * Estimate-vs-actual summary for the most recent receipt close-out on a list,
   * computed from the items' stored close-out data. Null when nothing has been
   * closed out. Read-level RLS via budget_access.
   */
  async getCloseoutSummary(
    pgUserId: string,
    budgetId: string,
    listId: string,
  ): Promise<CloseoutSummary | null> {
    const [row] = await this.sqlClient<
      Array<{
        receipt_id: string;
        matched: string;
        planned_total: string;
        actual_total: string;
        at: Date;
      }>
    >`
      WITH latest AS (
        SELECT i.closed_out_receipt_id, max(i.checked_at) AS at
        FROM shopping_list_items i
        INNER JOIN budget_access ba ON ba.budget_id = i.budget_id
        WHERE i.list_id = ${listId}::uuid
          AND i.budget_id = ${budgetId}::uuid
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
          AND i.closed_out_receipt_id IS NOT NULL
        GROUP BY i.closed_out_receipt_id
        ORDER BY at DESC
        LIMIT 1
      )
      SELECT l.closed_out_receipt_id AS receipt_id,
             l.at,
             count(*)::text AS matched,
             COALESCE(round(SUM(i.actual_unit_price * i.quantity)), 0)::bigint::text AS actual_total,
             COALESCE(round(SUM(i.planned_unit_price * i.quantity)
               FILTER (WHERE i.planned_unit_price IS NOT NULL)), 0)::bigint::text AS planned_total
      FROM latest l
      INNER JOIN shopping_list_items i
        ON i.closed_out_receipt_id = l.closed_out_receipt_id
        AND i.list_id = ${listId}::uuid
        AND i.budget_id = ${budgetId}::uuid
      GROUP BY l.closed_out_receipt_id, l.at
    `;
    if (!row) return null;
    return {
      receiptId: row.receipt_id,
      matchedCount: Number(row.matched),
      plannedTotal: Number(row.planned_total),
      actualTotal: Number(row.actual_total),
      cur: 'USD', // US-only app
      at: row.at,
    };
  }

  // --- SSE -----------------------------------------------------------------

  private async publishListEvent(
    action: 'create' | 'update' | 'delete',
    pgUserId: string,
    budgetId: string,
    row: ShoppingListRow,
  ): Promise<void> {
    if (!this.firebaseUid) return;
    const shared = await this.getBudgetUserIds(pgUserId, budgetId);
    await this.publishEvent(
      createShoppingListEvent(
        action,
        this.firebaseUid,
        budgetId,
        row.id,
        toListSummary(row),
        this.correlationId,
        shared,
      ),
    );
  }

  private async publishItemEvent(
    action: 'create' | 'update' | 'delete',
    pgUserId: string,
    budgetId: string,
    listId: string,
    row: ShoppingListItemRow,
  ): Promise<void> {
    if (!this.firebaseUid) return;
    const shared = await this.getBudgetUserIds(pgUserId, budgetId);
    await this.publishEvent(
      createShoppingListItemEvent(
        action,
        this.firebaseUid,
        budgetId,
        listId,
        row.id,
        rowToItem(row),
        this.correlationId,
        shared,
      ),
    );
  }
}

export function createShoppingListRepository(
  options?: RepositoryOptions,
): ShoppingListRepository {
  return new ShoppingListRepository(options);
}
