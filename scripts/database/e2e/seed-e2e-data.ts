/**
 * E2E Test Data Seeding Script
 *
 * Seeds the my_eb_app_e2e database with test data for Playwright E2E tests.
 * Creates 2 test users, 2 budgets, and sample data for comprehensive testing.
 *
 * Usage: DATABASE_URL=postgresql://localhost:5432/my_eb_app_e2e \
 *        E2E_TEST_USER_FIREBASE_UID=xxx E2E_STRANGER_USER_FIREBASE_UID=yyy \
 *        bun run scripts/database/e2e/seed-e2e-data.ts
 */

import postgres from 'postgres';

const DATABASE_URL =
  process.env.DATABASE_URL || 'postgresql://localhost:5432/my_eb_app_e2e';

// Get Firebase UIDs from environment (passed from global.setup.ts)
// These are the actual UIDs created by the Firebase Auth Emulator
const testUserFirebaseUid = process.env.E2E_TEST_USER_FIREBASE_UID;
const strangerUserFirebaseUid = process.env.E2E_STRANGER_USER_FIREBASE_UID;
const banTargetFirebaseUid = process.env.E2E_BAN_TARGET_FIREBASE_UID;

if (!testUserFirebaseUid || !strangerUserFirebaseUid) {
  console.error(
    'Error: E2E_TEST_USER_FIREBASE_UID and E2E_STRANGER_USER_FIREBASE_UID environment variables are required'
  );
  console.error(
    'These should be passed from the global.setup.ts after creating users in Firebase Auth Emulator'
  );
  process.exit(1);
}

// Test user constants - Firebase UIDs come from the emulator
const TEST_USER = {
  FIREBASE_UID: testUserFirebaseUid,
  EMAIL: 'testuser@e2etest.com',
  DISPLAY_NAME: 'Test User',
};

const STRANGER_USER = {
  FIREBASE_UID: strangerUserFirebaseUid,
  EMAIL: 'stranger@e2etest.com',
  DISPLAY_NAME: 'Stranger User',
};

// Dedicated target for the admin ban-flow spec. Seeded (rather than created
// through the API) so the row carries US attestation - users created via
// bare API calls lack it and get geo-blocked in the browser.
const BAN_TARGET_USER = {
  FIREBASE_UID: banTargetFirebaseUid,
  EMAIL: 'ban-target@e2etest.com',
  DISPLAY_NAME: 'Ban Target',
};

// Well-known UUIDs for test data (predictable for assertions)
const TEST_BUDGET_ID = '00000000-0000-0000-0000-000000000001';
const STRANGER_BUDGET_ID = '00000000-0000-0000-0000-000000000002';
// Dedicated budgets for the sharing and notifications specs (see
// e2e/fixtures/test-users.ts for why these are seeded rather than created
// through the API)
const SHARING_BUDGET_ID = '00000000-0000-4000-8000-000000000003';
const NOTIFY_BUDGET_ID = '00000000-0000-4000-8000-000000000004';
// Empty owned budgets for the SSE-sensitive planner specs (see
// e2e/fixtures/test-users.ts for why these are isolated).
const RESOLVE_BUDGET_ID = '00000000-0000-4000-8000-000000000005';
const SCHEDULE_BUDGET_ID = '00000000-0000-4000-8000-000000000006';
const TABBUF_BUDGET_ID = '00000000-0000-4000-8000-000000000007';
const SSE_BUDGET_ID = '00000000-0000-4000-8000-000000000008';
const CATEGORIES_BUDGET_ID = '00000000-0000-4000-8000-000000000009';
const RENAME_BUDGET_ID = '00000000-0000-4000-8000-00000000000a';
const HISTORY_BUDGET_ID = '00000000-0000-4000-8000-00000000000b';

