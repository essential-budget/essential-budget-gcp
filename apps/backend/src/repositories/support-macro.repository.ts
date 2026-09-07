import type { SupportCategory } from '@my-eb-app/shared/schemas/support';
import type { CreateMacro, Macro, PatchMacro } from '@my-eb-app/admin-shared';
import { BaseRepository, type RepositoryOptions } from './base.repository';

/**
 * Canned staff replies ("macros") for the support desk (support desk C,
 * milestone R2; migration 149; slice plan representation decision 3;
 * docs/core-platform/features/support-tickets/admin-desk.md).
 *
 * ITS OWN FILE ON PURPOSE. `support.repository.ts` is already over 1100
 * lines and AGENTS.md rule 3 caps a file well below what appending this CRUD
 * would make it. Nothing is duplicated: the class reuses `BaseRepository`'s
 * `RepositoryOptions` and `sqlClient`, and the staff predicate below is the
 * same statement-level check the staff methods of `support.repository.ts`
 * carry, in the same form.
 *
 * EVERY STATEMENT RE-EMBEDS THE STAFF CHECK. `support_macros` is staff-only
 * team data: it carries no `user_id` and hangs off no budget, so there is no
 * ownership predicate to write and the row security IS
 * `EXISTS (SELECT 1 FROM users staff WHERE staff.id = ${staffUserId} AND
 * staff.is_staff)`, reads included. `requireAdminKey -> requireAuth ->
 * requireStaff` decides whether the request may run at all; the predicate
 * decides whether the STATEMENT may, so a `fn_set_staff(email, false, ...)`
 * that lands between the middleware and the SQL reads or writes zero rows
 * (spec §6, S5). Every statement carries the `row-security-ignore`
 * justification the SQL scanner's suppression form requires, naming the
 * chain and the embedded predicate.
 *
 * ZERO ROWS IS `null` (or `false` for the delete), never a 403: the route
 * answers the same 404 an unknown id gets, because a miss must not confirm
 * that a row exists. A write that affected no row is ALSO a warn line in the
 * route (`staff_write_zero_rows`, R12): it is either a revoke landing
 * mid-flight or a macro that is already gone, and an operator should see
 * which.
 *
 * `updated_by` IS WRITTEN ON EVERY WRITE (R2), and `created_by` on the
 * insert; both are `ON DELETE SET NULL`, so a departed staff member's canned
 * replies stay with the team (proved by
 * `integration-tests/support-account-deletion.test.ts`). Neither leaves the
 * API: `MacroSchema` has no author field, because the desk shows a shared
 * team library, not a byline.
 *
 * PATCH SEMANTICS. `title` and `body` are absent-or-a-value, so `COALESCE`
 * is enough. `category` is not: `null` is a REAL edit (it makes the macro
 * global, S4), so the statement takes a separate `categoryProvided` boolean
 * and only then writes the value. A `COALESCE(${category}, m.category)`
 * would silently ignore every "make this macro global" edit.
 *
 * Wire names are the contract's camelCase (`createdAt`, `updatedAt`); the
 * one mapper below is the only place the `snake_case` row is translated, and
 * timestamps go out as ISO 8601 strings, exactly as the staff API's other
 * shapes do.
 */

/** A `support_macros` row as selected; the author columns are never selected. */
interface MacroRow {
  id: string;
  category: SupportCategory | null;
  title: string;
  body: string;
  created_at: Date;
  updated_at: Date;
}

