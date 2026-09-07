/**
 * Migration 145 removes the support desk schema that migrations 143 and 144
 * created (PRs #594 and #599), after their application code was rebased out
 * of main. The runner is forward-only, so a removal is a forward migration
 * and nothing re-checks it at deploy time.
 *
 * These are static assertions over the SQL text. They exist because the two
 * ways this migration can be wrong are both silent:
 *
 *  1. A missed object stays in production forever. There is no schema diff in
 *     the pipeline that would notice.
 *  2. The notifications CHECK constraint is rewritten wholesale. A member
 *     dropped from that list makes every insert of that type fail silently
 *     wherever the caller swallows errors (the 2026-05-07 incident). 143 had
 *     quietly fixed two such members; 145 has to carry that fix forward
 *     rather than revert to the literal 079 list.
 */

import { describe, expect, it } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { NotificationTypeSchema } from '@my-eb-app/shared/schemas';

const MIGRATIONS_DIR = join(import.meta.dir, '../../../migrations');
const MIGRATION_FILE = '145_drop_support_desk_schema.sql';

const sql = readFileSync(join(MIGRATIONS_DIR, MIGRATION_FILE), 'utf8');

/** Statements only: comment lines would otherwise match every assertion. */
const statements = sql
  .split('\n')
  .filter((line) => !line.trimStart().startsWith('--'))
  .join('\n');

describe('migration 145: the reverted migrations are gone from the tree', () => {
  it('no longer ships 143 or 144', () => {
    const files = readdirSync(MIGRATIONS_DIR);

    expect(files).not.toContain('143_support_tickets.sql');
    expect(files).not.toContain('144_admin_desk.sql');
  });

  /**
   * Originally "145 is the highest-numbered migration", which pinned the
   * intent ("nothing after 145 recreates what it drops") to a fact that stops
   * being true the moment any unrelated migration lands (146 did, for the
   * in-app error log). The intent is asserted directly: no later migration's
   * statements create any table, function, trigger or column that 145 drops,
   * with TWO authorized exceptions, each tied to an approved milestone and
   * each landing under a new file number, as 145's header asks.
   *
   *  - **148** re-lands the support desk (support tickets A1,
   *    `docs/plans/2026-09-05-support-tickets-a1-milestone.md`, approved
   *    2026-09-05): the four support tables, staff_audit_log, users.is_staff
   *    with its guard, fn_set_staff and the attachment enqueue function.
   *  - **149** re-lands `support_macros` alone (support desk C,
   *    `docs/plans/2026-09-06-support-desk-c-milestone.md` R1, approved
   *    2026-09-06). A1 deliberately left macros out, so until C they were
   *    still on the stays-dropped list; C's milestone approves the table and
   *    the four routes that read it.
   *
   * Each allowlist is asserted in BOTH directions so it cannot drift: the
   * authorized migration must create every object it is allowed to (a name
   * that moved would silently widen the guard) and must NOT create anything
   * else 145 dropped - so 148 still may not create `support_macros`, and 149
   * may not create the A1 objects. Everything still on `STAYS_DROPPED` (the
   * two fn_admin_frontend_error_* functions) may be created by no migration
   * at all, and every other migration after 145 is held to the full list.
   * (145 itself is not edited: the migration runner is forward-only and
   * production has already run it; 148's header says why.)
   */
  const createTable = (name: string) =>
    new RegExp(`CREATE TABLE (IF NOT EXISTS )?(public\\.)?${name}\\b`, 'i');
  const createFunction = (name: string) =>
    new RegExp(`CREATE (OR REPLACE )?FUNCTION (public\\.)?${name}\\b`, 'i');

  /** One pattern per object, so a renamed object cannot hide behind another. */
  const RELANDED_BY_148 = [
    ...[
      'support_tickets',
      'support_messages',
      'support_attachments',
      'support_ticket_events',
      'staff_audit_log',
    ].map(createTable),
    ...[
      'fn_set_staff',
      'fn_guard_users_is_staff',
      'fn_enqueue_support_attachment_deletion',
    ].map(createFunction),
    /CREATE (OR REPLACE )?TRIGGER trg_users_is_staff_guard\b/i,
    /ALTER TABLE (public\.)?users\s+ADD COLUMN (IF NOT EXISTS )?is_staff\b/i,
  ];

  /** Support desk C, R1: the macro table and nothing else. */
  const RELANDED_BY_149 = [createTable('support_macros')];

  /** Dropped by 145 and re-landed by no migration. */
  const STAYS_DROPPED = [
    createFunction('fn_admin_frontend_error_groups'),
    createFunction('fn_admin_frontend_error_detail'),
  ];

  const RELANDING = '148_support_tickets.sql';
  const RELANDING_C = '149_support_macros.sql';

  const statementsOf = (file: string) =>
    readFileSync(join(MIGRATIONS_DIR, file), 'utf8')
      .split('\n')
      .filter((line) => !line.trimStart().startsWith('--'))
      .join('\n');

  const laterMigrations = () =>
    readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .filter((f) => Number.parseInt(f.slice(0, 3), 10) > 145);

  it('no later migration other than the two authorized re-landings recreates anything 145 drops', () => {
    const offenders = laterMigrations()
      .filter((file) => file !== RELANDING && file !== RELANDING_C)
      .flatMap((file) => {
        const body = statementsOf(file);
        return [...RELANDED_BY_148, ...RELANDED_BY_149, ...STAYS_DROPPED]
          .filter((re) => re.test(body))
          .map((re) => `${file}: ${re}`);
      });

    expect(offenders).toEqual([]);
  });

  it('migration 148 recreates exactly the objects the A1 milestone re-lands, and nothing else 145 dropped', () => {
    expect(laterMigrations()).toContain(RELANDING);
    const body = statementsOf(RELANDING);

    const missing = RELANDED_BY_148.filter((re) => !re.test(body)).map(String);
    expect(missing).toEqual([]);

    const resurrected = [...RELANDED_BY_149, ...STAYS_DROPPED]
      .filter((re) => re.test(body))
      .map(String);
    expect(resurrected).toEqual([]);
  });

  it('migration 149 recreates exactly support_macros, and nothing else 145 dropped', () => {
    expect(laterMigrations()).toContain(RELANDING_C);
    const body = statementsOf(RELANDING_C);

    const missing = RELANDED_BY_149.filter((re) => !re.test(body)).map(String);
    expect(missing).toEqual([]);

    const resurrected = [...RELANDED_BY_148, ...STAYS_DROPPED]
      .filter((re) => re.test(body))
      .map(String);
    expect(resurrected).toEqual([]);
  });

  it('clears the 143 and 144 rows from the migration ledger', () => {
    expect(statements).toContain("'143_support_tickets.sql'");
    expect(statements).toContain("'144_admin_desk.sql'");
    expect(statements).toMatch(/DELETE FROM migrations/);
  });
});

