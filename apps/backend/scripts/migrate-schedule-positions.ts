#!/usr/bin/env bun
/**
 * Interactive Data Migration: Schedule-Independent Positions
 *
 * This script migrates position DATA from item-level to schedule-level storage.
 * Schema changes are handled by SQL migration 069_schedule_independent_positions.sql.
 *
 * It runs the ENTIRE migration in a single transaction with user confirmation
 * before COMMIT, allowing safe rollback if any issues are detected.
 *
 * SAFETY FEATURES:
 * 1. Single transaction - all changes or none
 * 2. Preview of all changes before commit
 * 3. User confirmation required before COMMIT
 * 4. Automatic ROLLBACK on any error or user abort
 *
 * PREREQUISITES:
 * 1. SQL migration 069 must be deployed first (creates schema)
 *
 * 2. Start Cloud SQL Proxy in another terminal:
 *    cloud-sql-proxy your-firebase-app:us-central1:your-app-prod --port 5433 --auto-iam-authn
 *
 * 3. Run this script:
 *    DATABASE_URL=postgresql://YOUR_EMAIL@localhost:5433/my-eb-app bun run apps/backend/scripts/migrate-schedule-positions.ts
 *
 * WHAT IT DOES:
 * Phase 1: Verify schema exists (from SQL migration 069)
 * Phase 2: Migrate single-schedule items (1:1 mapping)
 * Phase 3: Migrate multi-schedule items (recalculate positions)
 * Phase 4: Invalidate undo for multi-schedule history records
 * Phase 5: Show summary and wait for confirmation
 */

import postgres from 'postgres';
import * as readline from 'readline';

// ============================================================================
// CONFIGURATION
// ============================================================================

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error('ERROR: DATABASE_URL environment variable is required');
  console.error('Example: DATABASE_URL=postgresql://your-email@localhost:5433/my-eb-app bun run ...');
  process.exit(1);
}

const sql = postgres(connectionString, {
  max: 1,
  idle_timeout: 60,
  connect_timeout: 30,
});

// ============================================================================
// UTILITY FUNCTIONS
// ============================================================================

function prompt(question: string): Promise<string> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rl = readline.createInterface({ input: process.stdin as any, output: process.stdout as any });

  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer);
    });
  });
}

interface ScheduleInfo {
  id: string;
  itemId: string;
  isRepeating: boolean;
  isWeekly: boolean;
  intervalEvery: number | null;
  oneTimeDate: Date | null;
  startDate: Date | null;
  endDate: Date | null;
  monthlyDates: number[];
  weekDays: number[];
}

interface EventInfo {
  scheduleId: string;
  schedulePosition: number;
  globalPosition: number;
  dueDate: Date;
}

/**
 * Generate event positions for multi-schedule items using the same logic as ItemEventCalculator.
 * This maps global positions to schedule-local positions.
 */
