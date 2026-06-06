#!/usr/bin/env bun
/**
 * One-time backfill — sanitize already-stored untrusted content.
 *
 * The ingest sanitizers (icon-set repository) and schema validators (theme font
 * names) only protect NEW writes. This script cleans rows that were persisted
 * before those controls existed, closing H5/M4/M6 for existing data.
 *
 * What it does (idempotent, batched, dry-runnable):
 *   1. icon_set_items.svg       — DOMPurify-sanitize; UPDATE only when changed.
 *   2. user_icon_overrides.svg  — same.
 *
 * Note on the SVG passes: DOMPurify normalizes serialization (e.g. `<path/>`
 * becomes `<path></path>`), so "changed" includes rows that were already safe
 * but not in canonical form, not only malicious ones. That is intentional and
 * idempotent — every stored SVG ends up in a known-safe canonical form, and a
 * second run changes nothing. Review the dry-run counts with that in mind.
 *   3. user_themes.theme_data   — normalize light/dark typography heading/body
 *      font names that fail the safe charset to 'system-ui'.
 *   4. icon_set_items.key       — REPORT keys that fail the PascalCase charset.
 *      Keys are referenced elsewhere, so they are flagged for manual repair, not
 *      auto-rewritten. (These only arise from the old AI-generated upsert path.)
 *
 * Note: updating user_themes.theme_data fires the theme-version trigger, so a
 * normalized theme gets a new version. Malicious font names should be ~zero, so
 * churn is minimal.
 *
 * HOW TO RUN (the user / CI runs this — Claude does not run prod jobs):
 *   Dry run (reports counts, writes nothing):
 *     cd apps/backend && bun run src/scripts/sanitize-stored-content.ts --dry-run
 *   Apply:
 *     cd apps/backend && bun run src/scripts/sanitize-stored-content.ts
 *
 *   Production via Cloud Run Job (standalone entrypoint):
 *     gcloud run jobs deploy sanitize-stored-content \
 *       --image us-central1-docker.pkg.dev/your-firebase-app/cloud-run-source-deploy/backend:<TAG> \
 *       --region us-central1 \
 *       --set-cloudsql-instances your-firebase-app:us-central1:your-app-prod \
 *       --set-env-vars "NODE_ENV=production,DATABASE_URL=<prod DATABASE_URL>" \
 *       --command bun --args run,src/scripts/sanitize-stored-content.ts
 *     gcloud run jobs execute sanitize-stored-content --region us-central1
 *   Always run --dry-run against staging first, verify the counts, then prod.
 *
 * Acceptance: afterwards, a scan of both SVG columns for onerror/<script/
 * <foreignObject returns zero rows, and no stored theme font name fails the
 * charset.
 */
import type postgres from 'postgres';
import { sanitizeSvg } from '../lib/svg-sanitizer';
import { isSafeFontName } from '@my-eb-app/shared';

const ZERO_UUID = '00000000-0000-0000-0000-000000000000';
const DEFAULT_BATCH_SIZE = 500;
const SAFE_FONT = 'system-ui';
// Same PascalCase charset as CreateIconSchema.key (Postgres regex form).
const ICON_KEY_PG_REGEX = '^[A-Z][a-zA-Z0-9]*$';

type SvgTable = 'icon_set_items' | 'user_icon_overrides';

interface SvgRow {
  id: string;
  svg: string | null;
}

interface ThemeRow {
  id: string;
  theme_data: ThemeData;
}

interface ThemeVariantData {
  typography?: { heading?: unknown; body?: unknown };
}
interface ThemeData {
  light?: ThemeVariantData;
  dark?: ThemeVariantData;
}

export interface BackfillCounts {
  iconSvg: { scanned: number; changed: number };
  overrideSvg: { scanned: number; changed: number };
  themeFonts: { scanned: number; changed: number };
  badIconKeys: Array<{ id: string; key: string }>;
}

// --- SVG columns -----------------------------------------------------------

function fetchSvgBatch(
  sql: postgres.Sql,
  table: SvgTable,
  after: string,
  limit: number,
): Promise<SvgRow[]> {
  // Literal table names (not a dynamic fragment) keep the query stable and the
  // small duplication is worth the clarity/testability.
  // row-security-ignore: one-time admin/maintenance backfill — it intentionally
  // scans every row across all owners and has no authenticated user context.
  return table === 'icon_set_items'
    ? sql<SvgRow[]>`
        SELECT id, svg FROM icon_set_items
        WHERE svg IS NOT NULL AND id > ${after}
        ORDER BY id LIMIT ${limit}`
    : sql<SvgRow[]>`
        SELECT id, svg FROM user_icon_overrides
        WHERE svg IS NOT NULL AND id > ${after}
        ORDER BY id LIMIT ${limit}`;
}

function updateSvg(
  sql: postgres.Sql,
  table: SvgTable,
  id: string,
  svg: string,
): Promise<unknown> {
  return table === 'icon_set_items'
    ? sql`UPDATE icon_set_items SET svg = ${svg} WHERE id = ${id}`
    : sql`UPDATE user_icon_overrides SET svg = ${svg} WHERE id = ${id}`;
}

