#!/usr/bin/env bun
/**
 * Script to verify that sort indexes are being used by PostgreSQL
 * Run this after applying migration 004 to confirm index effectiveness
 */

// row-security-ignore: Development/admin script for index verification - not production code
import { sql } from '../db/config';

interface ExplainResult {
  query: string;
  description: string;
  usesIndex: boolean;
  indexName?: string;
  executionTime?: number;
  queryPlan: string;
}

async function analyzeQuery(
  description: string,
  query: string,
  _expectedIndex?: string,
): Promise<ExplainResult> {
  try {
    // Run EXPLAIN ANALYZE to get actual execution times
    // sql-injection-ignore: Development script for index verification - queries are hardcoded in this file
    const planRows = await sql`${sql.unsafe(`EXPLAIN ANALYZE ${query}`)}`;
    const queryPlan = planRows
      .map((r: unknown) => (r as { 'QUERY PLAN': string })['QUERY PLAN'])
      .join('\n');

    // Check if an index scan is being used
    const usesIndex =
      queryPlan.includes('Index Scan') || queryPlan.includes('Index Only Scan');

    // Extract execution time
    const timeMatch = queryPlan.match(/Execution Time: ([\d.]+) ms/);
    const executionTime = timeMatch ? parseFloat(timeMatch[1]) : undefined;

    // Extract index name if used
    let indexName: string | undefined;
    if (usesIndex) {
      const indexMatch = queryPlan.match(/Index (?:Only )?Scan using (\w+)/);
      indexName = indexMatch ? indexMatch[1] : undefined;
    }

    return {
      query,
      description,
      usesIndex,
      indexName,
      executionTime,
      queryPlan,
    };
  } catch (error) {
    console.error(`Error analyzing query: ${description}`, error);
    return {
      query,
      description,
      usesIndex: false,
      queryPlan: `Error: ${error}`,
    };
  }
}