function generateEventMappings(schedules: ScheduleInfo[]): EventInfo[] {
  const events: EventInfo[] = [];
  const endOfForecast = new Date('2100-12-31T12:00:00Z');

  // Generate events for each schedule with schedule-local positions
  const scheduleEvents: Array<{ scheduleId: string; schedulePos: number; date: Date }> = [];

  for (const schedule of schedules) {
    let schedulePos = 1; // Positions start at 1 in the current system

    if (!schedule.isRepeating) {
      // One-time event
      if (schedule.oneTimeDate) {
        scheduleEvents.push({
          scheduleId: schedule.id,
          schedulePos,
          date: schedule.oneTimeDate,
        });
      }
      continue;
    }

    // Repeating schedule
    const increment = schedule.intervalEvery || 1;
    const begDate = schedule.startDate || new Date('2020-01-01');
    const endDate = schedule.endDate || endOfForecast;

    if (schedule.isWeekly && schedule.weekDays.length > 0) {
      // Weekly schedule
      const weekDays = [...schedule.weekDays].sort((a, b) => a - b);
      let currentDate = new Date(begDate);

      while (currentDate <= endDate && currentDate <= endOfForecast) {
        for (const day of weekDays) {
          // Calculate the date for this weekday in the current week
          const weekStart = new Date(currentDate);
          weekStart.setDate(weekStart.getDate() - weekStart.getDay());
          const eventDate = new Date(weekStart);
          eventDate.setDate(eventDate.getDate() + (day - 1)); // day is 1-indexed (1=Sunday)

          if (eventDate >= begDate && eventDate <= endDate && eventDate <= endOfForecast) {
            scheduleEvents.push({
              scheduleId: schedule.id,
              schedulePos: schedulePos++,
              date: eventDate,
            });
          }
        }
        // Move to next interval
        currentDate.setDate(currentDate.getDate() + 7 * increment);
      }
    } else if (!schedule.isWeekly && schedule.monthlyDates.length > 0) {
      // Monthly schedule
      const monthDates = [...schedule.monthlyDates].sort((a, b) => a - b);
      let currentDate = new Date(begDate);
      currentDate.setDate(1); // Start at beginning of month

      while (currentDate <= endDate && currentDate <= endOfForecast) {
        for (const dayOfMonth of monthDates) {
          const eventDate = new Date(currentDate);
          // Handle last day of month (32)
          if (dayOfMonth === 32) {
            eventDate.setMonth(eventDate.getMonth() + 1);
            eventDate.setDate(0); // Last day of previous month
          } else {
            const lastDay = new Date(eventDate.getFullYear(), eventDate.getMonth() + 1, 0).getDate();
            eventDate.setDate(Math.min(dayOfMonth, lastDay));
          }

          if (eventDate >= begDate && eventDate <= endDate && eventDate <= endOfForecast) {
            scheduleEvents.push({
              scheduleId: schedule.id,
              schedulePos: schedulePos++,
              date: eventDate,
            });
          }
        }
        // Move to next interval (months)
        currentDate.setMonth(currentDate.getMonth() + increment);
      }
    }
  }

  // Sort all events chronologically (merge from all schedules)
  scheduleEvents.sort((a, b) => a.date.getTime() - b.date.getTime());

  // Assign global positions based on chronological order
  let globalPos = 1;
  for (const event of scheduleEvents) {
    events.push({
      scheduleId: event.scheduleId,
      schedulePosition: event.schedulePos,
      globalPosition: globalPos++,
      dueDate: event.date,
    });
  }

  return events;
}

// ============================================================================
// MIGRATION FUNCTIONS
// ============================================================================

interface MigrationStats {
  singleScheduleItemsMigrated: number;
  multiScheduleItemsMigrated: number;
  resolvedPositionsMigrated: number;
  deletedPositionsMigrated: number;
  historyUndoDisabled: number;
  changesUpdated: number;
  transactionsUpdated: number;
  historyUpdated: number;
}

