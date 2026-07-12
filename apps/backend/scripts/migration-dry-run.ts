#!/usr/bin/env bun
/**
 * Dry-run analysis for schedule-independent positions migration
 *
 * This script performs READ-ONLY queries to analyze:
 * 1. How many single-schedule vs multi-schedule items exist
 * 2. Which items have resolved/deleted positions that need migration
 * 3. Sample position mappings for multi-schedule items
 *
 * Usage:
 *   DATABASE_URL=postgresql://user@localhost:5433/my-eb-app bun run apps/backend/scripts/migration-dry-run.ts
 */

import postgres from 'postgres';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error('ERROR: DATABASE_URL environment variable is required');
  console.error(
    'Example: DATABASE_URL=postgresql://your-email@localhost:5433/my-eb-app bun run ...',
  );
  process.exit(1);
}

const sql = postgres(connectionString, {
  max: 1,
  idle_timeout: 10,
  connect_timeout: 30,
});

interface AnalysisResult {
  totalItems: number;
  singleScheduleItems: number;
  multiScheduleItems: number;
  itemsWithResolvedPositions: number;
  itemsWithDeletedPositions: number;
  singleScheduleWithPositions: number;
  multiScheduleWithPositions: number;
  totalResolvedPositions: number;
  totalDeletedPositions: number;
  totalItemEventChanges: number;
  totalTransactions: number;
  totalHistoryRecords: number;
  multiScheduleSamples: Array<{
    itemId: string;
    itemName: string;
    scheduleCount: number;
    resolvedCount: number;
    deletedCount: number;
  }>;
}

