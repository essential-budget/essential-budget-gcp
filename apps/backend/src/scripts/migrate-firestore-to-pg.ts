import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { sql } from '../db/config';
import { userQueries, subscriptionQueries, budgetQueries, accountQueries, itemQueries, scheduleQueries, transactionHashQueries } from '../db/query-helpers';

// Initialize Firebase Admin
initializeApp({
  credential: cert({
    projectId: process.env.FIREBASE_PROJECT_ID,
    clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
    privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
  }),
});

const firestore = getFirestore();

// Progress tracking
let totalMigrated = {
  users: 0,
  subscriptions: 0,
  budgets: 0,
  accounts: 0,
  categories: 0,
  items: 0,
};

async function migrateUsers() {
  console.log('🔄 Migrating users...');
  const usersSnapshot = await firestore.collection('users').get();

  for (const doc of usersSnapshot.docs) {
    const data = doc.data();

    try {
      const user = await userQueries.create({
        firebase_uid: doc.id,
        email: data.email || '',
        display_name: data.displayName || null,
        photo_url: data.photoUrl || null,
      });
      totalMigrated.users++;

      // Migrate subscription data from user document (if exists)
      if (data.stripeCustomerId || data.subscriptionStatus) {
        try {
          await subscriptionQueries.upsert({
            user_id: user.id,
            stripe_customer_id: data.stripeCustomerId || null,
            stripe_subscription_id: undefined, // Will be migrated from subscriptions collection
            status: data.subscriptionStatus || 'free',
            tier: data.subscriptionTier || 'free',
            source: undefined,
            current_period_start: undefined,
            current_period_end: undefined,
            cancel_at: undefined,
            canceled_at: undefined,
            trial_start: undefined,
            trial_end: undefined,
          });
          totalMigrated.subscriptions++;
        } catch (subError) {
          console.error(`Failed to migrate subscription for user ${doc.id}:`, subError);
        }
      }
    } catch (error) {
      console.error(`Failed to migrate user ${doc.id}:`, error);
    }
  }

  console.log(`✅ Migrated ${totalMigrated.users} users`);
  console.log(`✅ Migrated ${totalMigrated.subscriptions} subscriptions`);
}

async function migrateSubscriptions() {
  console.log('🔄 Migrating subscriptions collection...');

  // Get all subscriptions from the dedicated collection
  const subscriptionsSnapshot = await firestore.collection('subscriptions').get();

  for (const doc of subscriptionsSnapshot.docs) {
    const data = doc.data();

    try {
      // Find the user by their firebase UID
      const user = await userQueries.findByFirebaseUid(data.userId);

      if (user) {
        // Update or create subscription for this user
        await subscriptionQueries.upsert({
          user_id: user.id,
          stripe_customer_id: data.stripeCustomerId || null,
          stripe_subscription_id: data.stripeSubscriptionId || null,
          status: data.status || 'free',
          tier: data.tier || 'free',
          source: data.source || null,
          current_period_start: data.currentPeriodStart?.toDate() || null,
          current_period_end: data.currentPeriodEnd?.toDate() || null,
          cancel_at: data.cancelAt?.toDate() || null,
          canceled_at: data.canceledAt?.toDate() || null,
          trial_start: data.trialStart?.toDate() || null,
          trial_end: data.trialEnd?.toDate() || null,
        });
        totalMigrated.subscriptions++;
      }
    } catch (error) {
      console.error(`Failed to migrate subscription ${doc.id}:`, error);
    }
  }

  console.log(`✅ Migrated ${totalMigrated.subscriptions} subscriptions from collection`);
}

async function migrateBudgets() {
  console.log('🔄 Migrating budgets...');
  const usersSnapshot = await firestore.collection('users').get();

  for (const userDoc of usersSnapshot.docs) {
    // Get user from PostgreSQL
    const pgUser = await userQueries.findByFirebaseUid(userDoc.id);
    if (!pgUser) {
      console.warn(`User ${userDoc.id} not found in PostgreSQL`);
      continue;
    }

    const budgetsSnapshot = await firestore
      .collection('users')
      .doc(userDoc.id)
      .collection('budgets')
      .get();

    for (const budgetDoc of budgetsSnapshot.docs) {
      const data = budgetDoc.data();

      try {
        await budgetQueries.create(pgUser.id, {
          name: data.name || 'Unnamed Budget',
          currency: data.currency || 'USD',
          sort_order: data.sortOrder || 0,
          is_ai_generated: data.isAiGenerated ?? false,
          is_integrated_ai: data.isIntegratedAi ?? false,
        });
        totalMigrated.budgets++;
      } catch (error) {
        console.error(`Failed to migrate budget ${budgetDoc.id}:`, error);
      }
    }
  }

  console.log(`✅ Migrated ${totalMigrated.budgets} budgets`);
}

