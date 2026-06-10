#!/usr/bin/env bun

import { checkConnection, sql } from './db/config';
import { runMigrations } from './db/migrate';

async function testPostgreSQLSetup() {
  console.log('🔍 Testing PostgreSQL setup...\n');

  // Test 1: Database Connection
  console.log('1. Testing database connection...');
  const isConnected = await checkConnection();
  if (!isConnected) {
    console.error('❌ Failed to connect to database');
    process.exit(1);
  }

  // Test 2: Run Migrations
  console.log('\n2. Running database migrations...');
  try {
    await runMigrations();
  } catch (error) {
    console.error('❌ Migration failed:', error);
    process.exit(1);
  }

  // Test 3: Query Tables
  console.log('\n3. Verifying table structure...');
  try {
    const tables = await sql`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public'
      ORDER BY table_name
    `;

    console.log('📋 Tables found:');
    tables.forEach((t) => console.log(`   - ${t.table_name}`));

    // Verify required tables exist
    const requiredTables = [
      'users',
      'budgets',
      'items',
      'accounts',
      'categories',
      'budget_access',
      'changes',
    ];
    const foundTables = new Set(tables.map((t) => t.table_name));

    const missingTables = requiredTables.filter((t) => !foundTables.has(t));
    if (missingTables.length > 0) {
      console.error(
        `\n❌ Missing required tables: ${missingTables.join(', ')}`,
      );
      process.exit(1);
    }

    console.log('\n✅ All required tables exist');
  } catch (error) {
    console.error('❌ Failed to query tables:', error);
    process.exit(1);
  }

  // Test 4: Test Insert and Query
  console.log('\n4. Testing data operations...');
  try {
    // Insert a test user
    // row-security-ignore: Test code - creating test user for connection verification
    const testUser = await sql`
      INSERT INTO users (firebase_uid, email, display_name)
      VALUES ('test_' || gen_random_uuid(), 'test@example.com', 'Test User')
      ON CONFLICT (firebase_uid) DO NOTHING
      RETURNING *
    `;

    if (testUser.length > 0) {
      console.log('✅ Successfully inserted test user:', testUser[0].email);

      // Clean up test user
      // row-security-ignore: Test code - cleaning up test user created above
      await sql`DELETE FROM users WHERE id = ${testUser[0].id}`;
      console.log('✅ Successfully cleaned up test data');
    }
  } catch (error) {
    console.error('❌ Data operation test failed:', error);
  }

  // Test 5: Check Triggers
  console.log('\n5. Verifying triggers...');
  try {
    const triggers = await sql`
      SELECT trigger_name, event_object_table
      FROM information_schema.triggers
      WHERE trigger_schema = 'public'
      ORDER BY trigger_name
    `;

    console.log('⚡ Triggers found:');
    triggers.forEach((t) =>
      console.log(`   - ${t.trigger_name} on ${t.event_object_table}`),
    );
  } catch (error) {
    console.error('❌ Failed to query triggers:', error);
  }

  console.log('\n🎉 PostgreSQL setup test completed successfully!');
  await sql.end();
}

// Run the test
testPostgreSQLSetup().catch((error) => {
  console.error('Fatal error:', error);
  process.exit(1);
});