async function runAnalysis(): Promise<AnalysisResult> {
  console.log(
    '\n📊 Schedule-Independent Positions Migration - Dry Run Analysis\n',
  );
  console.log('='.repeat(70));
  console.log('This is a READ-ONLY analysis. No data will be modified.\n');

  // 1. Total items
  const [totalItemsResult] =
    await sql`SELECT COUNT(*)::int as count FROM flows`;
  console.log(`Total items: ${totalItemsResult.count}`);

  // 2. Items by schedule count
  const scheduleDistribution = await sql`
    SELECT
      CASE
        WHEN schedule_count = 1 THEN 'single'
        ELSE 'multi'
      END as type,
      COUNT(*)::int as count
    FROM (
      SELECT i.id, COUNT(s.id)::int as schedule_count
      FROM flows i
      LEFT JOIN schedules s ON s.flow_id = i.id
      GROUP BY i.id
    ) sub
    GROUP BY 1
  `;

  const singleSchedule =
    scheduleDistribution.find((r) => r.type === 'single')?.count || 0;
  const multiSchedule =
    scheduleDistribution.find((r) => r.type === 'multi')?.count || 0;

  console.log(`\n📦 Items by schedule count:`);
  console.log(`   Single-schedule items: ${singleSchedule}`);
  console.log(`   Multi-schedule items: ${multiSchedule}`);

  // 3. Items with resolved/deleted positions
  const [resolvedStats] = await sql`
    SELECT
      COUNT(DISTINCT flow_id)::int as items_with_resolved,
      COUNT(*)::int as total_resolved
    FROM item_resolved_positions
  `;

  const [deletedStats] = await sql`
    SELECT
      COUNT(DISTINCT flow_id)::int as items_with_deleted,
      COUNT(*)::int as total_deleted
    FROM item_deleted_positions
  `;

  console.log(`\n✅ Resolved positions:`);
  console.log(
    `   Items with resolved positions: ${resolvedStats.items_with_resolved}`,
  );
  console.log(
    `   Total resolved position records: ${resolvedStats.total_resolved}`,
  );

  console.log(`\n🗑️  Deleted positions:`);
  console.log(
    `   Items with deleted positions: ${deletedStats.items_with_deleted}`,
  );
  console.log(
    `   Total deleted position records: ${deletedStats.total_deleted}`,
  );

  // 4. Single vs Multi schedule items that need migration
  const migrationBreakdown = await sql`
    WITH item_schedule_counts AS (
      SELECT i.id, COUNT(s.id)::int as schedule_count
      FROM flows i
      LEFT JOIN schedules s ON s.flow_id = i.id
      GROUP BY i.id
    ),
    items_with_positions AS (
      SELECT flow_id FROM item_resolved_positions
      UNION
      SELECT flow_id FROM item_deleted_positions
    )
    SELECT
      CASE WHEN isc.schedule_count = 1 THEN 'single' ELSE 'multi' END as type,
      COUNT(DISTINCT iwp.flow_id)::int as count
    FROM items_with_positions iwp
    JOIN item_schedule_counts isc ON isc.id = iwp.flow_id
    GROUP BY 1
  `;

  const singleWithPositions =
    migrationBreakdown.find((r) => r.type === 'single')?.count || 0;
  const multiWithPositions =
    migrationBreakdown.find((r) => r.type === 'multi')?.count || 0;

  console.log(`\n🔄 Items requiring migration:`);
  console.log(
    `   Single-schedule items (easy migration): ${singleWithPositions}`,
  );
  console.log(
    `   Multi-schedule items (recalculation needed): ${multiWithPositions}`,
  );

  // 5. Related data that will be affected
  const [changesCount] =
    await sql`SELECT COUNT(*)::int as count FROM item_event_changes WHERE in_history = false`;
  const [transactionsCount] =
    await sql`SELECT COUNT(*)::int as count FROM transactions WHERE in_history = false`;
  const [historyCount] = await sql`SELECT COUNT(*)::int as count FROM history`;

  console.log(`\n📝 Related data:`);
  console.log(`   Active item_event_changes: ${changesCount.count}`);
  console.log(`   Active transactions: ${transactionsCount.count}`);
  console.log(`   History records: ${historyCount.count}`);

  // 6. Sample multi-schedule items for inspection
  const multiScheduleSamples = await sql`
    WITH item_schedule_counts AS (
      SELECT
        i.id,
        i.name,
        COUNT(s.id)::int as schedule_count
      FROM flows i
      JOIN schedules s ON s.flow_id = i.id
      GROUP BY i.id, i.name
      HAVING COUNT(s.id) > 1
    )
    SELECT
      isc.id as flow_id,
      isc.name as item_name,
      isc.schedule_count,
      COALESCE((SELECT COUNT(*)::int FROM item_resolved_positions WHERE flow_id = isc.id), 0) as resolved_count,
      COALESCE((SELECT COUNT(*)::int FROM item_deleted_positions WHERE flow_id = isc.id), 0) as deleted_count
    FROM item_schedule_counts isc
    WHERE EXISTS (SELECT 1 FROM item_resolved_positions WHERE flow_id = isc.id)
       OR EXISTS (SELECT 1 FROM item_deleted_positions WHERE flow_id = isc.id)
    ORDER BY (
      COALESCE((SELECT COUNT(*) FROM item_resolved_positions WHERE flow_id = isc.id), 0) +
      COALESCE((SELECT COUNT(*) FROM item_deleted_positions WHERE flow_id = isc.id), 0)
    ) DESC
    LIMIT 10
  `;

  if (multiScheduleSamples.length > 0) {
    console.log(`\n🔍 Sample multi-schedule items needing migration:`);
    console.log('-'.repeat(70));
    console.log(
      'Item Name                        | Schedules | Resolved | Deleted',
    );
    console.log('-'.repeat(70));
    for (const sample of multiScheduleSamples) {
      const name = (sample.item_name as string).substring(0, 32).padEnd(32);
      console.log(
        `${name} | ${String(sample.schedule_count).padStart(9)} | ${String(sample.resolved_count).padStart(8)} | ${String(sample.deleted_count).padStart(7)}`,
      );
    }
  }

  // 7. History undo impact
  const [historyWithHash] = await sql`
    SELECT COUNT(*)::int as count FROM history WHERE item_hash IS NOT NULL
  `;
  const [historyWithoutHash] = await sql`
    SELECT COUNT(*)::int as count FROM history WHERE item_hash IS NULL
  `;

  console.log(`\n⏪ History undo impact:`);
  console.log(
    `   History records with item_hash (undo possible): ${historyWithHash.count}`,
  );
  console.log(
    `   History records without item_hash (undo already disabled): ${historyWithoutHash.count}`,
  );

  // 8. Multi-schedule history that will have undo disabled
  const [multiScheduleHistory] = await sql`
    WITH multi_schedule_items AS (
      SELECT i.id
      FROM flows i
      JOIN schedules s ON s.flow_id = i.id
      GROUP BY i.id
      HAVING COUNT(s.id) > 1
    )
    SELECT COUNT(*)::int as count
    FROM history h
    JOIN multi_schedule_items msi ON msi.id = h.flow_id
    WHERE h.item_hash IS NOT NULL
  `;

  console.log(
    `   Multi-schedule history (undo will be disabled): ${multiScheduleHistory.count}`,
  );

  // Summary
  console.log('\n' + '='.repeat(70));
  console.log('📋 MIGRATION SUMMARY');
  console.log('='.repeat(70));
  console.log(`\n✅ Single-schedule items: ${singleWithPositions} items`);
  console.log('   → Will migrate perfectly with undo preserved');
  console.log(`\n⚠️  Multi-schedule items: ${multiWithPositions} items`);
  console.log('   → Will migrate positions (best-effort mapping)');
  console.log('   → Undo will be DISABLED for these history records');
  console.log(`   → ${multiScheduleHistory.count} history records affected`);

  if (multiWithPositions === 0) {
    console.log('\n🎉 GOOD NEWS: No multi-schedule items need migration!');
    console.log('   The migration can be done entirely with SQL.\n');
  } else {
    console.log(
      '\n⚡ REQUIRES: Node script for multi-schedule position recalculation\n',
    );
  }

  await sql.end();

  return {
    totalItems: totalItemsResult.count,
    singleScheduleItems: singleSchedule,
    multiScheduleItems: multiSchedule,
    itemsWithResolvedPositions: resolvedStats.items_with_resolved,
    itemsWithDeletedPositions: deletedStats.items_with_deleted,
    singleScheduleWithPositions: singleWithPositions,
    multiScheduleWithPositions: multiWithPositions,
    totalResolvedPositions: resolvedStats.total_resolved,
    totalDeletedPositions: deletedStats.total_deleted,
    totalItemEventChanges: changesCount.count,
    totalTransactions: transactionsCount.count,
    totalHistoryRecords: historyCount.count,
    multiScheduleSamples:
      multiScheduleSamples as unknown as AnalysisResult['multiScheduleSamples'],
  };
}

// Run the analysis
runAnalysis()
  .then((_result) => {
    console.log('Analysis complete.');
    process.exit(0);
  })
  .catch((error) => {
    console.error('\n❌ Error running analysis:', error.message);
    process.exit(1);
  });
