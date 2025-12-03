import { sql } from './config';
import { readdir, readFile } from 'fs/promises';
import { join } from 'path';

interface Migration {
  id: number;
  name: string;
  executed_at: Date;
}

export async function createMigrationsTable() {
  await sql`
    CREATE TABLE IF NOT EXISTS migrations (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      executed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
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
  const executedNames = new Set(executed.map(m => m.name));

  // Support both unbundled (src/db/migrate.ts) and bundled (dist/migrate.js) paths
  const migrationsDir = import.meta.dir.endsWith('/dist')
    ? join(import.meta.dir, '../migrations') // bundled: dist/ -> migrations/
    : join(import.meta.dir, '../../migrations'); // unbundled: src/db/ -> migrations/
  console.log(`📂 Looking for migrations in: ${migrationsDir}`);
  const files = await readdir(migrationsDir);
  const sqlFiles = files.filter(f => f.endsWith('.sql')).sort();

  let migrationsRun = 0;

  for (const file of sqlFiles) {
    if (!executedNames.has(file)) {
      console.log(`📝 Running migration: ${file}`);
      const buffer = await readFile(join(migrationsDir, file));
      const content = buffer.toString('utf-8');

      // Execute the migration in a transaction
      await sql.begin(async sql => {
        // Try to switch to db_owner for unified ownership
        // This ensures all new tables are owned by the group role
        // Use SET LOCAL so it only lasts for this transaction
        try {
          await sql`SET LOCAL ROLE db_owner`;
        } catch (error) {
          // Role doesn't exist yet (e.g. running the migration that creates it), 
          // or we don't have permission. Proceed as current user.
          // Log at debug level so we can verify behavior if needed
          const msg = error instanceof Error ? error.message : String(error);
          console.log(`ℹ️  Running migration as current user (could not switch to db_owner: ${msg})`);
        }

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
    .catch(error => {
      console.error('Migration failed:', error);
      sql.end();
      process.exit(1);
    });
}