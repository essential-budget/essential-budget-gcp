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
import { closeConnection } from '../../../apps/backend/src/db/config';
import { seedDocScreenshotData } from './seed-doc-screenshot-data';
import { seedMarketingScreenshotData } from './seed-marketing-screenshot-data';

const DATABASE_URL =
  process.env.DATABASE_URL || 'postgresql://localhost:5432/my_eb_app_e2e';

// Get Firebase UIDs from environment (passed from global.setup.ts)
// These are the actual UIDs created by the Firebase Auth Emulator
const testUserFirebaseUid = process.env.E2E_TEST_USER_FIREBASE_UID;
const strangerUserFirebaseUid = process.env.E2E_STRANGER_USER_FIREBASE_UID;
const banTargetFirebaseUid = process.env.E2E_BAN_TARGET_FIREBASE_UID;
const shareToggleFirebaseUid = process.env.E2E_SHARE_TOGGLE_FIREBASE_UID;
const staffFirebaseUid = process.env.E2E_STAFF_FIREBASE_UID;

if (!testUserFirebaseUid || !strangerUserFirebaseUid) {
  console.error(
    'Error: E2E_TEST_USER_FIREBASE_UID and E2E_STRANGER_USER_FIREBASE_UID environment variables are required',
  );
  console.error(
    'These should be passed from the global.setup.ts after creating users in Firebase Auth Emulator',
  );
  process.exit(1);
}

// Documentation captures publish real screenshots to the end-user help site,
// so under DOCS_SCREENSHOTS=1 the fixture users carry user-presentable
// identities. e2e/fixtures/test-users.ts mirrors this switch (the Firebase
// emulator users are created from those constants); keep the two in sync.
const DOCS = process.env.DOCS_SCREENSHOTS === '1';

// Test user constants - Firebase UIDs come from the emulator
const TEST_USER = {
  FIREBASE_UID: testUserFirebaseUid,
  EMAIL: DOCS ? 'jordan@example.com' : 'testuser@e2etest.com',
  DISPLAY_NAME: DOCS ? 'Jordan Rivera' : 'Test User',
};

const STRANGER_USER = {
  FIREBASE_UID: strangerUserFirebaseUid,
  EMAIL: DOCS ? 'sam@example.com' : 'stranger@e2etest.com',
  DISPLAY_NAME: DOCS ? 'Sam Patel' : 'Stranger User',
};

// Dedicated target for the admin ban-flow spec. Seeded (rather than created
// through the API) so the row carries US attestation - users created via
// bare API calls lack it and get geo-blocked in the browser.
const BAN_TARGET_USER = {
  FIREBASE_UID: banTargetFirebaseUid,
  EMAIL: DOCS ? 'riley@example.com' : 'ban-target@e2etest.com',
  DISPLAY_NAME: DOCS ? 'Riley Morgan' : 'Ban Target',
};

// Dedicated user for the Community Prices opt-in spec (account-level sharing
// state nobody else depends on). Seeded with US attestation so the browser
// does not geo-block it.
const SHARE_TOGGLE_USER = {
  FIREBASE_UID: shareToggleFirebaseUid,
  EMAIL: 'share-toggle@e2etest.com',
  DISPLAY_NAME: 'Share Toggle',
};

// The support desk staff persona (support tickets A1, S12 / R16). Upserted
// like the others, then flagged through `fn_set_staff` on THIS connection: the
// function is executable by db_owner members only (migration 148 revokes it
// from PUBLIC and db_app) and the seed connects as the database owner, which
// is exactly how an operator flags a real account (docs/admin/staff-access.md).
// The backend never calls it. Mirror of e2e/fixtures/test-users.ts STAFF_USER.
const STAFF_USER = {
  FIREBASE_UID: staffFirebaseUid,
  EMAIL: DOCS ? 'casey@example.com' : 'staff@e2etest.com',
  DISPLAY_NAME: DOCS ? 'Casey Nguyen' : 'Staff Persona',
};

// Well-known UUIDs for test data (predictable for assertions)
const TEST_BUDGET_ID = '00000000-0000-4000-8000-000000000001';
const STRANGER_BUDGET_ID = '00000000-0000-4000-8000-000000000002';
const SHARE_TOGGLE_BUDGET_ID = '00000000-0000-4000-8000-000000000012';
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
const RECEIPTS_BUDGET_ID = '00000000-0000-4000-8000-00000000000c';
const INSIGHTS_BUDGET_ID = '00000000-0000-4000-8000-00000000000d';
const RECAP_BUDGET_ID = '00000000-0000-4000-8000-00000000000e';
// Plan 2.5 community-prices pipeline fixture (see the block near the end).
const COMMUNITY_BUDGET_ID = '00000000-0000-4000-8000-00000000000f';
const COMMUNITY_EMPTY_BUDGET_ID = '00000000-0000-4000-8000-000000000010';
// The 20 cohort contributors' receipts live in their OWN budget (testUser has no
// access) so they feed the pool by scanner attribution WITHOUT polluting
// testUser's "you" data in COMMUNITY_BUDGET_ID.
const COMMUNITY_CONTRIB_BUDGET_ID = '00000000-0000-4000-8000-000000000012';
// Receipt list-at-scale fixture: testUser-owned budget seeded with many
// historical receipts so the receipts list can be screenshotted at volume.
const LARGE_LIST_BUDGET_ID = '00000000-0000-4000-8000-000000000011';
const LARGE_LIST_RECEIPT_COUNT = 80;
// Electronic receipt (PDF) import spec sandbox (Plan 4 Milestone A).
const PDF_IMPORT_BUDGET_ID = '00000000-0000-4000-8000-000000000013';