describe('migration 145: every object 143 and 144 created is dropped', () => {
  const tables = [
    'support_tickets',
    'support_messages',
    'support_attachments',
    'support_ticket_events',
    'support_macros',
    'staff_audit_log',
  ];

  it.each(tables)('drops table %s', (table) => {
    expect(statements).toContain(`DROP TABLE IF EXISTS ${table} CASCADE;`);
  });

  /**
   * Signatures are matched in full: DROP FUNCTION without the argument list
   * fails on an overloaded name, and none of these may be dropped CASCADE.
   */
  const functions = [
    'public.fn_set_staff(TEXT, BOOLEAN, TEXT, TEXT)',
    'public.fn_guard_users_is_staff()',
    'public.fn_enqueue_support_attachment_deletion()',
    'public.fn_admin_frontend_error_groups(timestamptz, integer)',
    'public.fn_admin_frontend_error_detail(uuid)',
  ];

  it.each(functions)('drops function %s with its full signature', (fn) => {
    expect(statements).toContain(`DROP FUNCTION IF EXISTS ${fn};`);
  });

  it('drops the is_staff guard trigger before its function', () => {
    const trigger = statements.indexOf(
      'DROP TRIGGER IF EXISTS trg_users_is_staff_guard',
    );
    const fn = statements.indexOf(
      'DROP FUNCTION IF EXISTS public.fn_guard_users_is_staff',
    );

    expect(trigger).toBeGreaterThan(-1);
    expect(fn).toBeGreaterThan(trigger);
  });

  it('drops users.is_staff', () => {
    expect(statements).toContain(
      'ALTER TABLE users DROP COLUMN IF EXISTS is_staff',
    );
  });

  it('drops v_users before the column it selects', () => {
    const view = statements.indexOf('DROP VIEW IF EXISTS public.v_users');
    const column = statements.indexOf(
      'ALTER TABLE users DROP COLUMN IF EXISTS is_staff',
    );

    expect(view).toBeGreaterThan(-1);
    expect(column).toBeGreaterThan(view);
  });
});