async function migrateAccounts() {
  console.log('🔄 Migrating accounts...');
  const usersSnapshot = await firestore.collection('users').get();

  for (const userDoc of usersSnapshot.docs) {
    const pgUser = await userQueries.findByFirebaseUid(userDoc.id);
    if (!pgUser) continue;

    const accountsSnapshot = await firestore
      .collection('users')
      .doc(userDoc.id)
      .collection('accounts')
      .get();

    for (const accountDoc of accountsSnapshot.docs) {
      const data = accountDoc.data();

      try {
        await accountQueries.create(pgUser.id, {
          name: data.name || 'Unnamed Account',
          description: data.description || null,
          balance: parseFloat(data.balance) || 0,
          foreground_color: data.foregroundColor || null,
          background_color: data.backgroundColor || null,
          icon_name: data.iconName || null,
          sort_order: data.sortOrder || 0,
        });
        totalMigrated.accounts++;
      } catch (error) {
        console.error(`Failed to migrate account ${accountDoc.id}:`, error);
      }
    }
  }

  console.log(`✅ Migrated ${totalMigrated.accounts} accounts`);
}

async function migrateCategories() {
  console.log('🔄 Migrating categories...');
  const usersSnapshot = await firestore.collection('users').get();

  for (const userDoc of usersSnapshot.docs) {
    const pgUser = await userQueries.findByFirebaseUid(userDoc.id);
    if (!pgUser) continue;

    const categoriesSnapshot = await firestore
      .collection('users')
      .doc(userDoc.id)
      .collection('categories')
      .get();

    for (const categoryDoc of categoriesSnapshot.docs) {
      const data = categoryDoc.data();

      try {
        // Note: categoryQueries.create needs to be implemented
        // For now, using direct SQL
        await sql`
          INSERT INTO categories (
            user_id, budget_id, name, type, color, icon,
            parent_id, sort_order, is_system
          ) VALUES (
            ${pgUser.id}, ${data.budgetId}, ${data.name}, ${data.type},
            ${data.color}, ${data.icon}, ${data.parentId},
            ${data.sortOrder}, ${data.isSystem}
          )`;
        totalMigrated.categories++;
      } catch (error) {
        console.error(`Failed to migrate category ${categoryDoc.id}:`, error);
      }
    }
  }

  console.log(`✅ Migrated ${totalMigrated.categories} categories`);
}