async function seedE2EData() {
  const sql = postgres(DATABASE_URL);
  let usedBackendConnection = false;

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

    // Community Prices opt-in user + a budget they solely own (so Settings
    // loads). Sharing is left OFF/undecided (no receipt_share_settings row) so
    // the opt-in spec drives the toggle itself. Depended on by no other spec.
    if (SHARE_TOGGLE_USER.FIREBASE_UID) {
      const [shareToggleUser] = await sql<[{ id: string }]>`
        INSERT INTO users (firebase_uid, email, provider, locale, attested_us_resident, signup_country)
        VALUES (
          ${SHARE_TOGGLE_USER.FIREBASE_UID},
          ${SHARE_TOGGLE_USER.EMAIL},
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
      await sql`
        INSERT INTO budgets (id, name, currency, is_ai_generated)
        VALUES (${SHARE_TOGGLE_BUDGET_ID}::uuid, 'Share Toggle Sandbox', 'USD', false)
        ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name
      `;
      await sql`
        INSERT INTO budget_access (
          budget_id, shared_by_user_id, shared_with_email, shared_with_user_id, permission, accepted_at
        )
        VALUES (
          ${SHARE_TOGGLE_BUDGET_ID}::uuid,
          ${shareToggleUser.id},
          ${SHARE_TOGGLE_USER.EMAIL},
          ${shareToggleUser.id},
          'owner',
          NOW()
        )
        ON CONFLICT (budget_id, shared_with_email) DO NOTHING
      `;
    }

    if (STAFF_USER.FIREBASE_UID) {
      await sql`
        INSERT INTO users (firebase_uid, email, provider, locale, attested_us_resident, signup_country)
        VALUES (
          ${STAFF_USER.FIREBASE_UID},
          ${STAFF_USER.EMAIL},
          'password',
          'en-US',
          true,
          'US'
        )
        ON CONFLICT ((LOWER(email))) DO UPDATE SET
          firebase_uid = EXCLUDED.firebase_uid,
          signup_country = EXCLUDED.signup_country
      `;
      // The flag is written by the audited function, never by an UPDATE on
      // users: the is_staff guard trigger refuses a direct write from any role
      // that is not a db_owner member, and the audit row is part of the
      // contract. Re-seeding sets it true again and adds one more audit row.
      const [flagged] = await sql<[{ user_id: string; is_staff: boolean }]>`
        SELECT * FROM fn_set_staff(${STAFF_USER.EMAIL}, true, 'e2e-seed', 'e2e staff persona')
      `;
      if (!flagged?.is_staff) {
        throw new Error(
          `fn_set_staff did not flag ${STAFF_USER.EMAIL}: ${JSON.stringify(flagged)}`,
        );
      }
    }

    console.log(`  ✓ Created user: ${TEST_USER.EMAIL} (id: ${testUser.id})`);
    console.log(
      `  ✓ Created user: ${STRANGER_USER.EMAIL} (id: ${stranger.id})`,
    );
    if (STAFF_USER.FIREBASE_UID) {
      console.log(
        `  ✓ Created staff user: ${STAFF_USER.EMAIL} (is_staff via fn_set_staff)`,
      );
    }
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
      [RECEIPTS_BUDGET_ID, 'Receipts Sandbox'],
      [INSIGHTS_BUDGET_ID, 'Insights Sandbox'],
      [RECAP_BUDGET_ID, 'Recap Sandbox'],
      [LARGE_LIST_BUDGET_ID, 'Receipt Volume Sandbox'],
      [PDF_IMPORT_BUDGET_ID, 'PDF Import Sandbox'],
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
        INSERT INTO flows (budget_id, name, account_id, category_id, auto_pay, sort_order)
        VALUES (${id}::uuid, 'Shared Item', ${acct.id}, ${cat.id}, false, 1)
        RETURNING id
      `;
      await sql`
        INSERT INTO schedules (flow_id, amount, one_time_date)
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
      RECEIPTS_BUDGET_ID,
      INSIGHTS_BUDGET_ID,
      RECAP_BUDGET_ID,
      LARGE_LIST_BUDGET_ID,
      PDF_IMPORT_BUDGET_ID,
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
        'a0000000-0000-4000-8000-000000000001'::uuid,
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
        'a0000000-0000-4000-8000-000000000002'::uuid,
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
        'c0000000-0000-4000-8000-000000000001'::uuid,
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
        'c0000000-0000-4000-8000-000000000002'::uuid,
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
        'c0000000-0000-4000-8000-000000000003'::uuid,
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
        'c0000000-0000-4000-8000-000000000011'::uuid,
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
        'c0000000-0000-4000-8000-000000000021'::uuid,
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
        'c0000000-0000-4000-8000-000000000022'::uuid,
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
    console.log(
      '  ✓ Created: Expenses (parent) with Housing, Groceries (children)',
    );
    console.log('  ✓ Created: Transfers (parent)');

    // === 7. CREATE ITEMS FOR TEST BUDGET ===
    console.log('Creating flows...');

    // Paycheck item (income)
    const [paycheckItem] = await sql`
      INSERT INTO flows (id, budget_id, account_id, category_id, name, description, bank_description, auto_pay, sort_order)
      VALUES (
        'd0000000-0000-4000-8000-000000000001'::uuid,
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
      INSERT INTO schedules (id, flow_id, amount, is_repeating, is_weekly, interval_every, start_date)
      VALUES (
        'e0000000-0000-4000-8000-000000000001'::uuid,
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
      INSERT INTO flows (id, budget_id, account_id, category_id, name, description, bank_description, auto_pay, sort_order)
      VALUES (
        'd0000000-0000-4000-8000-000000000002'::uuid,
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
      INSERT INTO schedules (id, flow_id, amount, is_repeating, is_weekly, interval_every, start_date)
      VALUES (
        'e0000000-0000-4000-8000-000000000002'::uuid,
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

    // Groceries flow (expense due over a date range, with the progress bar)
    const [groceriesItem] = await sql`
      INSERT INTO flows (id, budget_id, account_id, category_id, name, description, show_progress, spans_period, auto_pay, sort_order)
      VALUES (
        'd0000000-0000-4000-8000-000000000003'::uuid,
        ${TEST_BUDGET_ID}::uuid,
        ${checkingAccount.id},
        ${groceriesCategory.id},
        'Groceries',
        'Weekly grocery shopping',
        true,
        true,
        false,
        3
      )
      ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name
      RETURNING id
    `;

    const [groceriesSchedule] = await sql`
      INSERT INTO schedules (id, flow_id, amount, is_repeating, is_weekly, interval_every, start_date)
      VALUES (
        'e0000000-0000-4000-8000-000000000003'::uuid,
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

    // Receipts sandbox content (receipt feature e2e): a 'Walmart Run'
    // item matching the stubbed parse fixture (merchant 'Walmart', total
    // $14.93; fixture receipt date 2026-06-08 is a Monday), so suggestion
    // and merchant-learning auto-link paths are deterministic and
    // isolated from every other spec's budget.
    const [receiptsAccount] = await sql`
      INSERT INTO accounts (id, budget_id, name, balance, type, sort_order)
      VALUES (
        'a0000000-0000-4000-8000-00000000000c'::uuid,
        ${RECEIPTS_BUDGET_ID}::uuid,
        'Receipts Checking',
        100000,
        1,
        1
      )
      ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name
      RETURNING id
    `;
    const [receiptsCategory] = await sql`
      INSERT INTO categories (id, budget_id, type, name, icon_name, sort_order)
      VALUES (
        'c0000000-0000-4000-8000-00000000000c'::uuid,
        ${RECEIPTS_BUDGET_ID}::uuid,
        'E',
        'Receipt Groceries',
        'cart',
        1
      )
      ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name
      RETURNING id
    `;
    const [walmartItem] = await sql`
      INSERT INTO flows (id, budget_id, account_id, category_id, name, description, auto_pay, sort_order)
      VALUES (
        'd0000000-0000-4000-8000-00000000000c'::uuid,
        ${RECEIPTS_BUDGET_ID}::uuid,
        ${receiptsAccount.id},
        ${receiptsCategory.id},
        'Walmart Run',
        'Weekly Walmart trip (receipt e2e fixture target)',
        false,
        1
      )
      ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name
      RETURNING id
    `;
    const [walmartSchedule] = await sql`
      INSERT INTO schedules (id, flow_id, amount, is_repeating, is_weekly, interval_every, start_date)
      VALUES (
        'e0000000-0000-4000-8000-00000000000c'::uuid,
        ${walmartItem.id},
        1493,
        true,
        true,
        1,
        '2026-06-01'
      )
      ON CONFLICT (id) DO UPDATE SET amount = EXCLUDED.amount
      RETURNING id
    `;
    await sql`
      INSERT INTO schedule_weekdays (schedule_id, day_of_week)
      VALUES (${walmartSchedule.id}, 2)
      ON CONFLICT DO NOTHING
    `;

    // Transfer item (savings transfer)
    const [transferItem] = await sql`
      INSERT INTO flows (id, budget_id, account_id, transfer_to_account_id, category_id, name, description, auto_pay, sort_order)
      VALUES (
        'd0000000-0000-4000-8000-000000000004'::uuid,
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
      INSERT INTO schedules (id, flow_id, amount, is_repeating, is_weekly, interval_every, start_date)
      VALUES (
        'e0000000-0000-4000-8000-000000000004'::uuid,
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
    console.log(
      '  ✓ Created: Groceries (weekly, $200.00, track actuals enabled)',
    );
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
        budget_id, flow_id, schedule_id, position, status, due_date, name, description, amount, budgeted_amount,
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
        budget_id, flow_id, schedule_id, position, status, due_date, name, description, amount, budgeted_amount,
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
        'a0000000-0000-4000-8000-000000000099'::uuid,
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
        'c0000000-0000-4000-8000-000000000099'::uuid,
        ${STRANGER_BUDGET_ID}::uuid,
        'E',
        'Stranger Expenses',
        'cart',
        1
      )
      ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name
    `;

    console.log(`  ✓ Created: Stranger's account and category`);

    // Scan-cap fixture (Plan 2 decision 10: scanning is free up to a monthly
    // cap): the stranger (a free user) gets 10 historical receipts so the
    // scan-cap e2e spec can assert existing receipts stay visible. These are
    // seeded with created_by_user_id = NULL (like a backup restore), so per
    // migration 077 they never enter the scan-usage ledger and therefore do
    // NOT consume the stranger's fresh 5/month allowance - the spec needs the
    // free user to start with quota available to prove "scan up to 5, then the
    // cap 429s".
    for (let scan = 1; scan <= 10; scan++) {
      const suffix = String(scan).padStart(2, '0');
      await sql`
        INSERT INTO receipts (
          id, budget_id, parse_status, merchant_raw, merchant_normalized,
          receipt_date, total_amount, currency, fingerprint,
          created_by_user_id
        )
        VALUES (
          ${`f0000000-0000-4000-8000-0000000000${suffix}`}::uuid,
          ${STRANGER_BUDGET_ID}::uuid,
          'C',
          ${`Historical Receipt ${scan}`},
          ${`HISTORICAL RECEIPT ${scan}`},
          '2026-06-01',
          ${scan * 100},
          'USD',
          ${`historical-receipt-${suffix}`},
          NULL
        )
        ON CONFLICT (id) DO NOTHING
      `;
    }
    console.log(
      `  ✓ Created: 10 historical (non-consuming) receipts for the stranger`,
    );

    // Receipt list-at-scale fixture: a testUser budget with many receipts so the
    // list can be screenshotted at realistic volume. Varied merchants/dates/
    // totals; non-consuming (created_by NULL) so they never touch the quota.
    // IDs use the f2 prefix: f0 is the historical receipts and f1 is the
    // community cohort (hex-suffixed), so a shared prefix here would collide via
    // ON CONFLICT (id) DO NOTHING and orphan cohort line items - keep f2 unique.
    const LARGE_LIST_MERCHANTS = [
      'Walmart',
      'Kroger',
      'Target',
      'Costco',
      'Safeway',
      "Trader Joe's",
      'Whole Foods',
      'Aldi',
      'Publix',
      'CVS',
    ];
    for (let n = 1; n <= LARGE_LIST_RECEIPT_COUNT; n++) {
      const suffix = String(n).padStart(2, '0');
      const merchant = LARGE_LIST_MERCHANTS[n % LARGE_LIST_MERCHANTS.length];
      const month = String(((n - 1) % 6) + 1).padStart(2, '0');
      const day = String(((n - 1) % 28) + 1).padStart(2, '0');
      const total = 500 + ((n * 137) % 9500);
      await sql`
        INSERT INTO receipts (
          id, budget_id, parse_status, merchant_raw, merchant_normalized,
          receipt_date, total_amount, currency, fingerprint,
          created_by_user_id
        )
        VALUES (
          ${`f2000000-0000-4000-8000-0000000000${suffix}`}::uuid,
          ${LARGE_LIST_BUDGET_ID}::uuid,
          'C',
          ${merchant},
          ${merchant.toUpperCase()},
          ${`2026-${month}-${day}`},
          ${total},
          'USD',
          ${`large-list-${suffix}`},
          NULL
        )
        ON CONFLICT (id) DO NOTHING
      `;
    }
    console.log(
      `  ✓ Created: ${LARGE_LIST_RECEIPT_COUNT} receipts for the volume sandbox`,
    );

    // Insights dashboard fixture (Plan 2 2.0b): the premium owner's budget with
    // repeat-product line items across three months and two stores, so every
    // insight card has "ready" data. Isolated from the receipt-linking sandbox
    // so its exact counts stay stable. Line items are wiped first for an
    // idempotent re-seed (receipts use ON CONFLICT (id) DO NOTHING).
    // Lines carry qty + a recognized unit so the basis-aware report engine
    // prices them per unit (milk per gallon, eggs per each).
    const insightReceipts: Array<{
      id: string;
      store: string;
      date: string;
      lines: Array<
        [prod: string, name: string, price: number, qty: number, unit: string]
      >;
    }> = [
      {
        id: 'e1000000-0000-4000-8000-000000000001',
        store: 'Kroger',
        date: '2026-01-10',
        lines: [
          ['milk', 'Milk', 300, 1, 'gal'],
          ['eggs', 'Eggs', 250, 12, 'ct'],
        ],
      },
      {
        id: 'e1000000-0000-4000-8000-000000000002',
        store: 'Walmart',
        date: '2026-02-10',
        lines: [
          ['milk', 'Milk', 280, 1, 'gal'],
          ['eggs', 'Eggs', 240, 12, 'ct'],
        ],
      },
      {
        id: 'e1000000-0000-4000-8000-000000000003',
        store: 'Kroger',
        date: '2026-03-10',
        lines: [['milk', 'Milk', 340, 1, 'gal']],
      },
      {
        id: 'e1000000-0000-4000-8000-000000000004',
        store: 'Kroger',
        date: '2026-03-12',
        lines: [['eggs', 'Eggs', 260, 12, 'ct']],
      },
    ];
    await sql`DELETE FROM receipt_line_items WHERE budget_id = ${INSIGHTS_BUDGET_ID}::uuid`;
    for (const r of insightReceipts) {
      const total = r.lines.reduce((s, [, , price]) => s + price, 0);
      await sql`
        INSERT INTO receipts (
          id, budget_id, parse_status, needs_review, merchant_raw,
          merchant_normalized, receipt_date, total_amount, currency,
          fingerprint, line_item_count, created_by_user_id
        ) VALUES (
          ${r.id}::uuid, ${INSIGHTS_BUDGET_ID}::uuid, 'C', false, ${r.store},
          ${r.store.toUpperCase()}, ${r.date}, ${total}, 'USD',
          ${`insight-${r.id.slice(-4)}`}, ${r.lines.length}, ${testUser.id}
        )
        ON CONFLICT (id) DO UPDATE SET line_item_count = EXCLUDED.line_item_count
      `;
      let lineNo = 1;
      for (const [prod, name, price, qty, unit] of r.lines) {
        await sql`
          INSERT INTO receipt_line_items (
            receipt_id, budget_id, line_no, raw_text, name_normalized,
            product_canonical, quantity, unit, total_price, is_discount,
            taxonomy_version
          ) VALUES (
            ${r.id}::uuid, ${INSIGHTS_BUDGET_ID}::uuid, ${lineNo},
            ${name.toUpperCase()}, ${name}, ${prod}, ${qty}, ${unit},
            ${price}, false, 1
          )
        `;
        lineNo++;
      }
    }
    console.log(
      '  ✓ Created: insights fixture (4 receipts, repeat products across 3 months)',
    );

    // --- Recap fixture (Plan 2 2.0c): receipts dated RELATIVE to now so the
    // Year/Month in Receipts decks are "ready" whenever the suite runs. The
    // dashboard computes the featured year + last completed month from the
    // current date, so static dates would drift; we seed into those periods. ---
    {
      const now = new Date();
      const isJan = now.getMonth() === 0;
      const featuredYear = isJan ? now.getFullYear() - 1 : now.getFullYear();
      const lm = new Date(now.getFullYear(), now.getMonth(), 1);
      lm.setDate(0); // last day of the previous month
      const lmKey = `${lm.getFullYear()}-${String(lm.getMonth() + 1).padStart(2, '0')}`;

      const recapReceipts: Array<{
        id: string;
        store: string;
        date: string;
        lines: Array<[prod: string, name: string, price: number]>;
      }> = [
        {
          id: 'e2000000-0000-4000-8000-000000000001',
          store: 'Kroger',
          date: `${featuredYear}-01-15`,
          lines: [
            ['milk', 'Milk', 300],
            ['eggs', 'Eggs', 250],
          ],
        },
        {
          id: 'e2000000-0000-4000-8000-000000000002',
          store: 'Walmart',
          date: `${featuredYear}-02-15`,
          lines: [
            ['milk', 'Milk', 310],
            ['eggs', 'Eggs', 240],
          ],
        },
        {
          id: 'e2000000-0000-4000-8000-000000000003',
          store: 'Kroger',
          date: `${lmKey}-05`,
          lines: [
            ['milk', 'Milk', 330],
            ['bread', 'Bread', 200],
          ],
        },
        {
          id: 'e2000000-0000-4000-8000-000000000004',
          store: 'Kroger',
          date: `${lmKey}-13`,
          lines: [['milk', 'Milk', 340]],
        },
        {
          id: 'e2000000-0000-4000-8000-000000000005',
          store: 'Walmart',
          date: `${lmKey}-21`,
          lines: [
            ['milk', 'Milk', 360],
            ['eggs', 'Eggs', 260],
          ],
        },
      ];
      await sql`DELETE FROM receipt_line_items WHERE budget_id = ${RECAP_BUDGET_ID}::uuid`;
      for (const r of recapReceipts) {
        const total = r.lines.reduce((s, [, , price]) => s + price, 0);
        await sql`
          INSERT INTO receipts (
            id, budget_id, parse_status, needs_review, merchant_raw,
            merchant_normalized, receipt_date, total_amount, currency,
            fingerprint, line_item_count, created_by_user_id
          ) VALUES (
            ${r.id}::uuid, ${RECAP_BUDGET_ID}::uuid, 'C', false, ${r.store},
            ${r.store.toUpperCase()}, ${r.date}, ${total}, 'USD',
            ${`recap-${r.id.slice(-4)}`}, ${r.lines.length}, ${testUser.id}
          )
          ON CONFLICT (id) DO UPDATE SET line_item_count = EXCLUDED.line_item_count
        `;
        let lineNo = 1;
        for (const [prod, name, price] of r.lines) {
          await sql`
            INSERT INTO receipt_line_items (
              receipt_id, budget_id, line_no, raw_text, name_normalized,
              product_canonical, unit_price, total_price, is_discount,
              taxonomy_version
            ) VALUES (
              ${r.id}::uuid, ${RECAP_BUDGET_ID}::uuid, ${lineNo},
              ${name.toUpperCase()}, ${name}, ${prod}, ${price}, ${price}, false, 1
            )
          `;
          lineNo++;
        }
      }
      console.log(
        `  ✓ Created: recap fixture (5 receipts in ${featuredYear}, 3 in ${lmKey})`,
      );
    }

    // --- Community prices pipeline fixture (Plan 2.5) ------------------------
    // A multi-contributor, MULTI-WEEK, MULTI-STORE fixture for the contribution
    // -> rollup -> query e2e and the Community Insights charts. The viewer
    // (testUser) shares and has repeat products in a dense area (Boise), so once
    // the cron jobs run the cells PUBLISH and the charts render real shapes:
    //   - commmilk + commbread: 20 contributors buy both EVERY week for 8 weeks
    //     (a gentle upward trend + a per-contributor spread), plus testUser = 21
    //     distinct contributors per weekly cell at every geo level -> a weekly
    //     series with a p25-p75 band (chart 1) and >=2 published comparisons
    //     (charts 2 + 4).
    //   - commtruffle: only 5 contributors -> stays below k = 20 and SUPPRESSED.
    //   - testUser buys at 3 stores across the weeks -> the multi-store rows the
    //     store cheat-sheet (chart 3) needs.
    // A separate empty budget testUser owns drives the suppressed "build your
    // area" recruiting message.
    //
    // The community attribution is per-SCANNER (created_by_user_id), so each
    // contributor is a distinct user; we reuse the same 20 across the 8 weeks.
    {
      const AREA = {
        country: 'US',
        state: 'ID',
        city: 'Boise',
        postal: '83702',
      };

      for (const [id, name] of [
        [COMMUNITY_BUDGET_ID, 'Community Sandbox'],
        [COMMUNITY_EMPTY_BUDGET_ID, 'Community Empty'],
      ]) {
        await sql`
          INSERT INTO budgets (id, name, currency, is_ai_generated)
          VALUES (${id}::uuid, ${name}, 'USD', false)
          ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name
        `;
        await sql`
          INSERT INTO budget_access (
            budget_id, shared_by_user_id, shared_with_email,
            shared_with_user_id, permission, accepted_at
          )
          VALUES (${id}::uuid, ${testUser.id}, ${TEST_USER.EMAIL},
            ${testUser.id}, 'owner', NOW())
          ON CONFLICT (budget_id, shared_with_email) DO NOTHING
        `;
      }

      // The cohort's receipts live here; testUser has NO budget_access to it, so
      // they feed the pool (scanner attribution) without polluting testUser's
      // own "you" data in COMMUNITY_BUDGET_ID.
      await sql`
        INSERT INTO budgets (id, name, currency, is_ai_generated)
        VALUES (${COMMUNITY_CONTRIB_BUDGET_ID}::uuid, 'Community Contributors', 'USD', false)
        ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name
      `;

      // Per-product RECOGNIZED unit: since the reports rebuild the
      // contribution job pools only measure-basis lines (canonical-unit
      // rates), so every pooled product needs a unit the shared
      // `receiptUnits` module understands ('loaf' would be excluded).
      const COMM_UNIT: Record<string, string> = {
        commmilk: 'gal',
        commbread: 'ea',
        commtruffle: 'oz',
        // Real-taxonomy products the docs Family Budget also buys, so its
        // Stores & Savings / Price History captures show live area prices.
        milk: 'gal',
        eggs: 'ct',
      };
      const COMM_STORES = [
        { raw: 'Kroger', norm: 'KROGER' },
        { raw: 'Safeway', norm: 'SAFEWAY' },
        { raw: 'Costco', norm: 'COSTCO' },
      ];
      // A full year of weekly cohort cells, so the published area series
      // (Area Prices chart, the Price History band) spans the whole current
      // year in the docs captures instead of starting a few weeks back.
      const COMM_WEEKS = 52;

      // New community receipt UUIDs use the f2 prefix in a HIGH node band
      // (0x010000+) that cannot collide with the f1 cohort (hex-suffixed) or the
      // f2 large-list sandbox (`...0000NN` decimal): a clash via ON CONFLICT (id)
      // DO NOTHING would orphan line items and drop a product below k.
      let commSeq = 0;
      const commId = () =>
        `f2000000-0000-4000-8000-${(0x010000 + commSeq++)
          .toString(16)
          .padStart(12, '0')}`;

      // Helper: a completed, placeable, scanner-attributed receipt + line items
      // dated `daysAgo` back (drives the weekly series) at a given store, in the
      // given budget (cohort -> contributor budget, testUser -> their own).
      const seedCommReceipt = async (opts: {
        budgetId: string;
        scannerId: string;
        daysAgo: number;
        store: { raw: string; norm: string };
        lines: Array<[prod: string, name: string, price: number, qty?: number]>;
      }) => {
        const id = commId();
        const total = opts.lines.reduce((s, [, , p]) => s + p, 0);
        await sql`
          INSERT INTO receipts (
            id, budget_id, parse_status, needs_review, user_corrected,
            merchant_raw, merchant_normalized, receipt_date, total_amount,
            currency, store_country, store_state, store_city, store_postal,
            fingerprint, line_item_count, created_by_user_id
          ) VALUES (
            ${id}::uuid, ${opts.budgetId}::uuid, 'C', false, false,
            ${opts.store.raw}, ${opts.store.norm},
            CURRENT_DATE - ${opts.daysAgo}::int,
            ${total}, 'USD',
            ${AREA.country}, ${AREA.state}, ${AREA.city}, ${AREA.postal},
            ${`comm-${id.slice(-12)}`}, ${opts.lines.length}, ${opts.scannerId}
          )
          ON CONFLICT (id) DO UPDATE SET line_item_count = EXCLUDED.line_item_count
        `;
        let lineNo = 1;
        for (const [prod, name, price, qty] of opts.lines) {
          await sql`
            INSERT INTO receipt_line_items (
              receipt_id, budget_id, line_no, raw_text, name_normalized,
              product_canonical, quantity, unit, unit_price, total_price,
              is_discount, taxonomy_version
            ) VALUES (
              ${id}::uuid, ${opts.budgetId}::uuid, ${lineNo},
              ${name.toUpperCase()}, ${name}, ${prod}, ${qty ?? null},
              ${COMM_UNIT[prod] ?? 'ea'},
              ${price}, ${price}, false, 1
            )
            ON CONFLICT DO NOTHING
          `;
          lineNo++;
        }
      };

      // 20 contributor users, each sharing, each buying milk + bread EVERY week
      // for 8 weeks (gentle upward trend + per-contributor spread so each weekly
      // cell clears k and carries a real p25-p75 band). The first 5 also buy
      // truffle, which stays below k and suppressed.
      for (let i = 0; i < 20; i++) {
        const hex = i.toString(16).padStart(2, '0');
        const userId = `c1000000-0000-4000-8000-0000000000${hex}`;
        await sql`
          INSERT INTO users (id, firebase_uid, email, provider, locale, attested_us_resident, signup_country)
          VALUES (${userId}::uuid, ${`comm-contrib-${i}`}, ${`comm-contrib-${i}@e2etest.com`}, 'password', 'en-US', true, 'US')
          ON CONFLICT (firebase_uid) DO NOTHING
        `;
        await sql`
          INSERT INTO receipt_share_settings (user_id, enabled, decided_at, enabled_at, consent_version)
          VALUES (${userId}::uuid, true, now(), now(), 1)
          ON CONFLICT (user_id) DO UPDATE SET enabled = true, enabled_at = now()
        `;
        for (let wk = 0; wk < COMM_WEEKS; wk++) {
          const daysAgo = (COMM_WEEKS - 1 - wk) * 7 + 3; // last wk = most recent
          // Gentle upward year-long trends ANCHORED ON THEIR ENDING VALUES:
          // the newest-week medians (378/388/323/303/261) are pinned by the
          // docs capture spec and the Stores & Savings fixtures, so extending
          // the series must not move the current week.
          const back = COMM_WEEKS - 1 - wk;
          const milk = 303 - Math.round(back * 0.5) + ((i % 7) - 3) * 4;
          const bread = 261 - Math.round(back * 0.4) + ((i % 5) - 2) * 4;
          const lines: Array<[string, string, number, number?]> = [
            ['commmilk', 'Milk', milk],
            ['commbread', 'Bread', bread],
            // Family Budget's real products: milk per gallon around $3.50-4.05,
            // a dozen eggs around $3.60-4.20 (qty 12 so the pooled rate is
            // per each, not per dozen), and a sourdough loaf around $4.20-4.80.
            // Three taxonomy products publish, so the Area Prices summary
            // clears AREA_SUMMARY_MIN_PRODUCTS and shows a real change.
            [
              'milk',
              'Whole milk',
              378 - Math.round(back * 0.5) + ((i % 7) - 3) * 5,
              1,
            ],
            [
              'eggs',
              'Eggs',
              388 - Math.round(back * 0.5) + ((i % 5) - 2) * 6,
              12,
            ],
            // Near the docs family's own ~$2.89 loaf so the area median
            // reads as a plausible neighborhood price, not bad data.
            [
              'bread',
              'Sourdough bread',
              323 - Math.round(back * 0.5) + ((i % 6) - 2) * 5,
              1,
            ],
          ];
          if (i < 5) lines.push(['commtruffle', 'Truffle', 4500 + i * 100]);
          await seedCommReceipt({
            budgetId: COMMUNITY_CONTRIB_BUDGET_ID,
            scannerId: userId,
            daysAgo,
            store: COMM_STORES[0],
            lines,
          });
        }
      }

      // testUser shares, sets their area (the comparison reads this, not the
      // latest receipt), and shops across the same 8 weeks at 3 stores: the 21st
      // distinct contributor, the "you" line for chart 1, and the multi-store
      // rows for the store cheat-sheet (chart 3). They buy milk EVERY week but
      // bread only on the even weeks, so the two products have DISTINCT purchase
      // frequencies (milk 8, bread 4): the dashboard surfaces products
      // most-frequent-first, so milk must lead - nothing is keyed to an item.
      await sql`
        INSERT INTO receipt_share_settings
          (user_id, enabled, decided_at, enabled_at, consent_version,
           area_country, area_state, area_city, area_postal)
        VALUES (${testUser.id}, true, now(), now(), 1,
           ${AREA.country}, ${AREA.state}, ${AREA.city}, ${AREA.postal})
        ON CONFLICT (user_id) DO UPDATE SET
          enabled = true, enabled_at = now(),
          area_country = ${AREA.country}, area_state = ${AREA.state},
          area_city = ${AREA.city}, area_postal = ${AREA.postal}
      `;
      for (let wk = 0; wk < COMM_WEEKS; wk++) {
        const daysAgo = (COMM_WEEKS - 1 - wk) * 7 + 3;
        const store = COMM_STORES[wk % COMM_STORES.length];
        const bias =
          store.norm === 'SAFEWAY' ? 8 : store.norm === 'COSTCO' ? -10 : 0;
        const back = COMM_WEEKS - 1 - wk;
        const milk = 306 - Math.round(back * 0.4) + bias;
        const bread = 256 - Math.round(back * 0.3) + Math.round(bias / 2);
        const lines: Array<[string, string, number]> = [
          ['commmilk', 'Milk', milk],
        ];
        if (wk % 2 === 0) lines.push(['commbread', 'Bread', bread]);
        await seedCommReceipt({
          budgetId: COMMUNITY_BUDGET_ID,
          scannerId: testUser.id,
          daysAgo,
          store,
          lines,
        });
      }

      console.log(
        `  ✓ Created: community fixture (${COMM_WEEKS}-week milk+bread series, ` +
          '21 Boise contributors; 5 truffle suppressed; testUser at 3 stores; ' +
          'run the cron jobs to publish)',
      );
    }

    if (process.env.DOCS_SCREENSHOTS === '1') {
      await seedDocScreenshotData(
        sql,
        testUser.id,
        TEST_BUDGET_ID,
        RESOLVE_BUDGET_ID,
      );
    }

    if (process.env.MARKETING_SCREENSHOTS === '1') {
      usedBackendConnection = true;
      await seedMarketingScreenshotData(
        sql,
        testUser.id,
        TEST_USER.FIREBASE_UID,
      );
    }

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
    if (usedBackendConnection) await closeConnection();
  }
}

seedE2EData()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error('Fatal error:', error);
    process.exit(1);
  });