async function seedE2EData() {
  const sql = postgres(DATABASE_URL);

  console.log('');
  console.log('🌱 Seeding E2E test data...');
  console.log('');

  try {
    // === 1. CREATE TEST USERS ===
    console.log('Creating test users...');

    // Upsert keyed on email (idx_users_email_unique), not firebase_uid: the
    // Firebase Auth Emulator is in-memory and restarts with each Playwright
    // run, generating NEW UIDs for the same emails. Keying on the stable
    // email and updating firebase_uid makes re-seeding into an already
    // seeded DB safe regardless of emulator restarts.
    const [testUser] = await sql`
      INSERT INTO users (firebase_uid, email, provider, locale, attested_us_resident, signup_country)
      VALUES (
        ${TEST_USER.FIREBASE_UID},
        ${TEST_USER.EMAIL},
        'password',
        'en-US',
        true,
        'US'
      )
      ON CONFLICT ((LOWER(email))) DO UPDATE SET
        firebase_uid = EXCLUDED.firebase_uid,
        signup_country = EXCLUDED.signup_country
      RETURNING id
    `;

    const [stranger] = await sql`
      INSERT INTO users (firebase_uid, email, provider, locale, attested_us_resident, signup_country)
      VALUES (
        ${STRANGER_USER.FIREBASE_UID},
        ${STRANGER_USER.EMAIL},
        'password',
        'en-US',
        true,
        'US'
      )
      ON CONFLICT ((LOWER(email))) DO UPDATE SET
        firebase_uid = EXCLUDED.firebase_uid,
        signup_country = EXCLUDED.signup_country
      RETURNING id
    `;

    if (BAN_TARGET_USER.FIREBASE_UID) {
      await sql`
        INSERT INTO users (firebase_uid, email, provider, locale, attested_us_resident, signup_country)
        VALUES (
          ${BAN_TARGET_USER.FIREBASE_UID},
          ${BAN_TARGET_USER.EMAIL},
          'password',
          'en-US',
          true,
          'US'
        )
        ON CONFLICT ((LOWER(email))) DO UPDATE SET
          firebase_uid = EXCLUDED.firebase_uid,
          signup_country = EXCLUDED.signup_country
      `;
    }

    console.log(`  ✓ Created user: ${TEST_USER.EMAIL} (id: ${testUser.id})`);
    console.log(
      `  ✓ Created user: ${STRANGER_USER.EMAIL} (id: ${stranger.id})`
    );
    if (BAN_TARGET_USER.FIREBASE_UID) {
      console.log(`  ✓ Created user: ${BAN_TARGET_USER.EMAIL}`);
    }

    // === 2. CREATE USER SETTINGS ===
    console.log('Creating user settings...');

    await sql`
      INSERT INTO user_settings (user_id, timezone)
      VALUES (${testUser.id}, 'America/Los_Angeles')
      ON CONFLICT (user_id) DO NOTHING
    `;

    await sql`
      INSERT INTO user_settings (user_id, timezone)
      VALUES (${stranger.id}, 'America/New_York')
      ON CONFLICT (user_id) DO NOTHING
    `;

    console.log('  ✓ User settings created');

    // Make the primary test user premium via the manual override (the same
    // seam admins use). Budget sharing is premium-gated, and the sharing/
    // notifications specs drive it as this user. The stranger stays
    // free-tier so both tiers remain represented in the suite.
    await sql`
      UPDATE users SET manual_premium_override = true WHERE id = ${testUser.id}
    `;
    console.log('  ✓ Primary user marked premium (manual override)');

    // === 3. CREATE BUDGETS ===
    console.log('Creating budgets...');

    await sql`
      INSERT INTO budgets (id, name, currency, is_ai_generated)
      VALUES (
        ${TEST_BUDGET_ID}::uuid,
        'Test Budget',
        'USD',
        false
      )
      ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name
    `;

    await sql`
      INSERT INTO budgets (id, name, currency, is_ai_generated)
      VALUES (
        ${STRANGER_BUDGET_ID}::uuid,
        'Stranger Budget',
        'USD',
        false
      )
      ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name
    `;

    for (const [id, name] of [
      [SHARING_BUDGET_ID, 'Sharing Budget'],
      [NOTIFY_BUDGET_ID, 'Notify Budget'],
      [RESOLVE_BUDGET_ID, 'Resolve Sandbox'],
      [SCHEDULE_BUDGET_ID, 'Schedule Sandbox'],
      [TABBUF_BUDGET_ID, 'Tab Buffer Sandbox'],
      [SSE_BUDGET_ID, 'SSE Sandbox'],
      [CATEGORIES_BUDGET_ID, 'Categories Sandbox'],
      [RENAME_BUDGET_ID, 'Rename Target'],
      [HISTORY_BUDGET_ID, 'History Sandbox'],
    ]) {
      await sql`
        INSERT INTO budgets (id, name, currency, is_ai_generated)
        VALUES (${id}::uuid, ${name}, 'USD', false)
        ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name
      `;
    }

    console.log('  ✓ Created: Test Budget');
    console.log('  ✓ Created: Stranger Budget');
    console.log('  ✓ Created: Sharing Budget');
    console.log('  ✓ Created: Notify Budget');

    // === 4. CREATE BUDGET ACCESS (Ownership) ===
    console.log('Setting up budget ownership...');

    await sql`
      INSERT INTO budget_access (
        budget_id, shared_by_user_id, shared_with_email, shared_with_user_id, permission, accepted_at
      )
      VALUES (
        ${TEST_BUDGET_ID}::uuid,
        ${testUser.id},
        ${TEST_USER.EMAIL},
        ${testUser.id},
        'owner',
        NOW()
      )
      ON CONFLICT (budget_id, shared_with_email) DO NOTHING
    `;

    await sql`
      INSERT INTO budget_access (
        budget_id, shared_by_user_id, shared_with_email, shared_with_user_id, permission, accepted_at
      )
      VALUES (
        ${STRANGER_BUDGET_ID}::uuid,
        ${stranger.id},
        ${STRANGER_USER.EMAIL},
        ${stranger.id},
        'owner',
        NOW()
      )
      ON CONFLICT (budget_id, shared_with_email) DO NOTHING
    `;

    for (const id of [SHARING_BUDGET_ID, NOTIFY_BUDGET_ID]) {
      await sql`
        INSERT INTO budget_access (
          budget_id, shared_by_user_id, shared_with_email, shared_with_user_id, permission, accepted_at
        )
        VALUES (
          ${id}::uuid,
          ${testUser.id},
          ${TEST_USER.EMAIL},
          ${testUser.id},
          'owner',
          NOW()
        )
        ON CONFLICT (budget_id, shared_with_email) DO NOTHING
      `;
      // Minimal content so shared viewers see real data: one account,
      // one expense category, one item with a one-time schedule.
      // Skip when already present (re-seeding into an existing DB).
      const existingContent = await sql`
        SELECT id FROM accounts
        WHERE budget_id = ${id}::uuid AND name = 'Shared Checking'
      `;
      if (existingContent.length > 0) continue;
      const [acct] = await sql`
        INSERT INTO accounts (budget_id, name, description, balance, icon_name, sort_order)
        VALUES (${id}::uuid, 'Shared Checking', 'Seeded', 250000, 'card', 1)
        RETURNING id
      `;
      const [cat] = await sql`
        INSERT INTO categories (budget_id, type, name, icon_name, sort_order)
        VALUES (${id}::uuid, 'E', 'Shared Expenses', 'cart', 1)
        RETURNING id
      `;
      const [item] = await sql`
        INSERT INTO items (budget_id, name, account_id, category_id, auto_pay, sort_order)
        VALUES (${id}::uuid, 'Shared Item', ${acct.id}, ${cat.id}, false, 1)
        RETURNING id
      `;
      await sql`
        INSERT INTO schedules (item_id, amount, one_time_date)
        VALUES (${item.id}, 4200, (NOW() + INTERVAL '7 days')::date)
      `;
    }

    // Sandbox budgets for the SSE-sensitive specs: owned but empty (each spec
    // populates its own account/category/item, in isolation).
    for (const id of [
      RESOLVE_BUDGET_ID,
      SCHEDULE_BUDGET_ID,
      TABBUF_BUDGET_ID,
      SSE_BUDGET_ID,
      CATEGORIES_BUDGET_ID,
      RENAME_BUDGET_ID,
      HISTORY_BUDGET_ID,
    ]) {
      await sql`
        INSERT INTO budget_access (
          budget_id, shared_by_user_id, shared_with_email, shared_with_user_id, permission, accepted_at
        )
        VALUES (
          ${id}::uuid, ${testUser.id}, ${TEST_USER.EMAIL}, ${testUser.id}, 'owner', NOW()
        )
        ON CONFLICT (budget_id, shared_with_email) DO NOTHING
      `;
    }

    // The category-tree specs assert on the three default parent categories
    // and rename/reorder them, so seed them on the dedicated Categories
    // Sandbox. Skip when already present (re-seeding into an existing DB).
    const existingCategorySandbox = await sql`
      SELECT id FROM categories
      WHERE budget_id = ${CATEGORIES_BUDGET_ID}::uuid AND name = 'Income'
    `;
    if (existingCategorySandbox.length === 0) {
      await sql`
        INSERT INTO categories (budget_id, type, name, icon_name, sort_order)
        VALUES
          (${CATEGORIES_BUDGET_ID}::uuid, 'I', 'Income', 'trending-up', 1),
          (${CATEGORIES_BUDGET_ID}::uuid, 'E', 'Expenses', 'cart', 2),
          (${CATEGORIES_BUDGET_ID}::uuid, 'T', 'Transfers', 'swap-horizontal', 3)
      `;
    }

    console.log('  ✓ Budget ownership configured');

    // === 5. CREATE ACCOUNTS FOR TEST BUDGET ===
    console.log('Creating accounts...');

    const [checkingAccount] = await sql`
      INSERT INTO accounts (id, budget_id, name, description, balance, icon_name, sort_order)
      VALUES (
        'a0000000-0000-0000-0000-000000000001'::uuid,
        ${TEST_BUDGET_ID}::uuid,
        'Checking',
        'Primary checking account',
        500000,
        'card',
        1
      )
      ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name
      RETURNING id
    `;

    const [savingsAccount] = await sql`
      INSERT INTO accounts (id, budget_id, name, description, balance, icon_name, sort_order)
      VALUES (
        'a0000000-0000-0000-0000-000000000002'::uuid,
        ${TEST_BUDGET_ID}::uuid,
        'Savings',
        'High-yield savings account',
        1000000,
        'cash',
        2
      )
      ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name
      RETURNING id
    `;

    console.log(`  ✓ Created: Checking ($5,000.00)`);
    console.log(`  ✓ Created: Savings ($10,000.00)`);

    // === 6. CREATE CATEGORIES FOR TEST BUDGET ===
    console.log('Creating categories...');

    // Parent categories
    const [incomeCategory] = await sql`
      INSERT INTO categories (id, budget_id, type, name, icon_name, sort_order)
      VALUES (
        'c0000000-0000-0000-0000-000000000001'::uuid,
        ${TEST_BUDGET_ID}::uuid,
        'I',
        'Income',
        'trending-up',
        1
      )
      ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name
      RETURNING id
    `;

    const [expenseCategory] = await sql`
      INSERT INTO categories (id, budget_id, type, name, icon_name, sort_order)
      VALUES (
        'c0000000-0000-0000-0000-000000000002'::uuid,
        ${TEST_BUDGET_ID}::uuid,
        'E',
        'Expenses',
        'cart',
        2
      )
      ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name
      RETURNING id
    `;

    const [transferCategory] = await sql`
      INSERT INTO categories (id, budget_id, type, name, icon_name, sort_order)
      VALUES (
        'c0000000-0000-0000-0000-000000000003'::uuid,
        ${TEST_BUDGET_ID}::uuid,
        'T',
        'Transfers',
        'swap-horizontal',
        3
      )
      ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name
      RETURNING id
    `;

    // Child categories
    const [salaryCategory] = await sql`
      INSERT INTO categories (id, budget_id, type, name, parent_id, icon_name, sort_order)
      VALUES (
        'c0000000-0000-0000-0000-000000000011'::uuid,
        ${TEST_BUDGET_ID}::uuid,
        'I',
        'Salary',
        ${incomeCategory.id},
        'briefcase',
        1
      )
      ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name
      RETURNING id
    `;

    const [housingCategory] = await sql`
      INSERT INTO categories (id, budget_id, type, name, parent_id, icon_name, sort_order)
      VALUES (
        'c0000000-0000-0000-0000-000000000021'::uuid,
        ${TEST_BUDGET_ID}::uuid,
        'E',
        'Housing',
        ${expenseCategory.id},
        'home',
        1
      )
      ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name
      RETURNING id
    `;

    const [groceriesCategory] = await sql`
      INSERT INTO categories (id, budget_id, type, name, parent_id, icon_name, sort_order)
      VALUES (
        'c0000000-0000-0000-0000-000000000022'::uuid,
        ${TEST_BUDGET_ID}::uuid,
        'E',
        'Groceries',
        ${expenseCategory.id},
        'basket',
        2
      )
      ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name
      RETURNING id
    `;

    console.log('  ✓ Created: Income (parent) with Salary (child)');
    console.log('  ✓ Created: Expenses (parent) with Housing, Groceries (children)');
    console.log('  ✓ Created: Transfers (parent)');

    // === 7. CREATE ITEMS FOR TEST BUDGET ===
    console.log('Creating items...');

    // Paycheck item (income)
    const [paycheckItem] = await sql`
      INSERT INTO items (id, budget_id, account_id, category_id, name, description, bank_description, auto_pay, sort_order)
      VALUES (
        'd0000000-0000-0000-0000-000000000001'::uuid,
        ${TEST_BUDGET_ID}::uuid,
        ${checkingAccount.id},
        ${salaryCategory.id},
        'Paycheck',
        'Bi-weekly salary deposit',
        'DIRECT DEP ACME CORP',
        true,
        1
      )
      ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name
      RETURNING id
    `;

    // Create schedule for paycheck (bi-weekly)
    const [paycheckSchedule] = await sql`
      INSERT INTO schedules (id, item_id, amount, is_repeating, is_weekly, interval_every, start_date)
      VALUES (
        'e0000000-0000-0000-0000-000000000001'::uuid,
        ${paycheckItem.id},
        324500,
        true,
        true,
        2,
        '2025-09-15'
      )
      ON CONFLICT (id) DO UPDATE SET amount = EXCLUDED.amount
      RETURNING id
    `;

    await sql`
      INSERT INTO schedule_weekdays (schedule_id, day_of_week)
      VALUES (${paycheckSchedule.id}, 6)
      ON CONFLICT DO NOTHING
    `;

    // Rent item (expense)
    const [rentItem] = await sql`
      INSERT INTO items (id, budget_id, account_id, category_id, name, description, bank_description, auto_pay, sort_order)
      VALUES (
        'd0000000-0000-0000-0000-000000000002'::uuid,
        ${TEST_BUDGET_ID}::uuid,
        ${checkingAccount.id},
        ${housingCategory.id},
        'Rent',
        'Monthly apartment rent',
        'RENT PAYMENT',
        true,
        2
      )
      ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name
      RETURNING id
    `;

    const [rentSchedule] = await sql`
      INSERT INTO schedules (id, item_id, amount, is_repeating, is_weekly, interval_every, start_date)
      VALUES (
        'e0000000-0000-0000-0000-000000000002'::uuid,
        ${rentItem.id},
        150000,
        true,
        false,
        1,
        '2025-09-01'
      )
      ON CONFLICT (id) DO UPDATE SET amount = EXCLUDED.amount
      RETURNING id
    `;

    await sql`
      INSERT INTO schedule_monthly_dates (schedule_id, day_of_month)
      VALUES (${rentSchedule.id}, 1)
      ON CONFLICT DO NOTHING
    `;

    // Groceries item (expense with tracking)
    const [groceriesItem] = await sql`
      INSERT INTO items (id, budget_id, account_id, category_id, name, description, track_actuals, auto_pay, sort_order)
      VALUES (
        'd0000000-0000-0000-0000-000000000003'::uuid,
        ${TEST_BUDGET_ID}::uuid,
        ${checkingAccount.id},
        ${groceriesCategory.id},
        'Groceries',
        'Weekly grocery shopping',
        true,
        false,
        3
      )
      ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name
      RETURNING id
    `;

    const [groceriesSchedule] = await sql`
      INSERT INTO schedules (id, item_id, amount, is_repeating, is_weekly, interval_every, start_date)
      VALUES (
        'e0000000-0000-0000-0000-000000000003'::uuid,
        ${groceriesItem.id},
        20000,
        true,
        true,
        1,
        '2025-09-08'
      )
      ON CONFLICT (id) DO UPDATE SET amount = EXCLUDED.amount
      RETURNING id
    `;

    await sql`
      INSERT INTO schedule_weekdays (schedule_id, day_of_week)
      VALUES (${groceriesSchedule.id}, 1)
      ON CONFLICT DO NOTHING
    `;

    // Transfer item (savings transfer)
    const [transferItem] = await sql`
      INSERT INTO items (id, budget_id, account_id, transfer_to_account_id, category_id, name, description, auto_pay, sort_order)
      VALUES (
        'd0000000-0000-0000-0000-000000000004'::uuid,
        ${TEST_BUDGET_ID}::uuid,
        ${checkingAccount.id},
        ${savingsAccount.id},
        ${transferCategory.id},
        'Monthly Savings',
        'Transfer to savings account',
        true,
        4
      )
      ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name
      RETURNING id
    `;

    const [transferSchedule] = await sql`
      INSERT INTO schedules (id, item_id, amount, is_repeating, is_weekly, interval_every, start_date)
      VALUES (
        'e0000000-0000-0000-0000-000000000004'::uuid,
        ${transferItem.id},
        20000,
        true,
        false,
        1,
        '2025-09-01'
      )
      ON CONFLICT (id) DO UPDATE SET amount = EXCLUDED.amount
      RETURNING id
    `;

    await sql`
      INSERT INTO schedule_monthly_dates (schedule_id, day_of_month)
      VALUES (${transferSchedule.id}, 1)
      ON CONFLICT DO NOTHING
    `;

    console.log('  ✓ Created: Paycheck (bi-weekly, $3,245.00)');
    console.log('  ✓ Created: Rent (monthly, $1,500.00)');
    console.log('  ✓ Created: Groceries (weekly, $200.00, track actuals enabled)');
    console.log('  ✓ Created: Monthly Savings (transfer, $200.00)');

    // === 8. CREATE SOME HISTORY FOR TESTING ===
    console.log('Creating history records...');

    // Mark position 1 as resolved in schedule_resolved_positions (required for history)
    await sql`
      INSERT INTO schedule_resolved_positions (schedule_id, position)
      VALUES (${paycheckSchedule.id}, 1)
      ON CONFLICT DO NOTHING
    `;

    await sql`
      INSERT INTO schedule_resolved_positions (schedule_id, position)
      VALUES (${rentSchedule.id}, 1)
      ON CONFLICT DO NOTHING
    `;

    // Past resolved events (now include schedule_id for schedule-independent positions)
    // Note: schedule_hash is left NULL for seeded data - undo validation only happens
    // for history records created through the app flow
    await sql`
      INSERT INTO history (
        budget_id, item_id, schedule_id, position, status, due_date, name, description, amount, budgeted_amount,
        account_id, account_name, category_id, category_type, category_name,
        icon_name, search_text
      )
      VALUES (
        ${TEST_BUDGET_ID}::uuid,
        ${paycheckItem.id},
        ${paycheckSchedule.id},
        1,
        'R',
        '2025-09-15',
        'Paycheck',
        'Bi-weekly salary deposit',
        324500,
        324500,
        ${checkingAccount.id},
        'Checking',
        ${salaryCategory.id},
        'I',
        'Salary',
        'briefcase',
        'Paycheck Bi-weekly salary deposit Salary Checking $3,245.00 Sep 15, 2025 Resolved'
      )
      ON CONFLICT DO NOTHING
    `;

    await sql`
      INSERT INTO history (
        budget_id, item_id, schedule_id, position, status, due_date, name, description, amount, budgeted_amount,
        account_id, account_name, category_id, category_type, category_name,
        icon_name, search_text
      )
      VALUES (
        ${TEST_BUDGET_ID}::uuid,
        ${rentItem.id},
        ${rentSchedule.id},
        1,
        'R',
        '2025-09-01',
        'Rent',
        'Monthly apartment rent',
        150000,
        150000,
        ${checkingAccount.id},
        'Checking',
        ${housingCategory.id},
        'E',
        'Housing',
        'home',
        'Rent Monthly apartment rent Housing Checking $1,500.00 Sep 01, 2025 Resolved'
      )
      ON CONFLICT DO NOTHING
    `;

    console.log('  ✓ Created: 2 resolved history records');

    // === 9. CREATE STRANGER'S MINIMAL DATA ===
    console.log('Creating stranger budget data...');

    await sql`
      INSERT INTO accounts (id, budget_id, name, balance, icon_name, sort_order)
      VALUES (
        'a0000000-0000-0000-0000-000000000099'::uuid,
        ${STRANGER_BUDGET_ID}::uuid,
        'Stranger Checking',
        250000,
        'card',
        1
      )
      ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name
    `;

    await sql`
      INSERT INTO categories (id, budget_id, type, name, icon_name, sort_order)
      VALUES (
        'c0000000-0000-0000-0000-000000000099'::uuid,
        ${STRANGER_BUDGET_ID}::uuid,
        'E',
        'Stranger Expenses',
        'cart',
        1
      )
      ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name
    `;

    console.log(`  ✓ Created: Stranger's account and category`);

    // === DONE ===
    console.log('');
    console.log('✅ E2E seed data complete!');
    console.log('');
    console.log('Test Data Summary:');
    console.log('  Users:      2 (testuser@e2etest.com, stranger@e2etest.com)');
    console.log('  Budgets:    2 (Test Budget, Stranger Budget)');
    console.log('  Accounts:   3 (Checking, Savings, Stranger Checking)');
    console.log('  Categories: 7 (with 2-level hierarchy)');
    console.log('  Items:      4 (income, expense, tracking, transfer)');
    console.log('  History:    2 records');
    console.log('');
  } catch (error) {
    console.error('❌ Seed failed:', error);
    throw error;
  } finally {
    await sql.end();
  }
}

seedE2EData().catch((error) => {
  console.error('Fatal error:', error);
  process.exit(1);
});