describe('migration 145: safe on a scratch database', () => {
  it('guards every drop with IF EXISTS', () => {
    const unguarded = statements
      .split('\n')
      .filter((line) =>
        /^\s*DROP (TABLE|VIEW|FUNCTION|TRIGGER|INDEX|CONSTRAINT)\b/i.test(line),
      )
      .filter((line) => !/IF EXISTS/i.test(line));

    expect(unguarded).toEqual([]);
  });

  it('never CASCADEs a function drop', () => {
    const cascading = statements
      .split('\n')
      .filter((line) => /^\s*DROP FUNCTION/i.test(line))
      .filter((line) => /CASCADE/i.test(line));

    expect(cascading).toEqual([]);
  });

  it('guards the db_app grant on the role existing', () => {
    expect(statements).toMatch(
      /IF EXISTS \(SELECT 1 FROM pg_roles WHERE rolname = 'db_app'\)/,
    );
    expect(statements).toContain('GRANT SELECT ON v_users TO db_app');
  });

  it('restores ownership of the recreated view', () => {
    expect(statements).toContain('ALTER VIEW v_users OWNER TO db_owner');
  });
});

describe('migration 145: v_users is restored to the migration 070 definition', () => {
  /** The column list as written in the file under test. */
  const restored = statements
    .slice(statements.indexOf('CREATE VIEW public.v_users AS'))
    .slice(
      0,
      statements
        .slice(statements.indexOf('CREATE VIEW public.v_users AS'))
        .indexOf('FROM public.users u;'),
    );

  const source = readFileSync(
    join(MIGRATIONS_DIR, '070_add_user_disabled.sql'),
    'utf8',
  );
  const original = source
    .slice(source.indexOf('CREATE OR REPLACE VIEW public.v_users AS'))
    .slice(
      0,
      source
        .slice(source.indexOf('CREATE OR REPLACE VIEW public.v_users AS'))
        .indexOf('FROM public.users u;'),
    );

  const columnsOf = (block: string) =>
    block
      .replace(/CREATE (OR REPLACE )?VIEW public\.v_users AS\s*SELECT/, '')
      .split(',')
      .map((c) => c.trim())
      .filter(Boolean);

  it('selects exactly the columns migration 070 selected', () => {
    expect(columnsOf(restored)).toEqual(columnsOf(original));
  });

  it('does not select is_staff', () => {
    expect(columnsOf(restored)).not.toContain('is_staff');
  });
});

describe('migration 145: notifications_type_check matches the shared schema', () => {
  /**
   * app_update is client-side only: the frontend synthesises it and it is
   * never persisted, so it is the one member of the shared enum that is
   * deliberately absent from the database constraint.
   */
  const CLIENT_ONLY: readonly string[] = ['app_update'];

  /**
   * support_reply is back in the shared enum since the support modal A2
   * (`docs/plans/2026-09-06-support-modal-a2-milestone.md`, R1), admitted
   * by migration 148's restated CHECK, not by 145's: 145 dropped it, and a
   * forward-only runner never re-runs 145. The 148 half is held by
   * `integration-tests/support-schema.test.ts`.
   */
  const RE_ADMITTED_BY_148: readonly string[] = ['support_reply'];

  const constraintMembers = (() => {
    const start = statements.indexOf('CHECK (type IN (');
    const block = statements.slice(start, statements.indexOf('));', start));

    return [...block.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]).sort();
  })();

  const expectedMembers = NotificationTypeSchema.options
    .filter((t) => !CLIENT_ONLY.includes(t) && !RE_ADMITTED_BY_148.includes(t))
    .slice()
    .sort();

  it('admits every persisted type in NotificationTypeSchema that 148 did not re-admit', () => {
    expect(constraintMembers).toEqual(expectedMembers);
  });

  it('drops support_reply (148 re-admits it; the shared enum carries it again since A2)', () => {
    expect(constraintMembers).not.toContain('support_reply');
    expect(NotificationTypeSchema.options).toContain('support_reply');
  });

  it('keeps the two lifecycle types 143 first admitted', () => {
    // Reverting to the literal migration 079 list would drop these and
    // silently break inactive-account-removal.job.ts and
    // plaid-lapsed-reaper.job.ts, which insert them today.
    expect(constraintMembers).toContain('account_removal_notice');
    expect(constraintMembers).toContain('plaid_removal_scheduled');
  });

  it('restates the full list rather than a partial one', () => {
    expect(constraintMembers.length).toBe(expectedMembers.length);
    expect(constraintMembers).toContain('system');
  });
});
