/**
 * Database Migration Runner
 *
 * SECURITY: This file is admin-only code that runs database migrations.
 * All SQL injection and TOCTOU warnings are intentional:
 * - sql.unsafe() is required to execute raw SQL migration files
 * - Check-then-act patterns are for role existence checks, not authorization
 *
 * security-ignore
 */
import { sql } from './config';
import { readdir, readFile } from 'fs/promises';
import { join } from 'path';

interface Migration {
  id: number;
  name: string;
  executed_at: Date;
}

export async function createMigrationsTable() {
  // Match the role-switching pattern of the per-migration loop below: if
  // db_owner exists, create the migrations table AS db_owner so it's owned
  // by db_owner. Otherwise the per-migration `INSERT INTO migrations` (which
  // runs after `SET LOCAL ROLE db_owner`) would fail — db_owner would not
  // have INSERT privilege on a table owned by the connecting role.
  await sql.begin(async (tx) => {
    const [{ exists }] = await tx<[{ exists: boolean }]>`
      SELECT EXISTS (
        SELECT FROM pg_catalog.pg_roles WHERE rolname = 'db_owner'
      ) as exists
    `;

    if (exists) {
      // toctou-ignore: Not an auth check — switching role to ensure new table ownership
      await tx`SET LOCAL ROLE db_owner`;
    }

    await tx`
      CREATE TABLE IF NOT EXISTS migrations (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        executed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;
  });
}

export async function getMigrationsExecuted(): Promise<Migration[]> {
  return await sql<Migration[]>`
    SELECT * FROM migrations ORDER BY id
  `;
}

export async function markMigrationExecuted(name: string) {
  await sql`
    INSERT INTO migrations (name) VALUES (${name})
  `;
}

export async function runMigrations() {
  console.log('🔄 Running migrations...');

  await createMigrationsTable();

  const executed = await getMigrationsExecuted();
  const executedNames = new Set(executed.map((m) => m.name));

  // Support both unbundled (src/db/migrate.ts) and bundled (dist/migrate.js) paths
  const migrationsDir = import.meta.dir.endsWith('/dist')
    ? join(import.meta.dir, '../migrations') // bundled: dist/ -> migrations/
    : join(import.meta.dir, '../../migrations'); // unbundled: src/db/ -> migrations/
  console.log(`📂 Looking for migrations in: ${migrationsDir}`);
  const files = await readdir(migrationsDir);
  const sqlFiles = files.filter((f) => f.endsWith('.sql')).sort();

  let migrationsRun = 0;

  for (const file of sqlFiles) {
    if (!executedNames.has(file)) {
      console.log(`📝 Running migration: ${file}`);
      const buffer = await readFile(join(migrationsDir, file));
      const content = buffer.toString('utf-8');

      // Execute the migration in a transaction
      await sql.begin(async (sql) => {
        // The shared pool config sets statement_timeout/
        // idle_in_transaction_session_timeout as request-path backstops
        // (B-M6); migrations legitimately run long statements (e.g. index
        // builds across 128 partition leaves), so lift both for this
        // transaction only.
        await sql`SET LOCAL statement_timeout = 0`;
        await sql`SET LOCAL idle_in_transaction_session_timeout = 0`;

        // Check if db_owner role exists before trying to switch to it
        // This avoids aborting the transaction with a failed SET ROLE
        // toctou-ignore: Not an auth check - just checking if db_owner role exists before SET ROLE
        const [{ exists }] = await sql<[{ exists: boolean }]>`
          SELECT EXISTS (
            SELECT FROM pg_catalog.pg_roles WHERE rolname = 'db_owner'
          ) as exists
        `;

        if (exists) {
          // Switch to db_owner for unified ownership
          // This ensures all new tables are owned by the group role
          // Use SET LOCAL so it only lasts for this transaction
          await sql`SET LOCAL ROLE db_owner`;
        } else {
          console.log(
            `ℹ️  Running migration as current user (db_owner role does not exist yet)`,
          );
        }

        // sql-injection-ignore: Migration content is trusted SQL from version-controlled files
        await sql.unsafe(content);
        await sql`INSERT INTO migrations (name) VALUES (${file})`;
      });

      console.log(`✅ Completed: ${file}`);
      migrationsRun++;
    }
  }

  if (migrationsRun === 0) {
    console.log('✨ All migrations are up to date');
  } else {
    console.log(`✅ Ran ${migrationsRun} migration(s) successfully`);
  }
}

// Function to rollback the last migration (useful for development)
export async function rollbackLastMigration() {
  const migrations = await getMigrationsExecuted();

  if (migrations.length === 0) {
    console.log('No migrations to rollback');
    return;
  }

  const lastMigration = migrations[migrations.length - 1];
  console.log(`Rolling back migration: ${lastMigration.name}`);

  // Note: This would need corresponding down migrations to work properly
  // For now, we'll just remove the record from the migrations table
  await sql`DELETE FROM migrations WHERE id = ${lastMigration.id}`;

  console.log(`Rolled back: ${lastMigration.name}`);
}

// Run if called directly
if (import.meta.main) {
  runMigrations()
    .then(() => sql.end())
    .catch((error) => {
      console.error('Migration failed:', error);
      sql.end();
      process.exit(1);
    });
}