/** The one row-to-wire mapper (`MacroSchema`). */
function toMacro(row: MacroRow): Macro {
  return {
    id: row.id,
    category: row.category,
    title: row.title,
    body: row.body,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

export class SupportMacroRepository extends BaseRepository<Macro> {
  /**
   * Every macro, newest first (R2). The whole library is one page: the desk
   * lists it in the manager and the composer filters it client-side by the
   * ticket's category plus the global nulls, so picking a macro costs no
   * request (S6). Empty when the caller is no longer staff.
   */
  async list(staffUserId: string): Promise<Macro[]> {
    // row-security-ignore: staff route; caller is requireAdminKey -> requireAuth -> requireStaff and the statement embeds EXISTS (SELECT 1 FROM users staff WHERE staff.id = ${staffUserId} AND staff.is_staff)
    const rows = await this.sqlClient<MacroRow[]>`
      SELECT m.id, m.category, m.title, m.body, m.created_at, m.updated_at
      FROM support_macros m
      WHERE EXISTS (SELECT 1 FROM users staff WHERE staff.id = ${staffUserId}::uuid AND staff.is_staff)
      ORDER BY m.created_at DESC, m.id DESC
    `;
    return rows.map(toMacro);
  }

  /**
   * A new macro, authored by the caller (R2). An omitted category is `null`,
   * which is a global macro (S4). Null when the caller is no longer staff:
   * the insert selects nothing, so no row is written.
   */
  async create(staffUserId: string, input: CreateMacro): Promise<Macro | null> {
    const category = input.category ?? null;
    // row-security-ignore: staff route; caller is requireAdminKey -> requireAuth -> requireStaff and the statement embeds EXISTS (SELECT 1 FROM users staff WHERE staff.id = ${staffUserId} AND staff.is_staff)
    const [row] = await this.sqlClient<MacroRow[]>`
      INSERT INTO support_macros (category, title, body, created_by, updated_by)
      SELECT ${category}::text, ${input.title}::text, ${input.body}::text,
             ${staffUserId}::uuid, ${staffUserId}::uuid
      WHERE EXISTS (SELECT 1 FROM users staff WHERE staff.id = ${staffUserId}::uuid AND staff.is_staff)
      RETURNING id, category, title, body, created_at, updated_at
    `;
    return row ? toMacro(row) : null;
  }

  /**
   * An edit (R2): each present field is applied, `updated_by` becomes the
   * caller and `updated_at` moves. `category` is written whenever the patch
   * carries the key, `null` included, because `null` is the edit that makes
   * a macro global. Null when there is no such macro or the caller is no
   * longer staff - the route cannot tell the two apart, and neither may the
   * response.
   */
  async patch(
    staffUserId: string,
    macroId: string,
    patch: PatchMacro,
  ): Promise<Macro | null> {
    const categoryProvided = patch.category !== undefined;
    const category = patch.category ?? null;
    const title = patch.title ?? null;
    const body = patch.body ?? null;
    // row-security-ignore: staff route; caller is requireAdminKey -> requireAuth -> requireStaff and the statement embeds EXISTS (SELECT 1 FROM users staff WHERE staff.id = ${staffUserId} AND staff.is_staff)
    const [row] = await this.sqlClient<MacroRow[]>`
      UPDATE support_macros m
      SET category = CASE WHEN ${categoryProvided}::boolean THEN ${category}::text ELSE m.category END,
          title = COALESCE(${title}::text, m.title),
          body = COALESCE(${body}::text, m.body),
          updated_by = ${staffUserId}::uuid,
          updated_at = now()
      WHERE m.id = ${macroId}::uuid
        AND EXISTS (SELECT 1 FROM users staff WHERE staff.id = ${staffUserId}::uuid AND staff.is_staff)
      RETURNING m.id, m.category, m.title, m.body, m.created_at, m.updated_at
    `;
    return row ? toMacro(row) : null;
  }

  /**
   * Deletes a macro (R2). True when a row went, false when there was no such
   * macro or the caller is no longer staff - the same 404 either way. A
   * macro is shared team state with no undo, which is why the desk asks
   * before it calls this (C.4).
   */
  async remove(staffUserId: string, macroId: string): Promise<boolean> {
    // row-security-ignore: staff route; caller is requireAdminKey -> requireAuth -> requireStaff and the statement embeds EXISTS (SELECT 1 FROM users staff WHERE staff.id = ${staffUserId} AND staff.is_staff)
    const rows = await this.sqlClient<Array<{ id: string }>>`
      DELETE FROM support_macros m
      WHERE m.id = ${macroId}::uuid
        AND EXISTS (SELECT 1 FROM users staff WHERE staff.id = ${staffUserId}::uuid AND staff.is_staff)
      RETURNING m.id
    `;
    return rows.length > 0;
  }
}

export function createSupportMacroRepository(
  options?: RepositoryOptions,
): SupportMacroRepository {
  return new SupportMacroRepository(options);
}