async function backfillSvgColumn(
  sql: postgres.Sql,
  table: SvgTable,
  opts: { dryRun: boolean; batchSize: number },
): Promise<{ scanned: number; changed: number }> {
  let scanned = 0;
  let changed = 0;
  let after = ZERO_UUID;

  for (;;) {
    const rows = await fetchSvgBatch(sql, table, after, opts.batchSize);
    if (rows.length === 0) break;
    for (const row of rows) {
      scanned++;
      after = row.id;
      if (row.svg == null) continue;
      const clean = sanitizeSvg(row.svg);
      if (clean !== row.svg) {
        changed++;
        if (!opts.dryRun) await updateSvg(sql, table, row.id, clean);
      }
    }
    if (rows.length < opts.batchSize) break;
  }

  return { scanned, changed };
}

// --- Theme font names ------------------------------------------------------

/**
 * Replace any light/dark typography heading/body font name that fails the safe
 * charset with `system-ui`. Returns a new object and whether anything changed.
 */
export function normalizeThemeData(data: ThemeData): {
  data: ThemeData;
  changed: boolean;
} {
  let changed = false;
  // theme_data is plain JSON (jsonb), so a JSON round-trip is a safe deep clone.
  const next: ThemeData = JSON.parse(JSON.stringify(data)) as ThemeData;
  for (const variant of [next.light, next.dark]) {
    const typo = variant?.typography;
    if (!typo) continue;
    for (const key of ['heading', 'body'] as const) {
      const value = typo[key];
      if (typeof value === 'string' && !isSafeFontName(value)) {
        typo[key] = SAFE_FONT;
        changed = true;
      }
    }
  }
  return { data: next, changed };
}

async function backfillThemeFonts(
  sql: postgres.Sql,
  opts: { dryRun: boolean; batchSize: number },
): Promise<{ scanned: number; changed: number }> {
  let scanned = 0;
  let changed = 0;
  let after = ZERO_UUID;

  for (;;) {
    // row-security-ignore: one-time admin/maintenance backfill — it intentionally
    // scans every theme across all owners and has no authenticated user context.
    const rows = await sql<ThemeRow[]>`
      SELECT id, theme_data FROM user_themes
      WHERE id > ${after}
      ORDER BY id LIMIT ${opts.batchSize}`;
    if (rows.length === 0) break;
    for (const row of rows) {
      scanned++;
      after = row.id;
      const result = normalizeThemeData(row.theme_data);
      if (result.changed) {
        changed++;
        if (!opts.dryRun) {
          await sql`UPDATE user_themes SET theme_data = ${sql.json(
            result.data as unknown as Parameters<typeof sql.json>[0],
          )} WHERE id = ${row.id}`;
        }
      }
    }
    if (rows.length < opts.batchSize) break;
  }

  return { scanned, changed };
}

// --- Icon keys (report only) ----------------------------------------------

function reportBadIconKeys(
  sql: postgres.Sql,
): Promise<Array<{ id: string; key: string }>> {
  // sql-injection-ignore: ICON_KEY_PG_REGEX is a hardcoded constant, not input.
  return sql<Array<{ id: string; key: string }>>`
    SELECT id, key FROM icon_set_items
    WHERE key !~ ${ICON_KEY_PG_REGEX}
    ORDER BY id`;
}

// --- Orchestrator ----------------------------------------------------------

export async function sanitizeStoredContent(
  sql: postgres.Sql,
  opts: { dryRun?: boolean; batchSize?: number } = {},
): Promise<BackfillCounts> {
  const settings = {
    dryRun: opts.dryRun ?? false,
    batchSize: opts.batchSize ?? DEFAULT_BATCH_SIZE,
  };

  const iconSvg = await backfillSvgColumn(sql, 'icon_set_items', settings);
  const overrideSvg = await backfillSvgColumn(
    sql,
    'user_icon_overrides',
    settings,
  );
  const themeFonts = await backfillThemeFonts(sql, settings);
  const badIconKeys = await reportBadIconKeys(sql);

  return { iconSvg, overrideSvg, themeFonts, badIconKeys };
}

// --- CLI entrypoint --------------------------------------------------------

async function main(): Promise<void> {
  const dryRun = process.argv.includes('--dry-run');
  const { sql, closeConnection } = await import('../db/config');

  console.log(
    `[sanitize-stored-content] starting${dryRun ? ' (DRY RUN — no writes)' : ''}`,
  );
  const counts = await sanitizeStoredContent(sql, { dryRun });

  console.log('[sanitize-stored-content] done:');
  console.log(
    `  icon_set_items.svg:      scanned ${counts.iconSvg.scanned}, ${dryRun ? 'would change' : 'changed'} ${counts.iconSvg.changed}`,
  );
  console.log(
    `  user_icon_overrides.svg: scanned ${counts.overrideSvg.scanned}, ${dryRun ? 'would change' : 'changed'} ${counts.overrideSvg.changed}`,
  );
  console.log(
    `  user_themes fonts:       scanned ${counts.themeFonts.scanned}, ${dryRun ? 'would change' : 'changed'} ${counts.themeFonts.changed}`,
  );
  console.log(
    `  invalid icon keys (flagged for manual repair): ${counts.badIconKeys.length}`,
  );
  for (const bad of counts.badIconKeys) {
    console.log(`    - ${bad.id}: ${JSON.stringify(bad.key)}`);
  }

  await closeConnection();
}

// Run only when invoked directly (not when imported by a test).
if (import.meta.main) {
  main().catch((err) => {
    console.error('[sanitize-stored-content] failed:', err);
    process.exit(1);
  });
}