async function runMigration(tx: postgres.TransactionSql): Promise<MigrationStats> {
  const stats: MigrationStats = {
    singleScheduleItemsMigrated: 0,
    multiScheduleItemsMigrated: 0,
    resolvedPositionsMigrated: 0,
    deletedPositionsMigrated: 0,
    historyUndoDisabled: 0,
    changesUpdated: 0,
    transactionsUpdated: 0,
    historyUpdated: 0,
  };

  console.log('\n' + '='.repeat(70));
  console.log('PHASE 1: Verify Schema (from SQL migration 069)');
  console.log('='.repeat(70));

  // Verify schema was created by SQL migration
  const [schemaCheck] = await tx`
    SELECT
      EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'schedule_resolved_positions') as has_resolved_table,
      EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'schedule_deleted_positions') as has_deleted_table,
      EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'history' AND column_name = 'schedule_id') as has_history_schedule_id,
      EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'item_resolved_positions') as has_old_resolved_table,
      EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'item_deleted_positions') as has_old_deleted_table
  `;

  if (!schemaCheck.has_resolved_table || !schemaCheck.has_deleted_table) {
    throw new Error(
      'Schema not found. Run SQL migration 069_schedule_independent_positions.sql first.\n' +
      'This script only migrates DATA, not schema.'
    );
  }

  console.log('\n✅ Schema verified (created by SQL migration 069)');
  console.log(`   - schedule_resolved_positions table: exists`);
  console.log(`   - schedule_deleted_positions table: exists`);
  console.log(`   - history.schedule_id column: ${schemaCheck.has_history_schedule_id ? 'exists' : 'missing'}`);

  if (!schemaCheck.has_old_resolved_table && !schemaCheck.has_old_deleted_table) {
    console.log('\n⚠️  Old position tables already dropped. Data migration may have already completed.');
  }

  console.log('\n' + '='.repeat(70));
  console.log('PHASE 2: Migrate Single-Schedule Items');
  console.log('='.repeat(70));

  // Find single-schedule items with positions to migrate
  const singleScheduleItems = await tx`
    WITH single_schedule_items AS (
      SELECT i.id as item_id
      FROM items i
      INNER JOIN schedules s ON s.item_id = i.id
      GROUP BY i.id
      HAVING COUNT(s.id) = 1
    ),
    items_with_positions AS (
      SELECT item_id FROM item_resolved_positions
      UNION
      SELECT item_id FROM item_deleted_positions
    )
    SELECT ssi.item_id, s.id as schedule_id
    FROM single_schedule_items ssi
    INNER JOIN items_with_positions iwp ON iwp.item_id = ssi.item_id
    INNER JOIN schedules s ON s.item_id = ssi.item_id
  `;

  console.log(`\n📊 Found ${singleScheduleItems.length} single-schedule items with positions to migrate\n`);

  for (const item of singleScheduleItems) {
    // Migrate resolved positions
    const resolved = await tx`
      INSERT INTO schedule_resolved_positions (schedule_id, position, resolved_at)
      SELECT ${item.schedule_id}, position, resolved_at
      FROM item_resolved_positions
      WHERE item_id = ${item.item_id}
      ON CONFLICT DO NOTHING
      RETURNING position
    `;
    stats.resolvedPositionsMigrated += resolved.length;

    // Migrate deleted positions
    const deleted = await tx`
      INSERT INTO schedule_deleted_positions (schedule_id, position, deleted_at)
      SELECT ${item.schedule_id}, position, deleted_at
      FROM item_deleted_positions
      WHERE item_id = ${item.item_id}
      ON CONFLICT DO NOTHING
      RETURNING position
    `;
    stats.deletedPositionsMigrated += deleted.length;

    // Update item_event_changes with schedule_id
    const changes = await tx`
      UPDATE item_event_changes
      SET schedule_id = ${item.schedule_id}
      WHERE item_id = ${item.item_id} AND schedule_id IS NULL
      RETURNING id
    `;
    stats.changesUpdated += changes.length;

    // Update transactions with schedule_id
    const txUpdates = await tx`
      UPDATE transactions
      SET schedule_id = ${item.schedule_id}
      WHERE item_id = ${item.item_id} AND schedule_id IS NULL
      RETURNING id
    `;
    stats.transactionsUpdated += txUpdates.length;

    // Update history with schedule_id
    const histUpdates = await tx`
      UPDATE history
      SET schedule_id = ${item.schedule_id}
      WHERE item_id = ${item.item_id} AND schedule_id IS NULL
      RETURNING id
    `;
    stats.historyUpdated += histUpdates.length;

    // Update transaction_hashes with schedule_id
    await tx`
      UPDATE transaction_hashes
      SET schedule_id = ${item.schedule_id}
      WHERE item_id = ${item.item_id} AND schedule_id IS NULL
    `;

    stats.singleScheduleItemsMigrated++;
  }

  console.log(`✅ Migrated ${stats.singleScheduleItemsMigrated} single-schedule items`);
  console.log(`   - ${stats.resolvedPositionsMigrated} resolved positions`);
  console.log(`   - ${stats.deletedPositionsMigrated} deleted positions`);

  console.log('\n' + '='.repeat(70));
  console.log('PHASE 3: Migrate Multi-Schedule Items');
  console.log('='.repeat(70));

  // Find multi-schedule items with positions to migrate
  const multiScheduleItems = await tx`
    WITH multi_schedule_items AS (
      SELECT i.id as item_id, i.name as item_name
      FROM items i
      INNER JOIN schedules s ON s.item_id = i.id
      GROUP BY i.id
      HAVING COUNT(s.id) > 1
    ),
    items_with_positions AS (
      SELECT item_id FROM item_resolved_positions
      UNION
      SELECT item_id FROM item_deleted_positions
    )
    SELECT msi.item_id, msi.item_name
    FROM multi_schedule_items msi
    INNER JOIN items_with_positions iwp ON iwp.item_id = msi.item_id
  `;

  console.log(`\n📊 Found ${multiScheduleItems.length} multi-schedule items with positions to migrate\n`);

  for (const item of multiScheduleItems) {
    console.log(`\n📌 Processing: ${item.item_name} (${item.item_id})`);

    // Get schedules for this item
    const schedules = await tx`
      SELECT
        s.id,
        s.item_id,
        s.is_repeating,
        s.is_weekly,
        s.interval_every,
        s.one_time_date,
        s.start_date,
        s.end_date,
        COALESCE(
          (SELECT array_agg(day_of_month ORDER BY day_of_month)
           FROM schedule_monthly_dates WHERE schedule_id = s.id),
          ARRAY[]::int[]
        ) as monthly_dates,
        COALESCE(
          (SELECT array_agg(day_of_week ORDER BY day_of_week)
           FROM schedule_weekdays WHERE schedule_id = s.id),
          ARRAY[]::int[]
        ) as week_days
      FROM schedules s
      WHERE s.item_id = ${item.item_id}
      ORDER BY s.id
    `;

    console.log(`   Found ${schedules.length} schedules`);

    // Convert to ScheduleInfo format
    const scheduleInfos: ScheduleInfo[] = schedules.map(s => ({
      id: s.id,
      itemId: s.item_id,
      isRepeating: s.is_repeating,
      isWeekly: s.is_weekly,
      intervalEvery: s.interval_every,
      oneTimeDate: s.one_time_date,
      startDate: s.start_date,
      endDate: s.end_date,
      monthlyDates: s.monthly_dates || [],
      weekDays: s.week_days || [],
    }));

    // Generate event mappings
    const mappings = generateEventMappings(scheduleInfos);
    console.log(`   Generated ${mappings.length} event mappings`);

    // Get resolved positions to migrate
    const resolvedPositions = await tx`
      SELECT position FROM item_resolved_positions
      WHERE item_id = ${item.item_id}
    `;

    // Get deleted positions to migrate
    const deletedPositions = await tx`
      SELECT position FROM item_deleted_positions
      WHERE item_id = ${item.item_id}
    `;

    console.log(`   Positions to migrate: ${resolvedPositions.length} resolved, ${deletedPositions.length} deleted`);

    // Map and migrate resolved positions
    for (const rp of resolvedPositions) {
      const mapping = mappings.find(m => m.globalPosition === rp.position);
      if (mapping) {
        await tx`
          INSERT INTO schedule_resolved_positions (schedule_id, position)
          VALUES (${mapping.scheduleId}, ${mapping.schedulePosition})
          ON CONFLICT DO NOTHING
        `;
        stats.resolvedPositionsMigrated++;
      } else {
        console.log(`   ⚠️  No mapping found for resolved position ${rp.position}`);
      }
    }

    // Map and migrate deleted positions
    for (const dp of deletedPositions) {
      const mapping = mappings.find(m => m.globalPosition === dp.position);
      if (mapping) {
        await tx`
          INSERT INTO schedule_deleted_positions (schedule_id, position)
          VALUES (${mapping.scheduleId}, ${mapping.schedulePosition})
          ON CONFLICT DO NOTHING
        `;
        stats.deletedPositionsMigrated++;
      } else {
        console.log(`   ⚠️  No mapping found for deleted position ${dp.position}`);
      }
    }

    // Update item_event_changes with mapped schedule_id and position
    const changes = await tx`
      SELECT id, position FROM item_event_changes
      WHERE item_id = ${item.item_id} AND schedule_id IS NULL
    `;

    for (const change of changes) {
      const mapping = mappings.find(m => m.globalPosition === change.position);
      if (mapping) {
        await tx`
          UPDATE item_event_changes
          SET schedule_id = ${mapping.scheduleId}, position = ${mapping.schedulePosition}
          WHERE id = ${change.id}
        `;
        stats.changesUpdated++;
      }
    }

    // Update transactions with mapped schedule_id and position
    const txs = await tx`
      SELECT id, position FROM transactions
      WHERE item_id = ${item.item_id} AND schedule_id IS NULL
    `;

    for (const txRecord of txs) {
      const mapping = mappings.find(m => m.globalPosition === txRecord.position);
      if (mapping) {
        await tx`
          UPDATE transactions
          SET schedule_id = ${mapping.scheduleId}, position = ${mapping.schedulePosition}
          WHERE id = ${txRecord.id}
        `;
        stats.transactionsUpdated++;
      }
    }

    // Update history with mapped schedule_id and position
    const histRecords = await tx`
      SELECT id, position FROM history
      WHERE item_id = ${item.item_id} AND schedule_id IS NULL
    `;

    for (const hist of histRecords) {
      const mapping = mappings.find(m => m.globalPosition === hist.position);
      if (mapping) {
        await tx`
          UPDATE history
          SET schedule_id = ${mapping.scheduleId}, position = ${mapping.schedulePosition}
          WHERE id = ${hist.id}
        `;
        stats.historyUpdated++;
      }
    }

    stats.multiScheduleItemsMigrated++;
    console.log(`   ✅ Migrated successfully`);
  }

  console.log('\n' + '='.repeat(70));
  console.log('PHASE 4: Disable Undo for Multi-Schedule History');
  console.log('='.repeat(70));

  // Invalidate undo for all history items of multi-schedule items
  // The schedule_hash was computed from ALL schedules,
  // so it can never match a single-schedule hash
  const undoDisabled = await tx`
    WITH multi_schedule_items AS (
      SELECT i.id
      FROM items i
      INNER JOIN schedules s ON s.item_id = i.id
      GROUP BY i.id
      HAVING COUNT(s.id) > 1
    )
    UPDATE history h
    SET schedule_hash = NULL
    FROM multi_schedule_items msi
    WHERE h.item_id = msi.id AND h.schedule_hash IS NOT NULL
    RETURNING h.id
  `;

  stats.historyUndoDisabled = undoDisabled.length;
  console.log(`\n⚠️  Disabled undo for ${stats.historyUndoDisabled} history records (multi-schedule items)`);

  return stats;
}