async function migrateItems() {
  console.log('🔄 Migrating items...');
  const usersSnapshot = await firestore.collection('users').get();

  for (const userDoc of usersSnapshot.docs) {
    const pgUser = await userQueries.findByFirebaseUid(userDoc.id);
    if (!pgUser) continue;

    // Get items from both budgets and standalone items collections
    const budgetsSnapshot = await firestore
      .collection('users')
      .doc(userDoc.id)
      .collection('budgets')
      .get();

    for (const budgetDoc of budgetsSnapshot.docs) {
      const itemsSnapshot = await firestore
        .collection('users')
        .doc(userDoc.id)
        .collection('budgets')
        .doc(budgetDoc.id)
        .collection('items')
        .get();

      for (const itemDoc of itemsSnapshot.docs) {
        const data = itemDoc.data();

        try {
          // Preserve transaction hashes for duplicate detection
          let txHash = null;
          if (data.txHsh && Array.isArray(data.txHsh)) {
            txHash = data.txHsh.map((hash: { h: string; t?: { toDate: () => Date } }) => ({
              h: hash.h,
              t: hash.t?.toDate() || new Date(),
            }));
          }

          // Extract transaction hash for duplicate detection
          const transactionHash = txHash?.[0]?.h || null;

          // Create the item first
          const item = await itemQueries.create({
            budget_id: budgetDoc.id,
            account_id: data.act || data.accountId || null,
            category_id: data.cat || data.categoryId || null,
            name: data.nm || data.name || 'Unnamed Item',
            description: data.des || data.description || null,
            bank_description: data.bnk || data.bankDescription || null,
            track_actuals: data.trk ?? data.trackActuals ?? false,
            auto_pay: data.auto ?? data.autoPay ?? false,
            sort_order: data.sort ?? data.sortOrder ?? 0,
          });

          // Add transaction hash if present
          if (transactionHash) {
            await transactionHashQueries.create(item.id, transactionHash, 'migration');
          }

          // Create schedules if present
          if (data.sch && Array.isArray(data.sch)) {
            for (const schedule of data.sch) {
              await scheduleQueries.create(item.id, {
                amount: schedule.amt,
                is_repeating: schedule.rep || false,
                is_weekly: schedule.weekly || false,
                interval_every: schedule.evy || null,
                one_time_date: schedule.on || null,
                start_date: schedule.beg || null,
                has_end: schedule.hasEnd || false,
                end_date: schedule.end || null,
                monthly_dates: schedule.dts || [],
                week_days: schedule.dys || [],
              });
            }
          }
          totalMigrated.items++;
        } catch (error) {
          console.error(`Failed to migrate item ${itemDoc.id}:`, error);
        }
      }
    }

    // Also migrate standalone items
    const standaloneItemsSnapshot = await firestore
      .collection('users')
      .doc(userDoc.id)
      .collection('items')
      .get();

    for (const itemDoc of standaloneItemsSnapshot.docs) {
      const data = itemDoc.data();

      try {
        let txHash = null;
        if (data.txHsh && Array.isArray(data.txHsh)) {
          txHash = data.txHsh.map((hash: { h: string; t?: { toDate: () => Date } }) => ({
            h: hash.h,
            t: hash.t?.toDate() || new Date(),
          }));
        }

        // Extract transaction hash for duplicate detection
        const transactionHash = txHash?.[0]?.h || null;

        // Create the item first
        const item = await itemQueries.create({
          budget_id: data.bgt || data.budgetId || null,
          account_id: data.act || data.accountId || null,
          category_id: data.cat || data.categoryId || null,
          name: data.nm || data.name || 'Unnamed Item',
          description: data.des || data.description || null,
          bank_description: data.bnk || data.bankDescription || null,
          track_actuals: data.trk ?? data.trackActuals ?? false,
          auto_pay: data.auto ?? data.autoPay ?? false,
          sort_order: data.sort ?? data.sortOrder ?? 0,
        });

        // Add transaction hash if present
        if (transactionHash) {
          await transactionHashQueries.create(item.id, transactionHash, 'migration');
        }

        // Create schedules if present
        if (data.sch && Array.isArray(data.sch)) {
          for (const schedule of data.sch) {
            await scheduleQueries.create(item.id, {
              amount: schedule.amt,
              is_repeating: schedule.rep || false,
              is_weekly: schedule.weekly || false,
              interval_every: schedule.evy || null,
              one_time_date: schedule.on || null,
              start_date: schedule.beg || null,
              has_end: schedule.hasEnd || false,
              end_date: schedule.end || null,
              monthly_dates: schedule.dts || [],
              week_days: schedule.dys || [],
            });
          }
        }
        totalMigrated.items++;
      } catch (error) {
        console.error(`Failed to migrate item ${itemDoc.id}:`, error);
      }
    }
  }

  console.log(`✅ Migrated ${totalMigrated.items} items`);
}

// Verification functions
async function verifyMigration() {
  console.log('\n📊 Verifying migration...');

  // Count Firestore records
  const firestoreUsers = await firestore.collection('users').get();
  console.log(`Firestore users: ${firestoreUsers.size}`);

  // Count PostgreSQL records
  const pgUsersCount = await sql`SELECT COUNT(*) as count FROM users`;
  const pgBudgetsCount = await sql`SELECT COUNT(*) as count FROM budgets`;
  const pgItemsCount = await sql`SELECT COUNT(*) as count FROM items`;

  console.log(`PostgreSQL users: ${pgUsersCount[0].count}`);
  console.log(`PostgreSQL budgets: ${pgBudgetsCount[0].count}`);
  console.log(`PostgreSQL items: ${pgItemsCount[0].count}`);

  console.log('\n✨ Migration Summary:');
  console.log(`Users migrated: ${totalMigrated.users}`);
  console.log(`Subscriptions migrated: ${totalMigrated.subscriptions}`);
  console.log(`Budgets migrated: ${totalMigrated.budgets}`);
  console.log(`Accounts migrated: ${totalMigrated.accounts}`);
  console.log(`Categories migrated: ${totalMigrated.categories}`);
  console.log(`Items migrated: ${totalMigrated.items}`);
}

// Main migration function
export async function migrateAllData() {
  console.log('🚀 Starting Firestore to PostgreSQL migration...\n');

  try {
    // Run migrations in sequence to maintain relationships
    await migrateUsers();
    await migrateSubscriptions(); // Migrate subscriptions after users
    await migrateBudgets();
    await migrateAccounts();
    await migrateCategories();
    await migrateItems();

    // Verify the migration
    await verifyMigration();

    console.log('\n✅ Migration completed successfully!');
  } catch (error) {
    console.error('\n❌ Migration failed:', error);
    throw error;
  } finally {
    await sql.end();
  }
}

// Run if called directly
if (import.meta.main) {
  migrateAllData().catch(error => {
    console.error('Fatal error:', error);
    process.exit(1);
  });
}