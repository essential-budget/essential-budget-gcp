#!/usr/bin/env bun

import { exec } from 'child_process';
import { promisify } from 'util';
import { readFile, writeFile } from 'fs/promises';

const execAsync = promisify(exec);

// Append singular Row type aliases to generated file
async function appendSingularAliases() {
  console.log('📝 Adding singular Row type aliases...');

  const filePath = './src/db/types.generated.ts';
  const content = await readFile(filePath, 'utf-8');

  const singularAliases = `

// ============================================================================
// SINGULAR ROW TYPE ALIASES (for cleaner code when working with single rows)
// ============================================================================
// Note: These have "Row" suffix to avoid conflicts with frontend types from @my-eb-app/shared
// - AccountRow = database row type (name, sort_order, etc.)
// - Account (from shared) = API type (nm, sort, etc.)

export type AccountRow = Accounts;
export type AccountRowInput = AccountsInput;

export type AiMessageRow = AiMessages;
export type AiMessageRowInput = AiMessagesInput;

export type AiSessionRow = AiSessions;
export type AiSessionRowInput = AiSessionsInput;

export type AuditLogRow = AuditLogs;
export type AuditLogRowInput = AuditLogsInput;

export type BudgetAccessRow = BudgetAccess;
export type BudgetAccessRowInput = BudgetAccessInput;

export type BudgetRow = Budgets;
export type BudgetRowInput = BudgetsInput;

export type CategoryRow = Categories;
export type CategoryRowInput = CategoriesInput;

export type EmailPreferencesRow = EmailPreferences;
export type EmailPreferencesRowInput = EmailPreferencesInput;

export type FeatureFlagRow = FeatureFlags;
export type FeatureFlagRowInput = FeatureFlagsInput;

export type HistoryRow = History;
export type HistoryRowInput = HistoryInput;

export type ItemRow = Items;
export type ItemRowInput = ItemsInput;

export type ItemDeletedPositionRow = ItemDeletedPositions;
export type ItemDeletedPositionRowInput = ItemDeletedPositionsInput;

export type ItemEventChangeRow = ItemEventChanges;
export type ItemEventChangeRowInput = ItemEventChangesInput;

export type ItemResolvedPositionRow = ItemResolvedPositions;
export type ItemResolvedPositionRowInput = ItemResolvedPositionsInput;

export type MigrationRow = Migrations;
export type MigrationRowInput = MigrationsInput;

export type PublicBudgetUserRow = PublicBudgetUsers;
export type PublicBudgetUserRowInput = PublicBudgetUsersInput;

export type RateLimitLogRow = RateLimitLog;
export type RateLimitLogRowInput = RateLimitLogInput;

export type ScheduleMonthlyDateRow = ScheduleMonthlyDates;
export type ScheduleMonthlyDateRowInput = ScheduleMonthlyDatesInput;

export type ScheduleWeekdayRow = ScheduleWeekdays;
export type ScheduleWeekdayRowInput = ScheduleWeekdaysInput;

export type ScheduleRow = Schedules;
export type ScheduleRowInput = SchedulesInput;

export type SubscriptionRow = Subscriptions;
export type SubscriptionRowInput = SubscriptionsInput;

export type TransactionHashRow = TransactionHashes;
export type TransactionHashRowInput = TransactionHashesInput;

export type TransactionRow = Transactions;
export type TransactionRowInput = TransactionsInput;

export type UserRow = Users;
export type UserRowInput = UsersInput;
`;

  await writeFile(filePath, content + singularAliases);
  console.log('✅ Singular aliases added');
}

// Option 1: Using pg-to-ts
async function generateTypesWithPgToTs() {
  console.log('📝 Generating types with pg-to-ts...');

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error('❌ DATABASE_URL environment variable is required');
    process.exit(1);
  }

  try {
    const { stdout, stderr } = await execAsync(`
      pg-to-ts generate \
        -c "${databaseUrl}" \
        -o ./src/db/types.generated.ts
    `);

    if (stderr) {
      console.error('Warnings:', stderr);
    }

    console.log('✅ Types generated successfully');
    if (stdout) {
      console.log(stdout);
    }

    // Append singular Row type aliases
    await appendSingularAliases();
  } catch (error) {
    console.error('❌ Failed to generate types:', error);
    process.exit(1);
  }
}

// Option 2: Using kysely-codegen
async function generateTypesWithKysely() {
  console.log('📝 Generating types with kysely-codegen...');

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error('❌ DATABASE_URL environment variable is required');
    process.exit(1);
  }

  try {
    const { stdout, stderr } = await execAsync(`
      kysely-codegen \
        --connection-string "${databaseUrl}" \
        --out-file ./src/db/kysely-types.ts
    `);

    if (stderr) {
      console.error('Warnings:', stderr);
    }

    console.log('✅ Kysely types generated successfully');
    if (stdout) {
      console.log(stdout);
    }
  } catch (error) {
    console.error('❌ Failed to generate Kysely types:', error);
    process.exit(1);
  }
}

// Run type generation based on command line argument
async function main() {
  const generator = process.argv[2] || 'pg-to-ts';

  console.log(`🚀 Starting type generation with ${generator}...\n`);

  if (generator === 'kysely') {
    await generateTypesWithKysely();
  } else {
    await generateTypesWithPgToTs();
  }

  console.log('\n🎉 Type generation completed!');
}

// Run if called directly
if (import.meta.main) {
  main().catch(error => {
    console.error('Fatal error:', error);
    process.exit(1);
  });
}