// ============================================================================
// MAIN EXECUTION
// ============================================================================

async function main() {
  console.log('\n' + '═'.repeat(70));
  console.log('  SCHEDULE-INDEPENDENT POSITIONS MIGRATION');
  console.log('  Interactive Migration Script with Transaction Safety');
  console.log('═'.repeat(70));
  console.log('\n📋 This migration will run in a SINGLE TRANSACTION.');
  console.log('   You will see a preview of all changes before committing.');
  console.log('   Type "COMMIT" to save changes, anything else to rollback.\n');

  // Verify connection
  try {
    await sql`SELECT 1`;
    console.log('✅ Connected to database successfully\n');
  } catch (error) {
    console.error('❌ Failed to connect to database:', (error as Error).message);
    console.error('\nMake sure Cloud SQL Proxy is running:');
    console.error('  cloud-sql-proxy your-firebase-app:us-central1:your-app-prod --port 5433 --auto-iam-authn\n');
    process.exit(1);
  }

  // Show pre-migration analysis
  console.log('─'.repeat(70));
  console.log('PRE-MIGRATION ANALYSIS');
  console.log('─'.repeat(70));

  const [totalItems] = await sql`SELECT COUNT(*)::int as count FROM items`;
  console.log(`Total items: ${totalItems.count}`);

  const scheduleDistribution = await sql`
    SELECT
      CASE WHEN schedule_count = 1 THEN 'single' ELSE 'multi' END as type,
      COUNT(*)::int as count
    FROM (
      SELECT i.id, COUNT(s.id)::int as schedule_count
      FROM items i
      LEFT JOIN schedules s ON s.item_id = i.id
      GROUP BY i.id
    ) sub
    GROUP BY 1
  `;

  const singleSchedule = scheduleDistribution.find(r => r.type === 'single')?.count || 0;
  const multiSchedule = scheduleDistribution.find(r => r.type === 'multi')?.count || 0;

  console.log(`Single-schedule items: ${singleSchedule}`);
  console.log(`Multi-schedule items: ${multiSchedule}`);

  const [resolvedStats] = await sql`
    SELECT COUNT(DISTINCT item_id)::int as items, COUNT(*)::int as positions
    FROM item_resolved_positions
  `;
  const [deletedStats] = await sql`
    SELECT COUNT(DISTINCT item_id)::int as items, COUNT(*)::int as positions
    FROM item_deleted_positions
  `;

  console.log(`\nItems with resolved positions: ${resolvedStats.items} (${resolvedStats.positions} total)`);
  console.log(`Items with deleted positions: ${deletedStats.items} (${deletedStats.positions} total)`);

  const [historyWithHash] = await sql`
    SELECT COUNT(*)::int as count FROM history WHERE schedule_hash IS NOT NULL
  `;
  console.log(`\nHistory records with undo enabled: ${historyWithHash.count}`);

  // Confirm before proceeding
  const proceed = await prompt('\n🚀 Ready to start migration? (yes/no): ');
  if (proceed.toLowerCase() !== 'yes') {
    console.log('\n❌ Migration cancelled by user\n');
    await sql.end();
    process.exit(0);
  }

  // Run migration in transaction
  let migrationStats: MigrationStats | null = null;
  let committed = false;

  try {
    await sql.begin(async (tx) => {
      migrationStats = await runMigration(tx);

      // Show summary
      console.log('\n' + '═'.repeat(70));
      console.log('  MIGRATION SUMMARY');
      console.log('═'.repeat(70));
      console.log('\n📊 Changes made (NOT YET COMMITTED):');
      console.log(`\n   Single-schedule items migrated: ${migrationStats.singleScheduleItemsMigrated}`);
      console.log(`   Multi-schedule items migrated: ${migrationStats.multiScheduleItemsMigrated}`);
      console.log(`\n   Resolved positions migrated: ${migrationStats.resolvedPositionsMigrated}`);
      console.log(`   Deleted positions migrated: ${migrationStats.deletedPositionsMigrated}`);
      console.log(`\n   Item event changes updated: ${migrationStats.changesUpdated}`);
      console.log(`   Transactions updated: ${migrationStats.transactionsUpdated}`);
      console.log(`   History records updated: ${migrationStats.historyUpdated}`);
      console.log(`   History undo disabled: ${migrationStats.historyUndoDisabled}`);

      // Verify data integrity
      console.log('\n' + '─'.repeat(70));
      console.log('DATA INTEGRITY CHECK');
      console.log('─'.repeat(70));

      const [newResolved] = await tx`
        SELECT COUNT(*)::int as count FROM schedule_resolved_positions
      `;
      const [newDeleted] = await tx`
        SELECT COUNT(*)::int as count FROM schedule_deleted_positions
      `;

      console.log(`\nNew schedule_resolved_positions: ${newResolved.count}`);
      console.log(`New schedule_deleted_positions: ${newDeleted.count}`);

      const expectedResolved = resolvedStats.positions;
      const expectedDeleted = deletedStats.positions;

      if (newResolved.count !== expectedResolved) {
        console.log(`⚠️  Warning: Expected ${expectedResolved} resolved positions, got ${newResolved.count}`);
      } else {
        console.log(`✅ Resolved positions count matches`);
      }

      if (newDeleted.count !== expectedDeleted) {
        console.log(`⚠️  Warning: Expected ${expectedDeleted} deleted positions, got ${newDeleted.count}`);
      } else {
        console.log(`✅ Deleted positions count matches`);
      }

      console.log('\n' + '═'.repeat(70));
      console.log('  CONFIRMATION REQUIRED');
      console.log('═'.repeat(70));
      console.log('\n⚠️  All changes are pending in a transaction.');
      console.log('   Type "COMMIT" (all caps) to save changes.');
      console.log('   Type anything else to ROLLBACK and discard all changes.\n');

      const confirmation = await prompt('Enter your choice: ');

      if (confirmation !== 'COMMIT') {
        console.log('\n🔙 Rolling back all changes...');
        throw new Error('USER_ABORT: Migration cancelled by user');
      }

      committed = true;
      console.log('\n💾 Committing transaction...');
    });

    if (committed) {
      console.log('\n✅ Migration completed successfully!');
      console.log('\n📋 Next steps:');
      console.log('   1. Deploy updated backend code with schedule-level position support');
      console.log('   2. Deploy updated frontend code');
      console.log('   3. After verification, run cleanup migration to drop old tables:');
      console.log('      - DROP TABLE item_resolved_positions;');
      console.log('      - DROP TABLE item_deleted_positions;');
    }
  } catch (error) {
    const errorMessage = (error as Error).message;
    if (errorMessage.includes('USER_ABORT')) {
      console.log('\n❌ Migration rolled back. No changes were made to the database.\n');
    } else {
      console.error('\n❌ Migration failed with error:', errorMessage);
      console.log('   All changes have been rolled back.\n');
    }
  }

  await sql.end();
  process.exit(committed ? 0 : 1);
}

// Run
main().catch(console.error);