async function verifyIndexes() {
  console.log('🔍 PostgreSQL Sort Index Verification\n');
  console.log('=====================================\n');

  const results: ExplainResult[] = [];

  // Test data setup (create some sample data if needed)
  console.log('📊 Setting up test data...\n');

  // Ensure we have a test user
  // row-security-ignore: Test script - creating temporary test user for index verification
  const [testUser] = await sql`
    INSERT INTO users (id, email, firebase_uid)
    VALUES (
      'test-user-' || gen_random_uuid(),
      'test@example.com',
      'firebase-test-uid'
    )
    ON CONFLICT (email) DO UPDATE SET email = EXCLUDED.email
    RETURNING id
  `;
  const userId = testUser.id;

  console.log(`Using test user: ${userId}\n`);

  // 1. ITEMS TABLE SORT INDEXES
  console.log('📦 1. ITEMS TABLE SORT INDEXES\n');
  console.log('--------------------------------\n');

  // Test date DESC sort
  results.push(
    await analyzeQuery(
      'Items ordered by date DESC (recent first)',
      `SELECT * FROM items WHERE user_id = '${userId}' ORDER BY date DESC LIMIT 20`,
      'idx_items_user_date_desc',
    ),
  );

  // Test date ASC sort
  results.push(
    await analyzeQuery(
      'Items ordered by date ASC (oldest first)',
      `SELECT * FROM items WHERE user_id = '${userId}' ORDER BY date ASC LIMIT 20`,
      'idx_items_date_asc',
    ),
  );

  // Test amount DESC sort
  results.push(
    await analyzeQuery(
      'Items ordered by amount DESC (largest first)',
      `SELECT * FROM items ORDER BY amount DESC LIMIT 20`,
      'idx_items_amount_desc',
    ),
  );

  // Test amount ASC sort
  results.push(
    await analyzeQuery(
      'Items ordered by amount ASC (smallest first)',
      `SELECT * FROM items ORDER BY amount ASC LIMIT 20`,
      'idx_items_amount_asc',
    ),
  );

  // Test name sort
  results.push(
    await analyzeQuery(
      'Items ordered alphabetically by name',
      `SELECT * FROM items ORDER BY name LIMIT 20`,
      'idx_items_name',
    ),
  );

  // Test created_at sort
  results.push(
    await analyzeQuery(
      'Items ordered by creation date (recent first)',
      `SELECT * FROM items ORDER BY created_at DESC LIMIT 20`,
      'idx_items_created_desc',
    ),
  );

  // Test composite index with user and date
  results.push(
    await analyzeQuery(
      'User items with date sort (composite index)',
      `SELECT * FROM items WHERE user_id = '${userId}' ORDER BY date DESC LIMIT 20`,
      'idx_items_user_date_desc',
    ),
  );

  // 2. BUDGETS TABLE SORT INDEXES
  console.log('\n💰 2. BUDGETS TABLE SORT INDEXES\n');
  console.log('----------------------------------\n');

  // Test created_at DESC sort
  results.push(
    await analyzeQuery(
      'Budgets ordered by creation date',
      `SELECT * FROM budgets ORDER BY created_at DESC LIMIT 20`,
      'idx_budgets_created_desc',
    ),
  );

  // Test name sort
  results.push(
    await analyzeQuery(
      'Budgets ordered alphabetically',
      `SELECT * FROM budgets ORDER BY name LIMIT 20`,
      'idx_budgets_name',
    ),
  );

  // Test amount sort
  results.push(
    await analyzeQuery(
      'Budgets ordered by amount (largest first)',
      `SELECT * FROM budgets ORDER BY amount DESC LIMIT 20`,
      'idx_budgets_amount_desc',
    ),
  );

  // Test composite user + created sort
  results.push(
    await analyzeQuery(
      'User budgets with date sort (composite)',
      `SELECT * FROM budgets WHERE user_id = '${userId}' ORDER BY created_at DESC LIMIT 20`,
      'idx_budgets_user_created',
    ),
  );

  // 3. ACCOUNTS TABLE SORT INDEXES
  console.log('\n🏦 3. ACCOUNTS TABLE SORT INDEXES\n');
  console.log('------------------------------------\n');

  // Test balance DESC sort
  results.push(
    await analyzeQuery(
      'Accounts ordered by balance (highest first)',
      `SELECT * FROM accounts ORDER BY balance DESC LIMIT 20`,
      'idx_accounts_balance_desc',
    ),
  );

  // Test balance ASC sort
  results.push(
    await analyzeQuery(
      'Accounts ordered by balance (lowest first)',
      `SELECT * FROM accounts ORDER BY balance ASC LIMIT 20`,
      'idx_accounts_balance_asc',
    ),
  );

  // Test name sort
  results.push(
    await analyzeQuery(
      'Accounts ordered alphabetically',
      `SELECT * FROM accounts ORDER BY name LIMIT 20`,
      'idx_accounts_name',
    ),
  );

  // Test active accounts by balance
  results.push(
    await analyzeQuery(
      'Active accounts by balance (partial index)',
      `SELECT * FROM accounts WHERE is_active = true ORDER BY balance DESC LIMIT 20`,
      'idx_accounts_active_balance',
    ),
  );

  // 4. CATEGORIES TABLE SORT INDEXES
  console.log('\n🏷️ 4. CATEGORIES TABLE SORT INDEXES\n');
  console.log('--------------------------------------\n');

  // Test custom sort order
  results.push(
    await analyzeQuery(
      'Categories with custom sort order',
      `SELECT * FROM categories WHERE user_id = '${userId}' ORDER BY sort_order, name LIMIT 20`,
      'idx_categories_user_sort',
    ),
  );

  // 5. TEST COMPLEX QUERIES WITH MULTIPLE SORTS
  console.log('\n🔄 5. COMPLEX MULTI-COLUMN SORTS\n');
  console.log('-----------------------------------\n');

  // Test multi-column sort
  results.push(
    await analyzeQuery(
      'Items by type and date (multi-column)',
      `SELECT * FROM items WHERE user_id = '${userId}' ORDER BY type, date DESC LIMIT 20`,
      'idx_items_user_type_date',
    ),
  );

  // Test category items sort
  results.push(
    await analyzeQuery(
      'Category items by date',
      `SELECT * FROM items WHERE category_id IS NOT NULL ORDER BY category_id, date DESC LIMIT 20`,
      'idx_items_category_date',
    ),
  );

  // PRINT RESULTS SUMMARY
  console.log('\n📊 VERIFICATION RESULTS SUMMARY\n');
  console.log('=================================\n');

  const indexedQueries = results.filter((r) => r.usesIndex);
  const nonIndexedQueries = results.filter((r) => !r.usesIndex);

  console.log(
    `✅ Queries using indexes: ${indexedQueries.length}/${results.length}\n`,
  );

  if (indexedQueries.length > 0) {
    console.log('🎯 Indexed Queries:\n');
    for (const result of indexedQueries) {
      console.log(`  ✓ ${result.description}`);
      console.log(`    Index: ${result.indexName || 'Unknown'}`);
      if (result.executionTime !== undefined) {
        console.log(`    Time: ${result.executionTime.toFixed(2)}ms`);
      }
      console.log('');
    }
  }

  if (nonIndexedQueries.length > 0) {
    console.log('⚠️ Queries NOT using indexes (needs investigation):\n');
    for (const result of nonIndexedQueries) {
      console.log(`  ✗ ${result.description}`);
      console.log(`    Query: ${result.query.substring(0, 100)}...`);
      if (result.executionTime !== undefined) {
        console.log(`    Time: ${result.executionTime.toFixed(2)}ms (SLOW)`);
      }
      console.log('');
    }
  }

  // CHECK INDEX USAGE STATISTICS
  console.log('\n📈 INDEX USAGE STATISTICS\n');
  console.log('==========================\n');

  // row-security-ignore: Test script - querying pg_catalog for index statistics
  const indexStats = await sql`
    SELECT
      schemaname,
      tablename,
      indexrelname AS index_name,
      idx_scan AS scans,
      idx_tup_read AS tuples_read,
      idx_tup_fetch AS tuples_fetched,
      pg_size_pretty(pg_relation_size(indexrelid)) AS size
    FROM pg_stat_user_indexes
    WHERE schemaname = 'public'
      AND tablename IN ('items', 'budgets', 'accounts', 'categories')
      AND indexrelname LIKE 'idx_%'
    ORDER BY tablename, idx_scan DESC
    LIMIT 20
  `;

  if (indexStats.length > 0) {
    console.log('Top used sort indexes:\n');
    console.table(indexStats.slice(0, 10));
  }

  // CHECK FOR UNUSED INDEXES
  // row-security-ignore: Test script - querying pg_catalog for unused indexes
  const unusedIndexes = await sql`
    SELECT
      schemaname,
      tablename,
      indexrelname AS index_name,
      pg_size_pretty(pg_relation_size(indexrelid)) AS size
    FROM pg_stat_user_indexes
    WHERE schemaname = 'public'
      AND idx_scan = 0
      AND indexrelname LIKE 'idx_%'
    ORDER BY pg_relation_size(indexrelid) DESC
  `;

  if (unusedIndexes.length > 0) {
    console.log(
      '\n⚠️ UNUSED INDEXES (candidates for removal after 30 days):\n',
    );
    console.table(unusedIndexes);
  }

  // PERFORMANCE COMPARISON
  console.log('\n⚡ PERFORMANCE COMPARISON\n');
  console.log('=========================\n');

  // Test with and without index hint
  console.log('Testing query performance with index hints disabled:\n');

  // Disable index scans temporarily for comparison
  // row-security-ignore: Test script - temporarily disabling indexes for performance comparison
  await sql`SET enable_indexscan = off`;
  await sql`SET enable_indexonlyscan = off`;

  const noIndexResult = await analyzeQuery(
    'Items WITHOUT index (forced sequential scan)',
    `SELECT * FROM items ORDER BY date DESC LIMIT 20`,
    'none',
  );

  // Re-enable index scans
  // row-security-ignore: Test script - re-enabling indexes after comparison
  await sql`SET enable_indexscan = on`;
  await sql`SET enable_indexonlyscan = on`;

  const withIndexResult = await analyzeQuery(
    'Items WITH index (normal operation)',
    `SELECT * FROM items ORDER BY date DESC LIMIT 20`,
    'idx_items_date_desc',
  );

  if (noIndexResult.executionTime && withIndexResult.executionTime) {
    const speedup = noIndexResult.executionTime / withIndexResult.executionTime;
    console.log(
      `🚀 Performance Improvement: ${speedup.toFixed(1)}x faster with index`,
    );
    console.log(
      `   Without index: ${noIndexResult.executionTime.toFixed(2)}ms`,
    );
    console.log(`   With index: ${withIndexResult.executionTime.toFixed(2)}ms`);
  }

  console.log('\n✅ Sort Index Verification Complete!\n');

  // Clean up test data
  // row-security-ignore: Test script - cleaning up temporary test user
  await sql`DELETE FROM users WHERE id = ${userId}`;

  process.exit(0);
}

// Run verification
verifyIndexes().catch((error) => {
  console.error('❌ Verification failed:', error);
  process.exit(1);
});
