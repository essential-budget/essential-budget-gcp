import { sql } from './config';
import { z } from 'zod';
import {
  userSchema,
  subscriptionSchema,
  budgetSchema,
  accountSchema,
  categorySchema,
  itemSchema,
  changeSchema,
  tagSchema,
  attachmentSchema,
  transactionHashSchema,
  type User,
  type Subscription,
  type Budget,
  type Account,
  type Category,
  type Item,
  type Change,
  type Tag,
  type Attachment,
  type TransactionHash,
  type ItemWithRelations,
  type CreateBudgetDto,
  type UpdateBudgetDto,
  type CreateItemDto,
  type UpdateItemDto,
  type CreateItemWithRelationsDto,
} from '@my-eb-app/shared';

// Type-safe query executor that validates results against schemas
export async function query<T>(
  schema: z.ZodSchema<T>,
  queryFn: ReturnType<typeof sql>
): Promise<T[]> {
  const results = await queryFn;
  return results.map(row => schema.parse(row));
}

// Single result query with validation
export async function queryOne<T>(
  schema: z.ZodSchema<T>,
  queryFn: ReturnType<typeof sql>
): Promise<T | null> {
  const results = await queryFn;
  if (results.length === 0) return null;
  return schema.parse(results[0]);
}

// Query with optional validation (for performance-critical paths)
export async function queryRaw<T>(
  queryFn: ReturnType<typeof sql>
): Promise<T[]> {
  return queryFn as unknown as T[];
}

// Example: Type-safe budget queries
export const budgetQueries = {
  // Find budget by ID with validation
  async findById(id: string): Promise<Budget | null> {
    return queryOne(
      budgetSchema,
      sql`SELECT * FROM budgets WHERE id = ${id}`
    );
  },

  // Find all budgets for user
  async findByUserId(userId: string): Promise<Budget[]> {
    return query(
      budgetSchema,
      sql`
        SELECT * FROM budgets
        WHERE user_id = ${userId}
        ORDER BY created_at DESC
      `
    );
  },

  // Create budget with validation
  async create(userId: string, data: CreateBudgetDto): Promise<Budget> {
    const result = await queryOne(
      budgetSchema,
      sql`
        INSERT INTO budgets (
          user_id, name, description, amount, currency, period,
          start_date, end_date, color, icon, is_active, metadata
        ) VALUES (
          ${userId}, ${data.name}, ${data.description ?? null}, ${data.amount},
          ${data.currency ?? 'USD'}, ${data.period}, ${data.start_date},
          ${data.end_date ?? null}, ${data.color ?? null}, ${data.icon ?? null},
          ${data.is_active ?? true}, ${(data.metadata ?? null) as any}
        )
        RETURNING *
      `
    );
    if (!result) throw new Error('Failed to create budget');
    return result;
  },

  // Update budget with partial data
  async update(id: string, userId: string, data: UpdateBudgetDto): Promise<Budget | null> {
    return queryOne(
      budgetSchema,
      sql`
        UPDATE budgets SET
          name = COALESCE(${data.name ?? null}, name),
          description = COALESCE(${data.description ?? null}, description),
          amount = COALESCE(${data.amount ?? null}, amount),
          currency = COALESCE(${data.currency ?? null}, currency),
          period = COALESCE(${data.period ?? null}, period),
          start_date = COALESCE(${data.start_date ?? null}, start_date),
          end_date = COALESCE(${data.end_date ?? null}, end_date),
          color = COALESCE(${data.color ?? null}, color),
          icon = COALESCE(${data.icon ?? null}, icon),
          is_active = COALESCE(${data.is_active ?? null}, is_active),
          metadata = COALESCE(${(data.metadata ?? null) as any}, metadata),
          updated_at = NOW()
        WHERE id = ${id} AND user_id = ${userId}
        RETURNING *
      `
    );
  },

  // Delete budget
  async delete(id: string, userId: string): Promise<boolean> {
    const result = await sql`
      DELETE FROM budgets
      WHERE id = ${id} AND user_id = ${userId}
      RETURNING id
    `;
    return result.length > 0;
  },

  // Get budgets with sharing permissions
  async findSharedBudgets(userId: string): Promise<Budget[]> {
    return query(
      budgetSchema,
      sql`
        SELECT b.* FROM budgets b
        WHERE b.user_id = ${userId}
        OR b.id IN (
          SELECT budget_id FROM budget_shares
          WHERE shared_with_user_id = ${userId}
          AND accepted_at IS NOT NULL
        )
        ORDER BY b.created_at DESC
      `
    );
  },
};

// Item queries
export const itemQueries = {
  async findById(id: string): Promise<Item | null> {
    return queryOne(
      itemSchema,
      sql`SELECT * FROM items WHERE id = ${id}`
    );
  },

  async findByUserId(userId: string, limit = 100): Promise<Item[]> {
    return query(
      itemSchema,
      sql`
        SELECT * FROM items
        WHERE user_id = ${userId}
        ORDER BY date DESC
        LIMIT ${limit}
      `
    );
  },

  async findByBudgetId(budgetId: string, userId: string): Promise<Item[]> {
    return query(
      itemSchema,
      sql`
        SELECT * FROM items
        WHERE budget_id = ${budgetId} AND user_id = ${userId}
        ORDER BY date DESC
      `
    );
  },

  async create(userId: string, data: CreateItemDto): Promise<Item> {
    const result = await queryOne(
      itemSchema,
      sql`
        INSERT INTO items (
          user_id, budget_id, account_id, category_id, name, amount,
          type, date, is_recurring, recurring_schedule, status,
          notes, metadata
        ) VALUES (
          ${userId}, ${data.budget_id ?? null}, ${data.account_id ?? null}, ${data.category_id ?? null},
          ${data.name}, ${data.amount}, ${data.type}, ${data.date},
          ${data.is_recurring ?? false}, ${(data.recurring_schedule ?? null) as any},
          ${data.status ?? 'pending'}, ${data.notes ?? null}, ${(data.metadata ?? null) as any}
        )
        RETURNING *
      `
    );
    if (!result) throw new Error('Failed to create item');
    return result;
  },

  async update(id: string, userId: string, data: UpdateItemDto): Promise<Item | null> {
    return queryOne(
      itemSchema,
      sql`
        UPDATE items SET
          budget_id = COALESCE(${data.budget_id ?? null}, budget_id),
          account_id = COALESCE(${data.account_id ?? null}, account_id),
          category_id = COALESCE(${data.category_id ?? null}, category_id),
          name = COALESCE(${data.name ?? null}, name),
          amount = COALESCE(${data.amount ?? null}, amount),
          type = COALESCE(${data.type ?? null}, type),
          date = COALESCE(${data.date ?? null}, date),
          is_recurring = COALESCE(${data.is_recurring ?? null}, is_recurring),
          recurring_schedule = COALESCE(${(data.recurring_schedule ?? null) as any}, recurring_schedule),
          status = COALESCE(${data.status ?? null}, status),
          notes = COALESCE(${data.notes ?? null}, notes),
          metadata = COALESCE(${(data.metadata ?? null) as any}, metadata),
          updated_at = NOW()
        WHERE id = ${id} AND user_id = ${userId}
        RETURNING *
      `
    );
  },

  // Get item with all relations
  async findByIdWithRelations(id: string, userId: string): Promise<ItemWithRelations | null> {
    const item = await queryOne(
      itemSchema,
      sql`SELECT * FROM items WHERE id = ${id} AND user_id = ${userId}`
    );

    if (!item) return null;

    const [tags, attachments, hashes] = await Promise.all([
      query(
        tagSchema,
        sql`
          SELECT t.* FROM tags t
          JOIN item_tags it ON t.id = it.tag_id
          WHERE it.item_id = ${id}
        `
      ),
      query(
        attachmentSchema,
        sql`SELECT * FROM attachments WHERE item_id = ${id}`
      ),
      query(
        transactionHashSchema,
        sql`SELECT * FROM transaction_hashes WHERE item_id = ${id}`
      ),
    ]);

    return {
      ...item,
      tags,
      attachments,
      transaction_hashes: hashes,
    };
  },
};

// Tag queries
export const tagQueries = {
  async findOrCreate(name: string): Promise<Tag> {
    // Try to find existing tag
    let tag = await queryOne(
      tagSchema,
      sql`SELECT * FROM tags WHERE name = ${name}`
    );

    // If not found, create it
    if (!tag) {
      tag = await queryOne(
        tagSchema,
        sql`
          INSERT INTO tags (name)
          VALUES (${name})
          ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name
          RETURNING *
        `
      );
      if (!tag) throw new Error('Failed to create tag');
    }

    return tag;
  },

  async findByItemId(itemId: string): Promise<Tag[]> {
    return query(
      tagSchema,
      sql`
        SELECT t.* FROM tags t
        JOIN item_tags it ON t.id = it.tag_id
        WHERE it.item_id = ${itemId}
      `
    );
  },

  async attachToItem(itemId: string, tagId: string): Promise<void> {
    await sql`
      INSERT INTO item_tags (item_id, tag_id)
      VALUES (${itemId}, ${tagId})
      ON CONFLICT DO NOTHING
    `;
  },

  async detachFromItem(itemId: string, tagId: string): Promise<void> {
    await sql`
      DELETE FROM item_tags
      WHERE item_id = ${itemId} AND tag_id = ${tagId}
    `;
  },

  async findPopular(userId: string, limit = 10): Promise<Array<{ name: string; count: number }>> {
    const result = await sql`
      SELECT t.name, COUNT(*)::int as count
      FROM tags t
      JOIN item_tags it ON t.id = it.tag_id
      JOIN items i ON it.item_id = i.id
      WHERE i.user_id = ${userId}
      GROUP BY t.name
      ORDER BY count DESC
      LIMIT ${limit}
    `;
    return result as unknown as Array<{ name: string; count: number }>;
  },
};

// Attachment queries
export const attachmentQueries = {
  async create(itemId: string, data: Omit<Attachment, 'id' | 'item_id' | 'created_at' | 'uploaded_at'>): Promise<Attachment> {
    const result = await queryOne(
      attachmentSchema,
      sql`
        INSERT INTO attachments (item_id, url, type, name, size_bytes)
        VALUES (${itemId}, ${data.url}, ${data.type ?? null}, ${data.name ?? null}, ${data.size_bytes ?? null})
        RETURNING *
      `
    );
    if (!result) throw new Error('Failed to create attachment');
    return result;
  },

  async findByItemId(itemId: string): Promise<Attachment[]> {
    return query(
      attachmentSchema,
      sql`SELECT * FROM attachments WHERE item_id = ${itemId}`
    );
  },

  async delete(id: string, itemId: string): Promise<boolean> {
    const result = await sql`
      DELETE FROM attachments
      WHERE id = ${id} AND item_id = ${itemId}
      RETURNING id
    `;
    return result.length > 0;
  },
};

// Transaction hash queries for deduplication
export const transactionHashQueries = {
  async create(itemId: string, hash: string, source?: string): Promise<TransactionHash> {
    const result = await queryOne(
      transactionHashSchema,
      sql`
        INSERT INTO transaction_hashes (item_id, hash, source)
        VALUES (${itemId}, ${hash}, ${source ?? null})
        ON CONFLICT (hash) DO NOTHING
        RETURNING *
      `
    );
    if (!result) {
      // Hash already exists, find the existing item
      const existing = await queryOne(
        transactionHashSchema,
        sql`SELECT * FROM transaction_hashes WHERE hash = ${hash}`
      );
      throw new Error(`Duplicate transaction detected. Existing item_id: ${existing?.item_id}`);
    }
    return result;
  },

  async findByHash(hash: string): Promise<TransactionHash | null> {
    return queryOne(
      transactionHashSchema,
      sql`SELECT * FROM transaction_hashes WHERE hash = ${hash}`
    );
  },

  async findItemByHash(hash: string, userId: string): Promise<Item | null> {
    return queryOne(
      itemSchema,
      sql`
        SELECT i.* FROM items i
        JOIN transaction_hashes th ON i.id = th.item_id
        WHERE th.hash = ${hash} AND i.user_id = ${userId}
      `
    );
  },

  async findByItemId(itemId: string): Promise<TransactionHash[]> {
    return query(
      transactionHashSchema,
      sql`SELECT * FROM transaction_hashes WHERE item_id = ${itemId}`
    );
  },
};

// Account queries
export const accountQueries = {
  async findByUserId(userId: string): Promise<Account[]> {
    return query(
      accountSchema,
      sql`
        SELECT * FROM accounts
        WHERE user_id = ${userId}
        ORDER BY created_at DESC
      `
    );
  },

  async create(userId: string, data: Omit<Account, 'id' | 'user_id' | 'created_at' | 'updated_at'>): Promise<Account> {
    const result = await queryOne(
      accountSchema,
      sql`
        INSERT INTO accounts (
          user_id, name, type, balance, currency,
          institution_name, last_four, color, is_active, metadata
        ) VALUES (
          ${userId}, ${data.name}, ${data.type}, ${data.balance ?? 0},
          ${data.currency ?? 'USD'}, ${data.institution_name ?? null},
          ${data.last_four ?? null}, ${data.color ?? null}, ${data.is_active ?? true},
          ${(data.metadata ?? null) as any}
        )
        RETURNING *
      `
    );
    if (!result) throw new Error('Failed to create account');
    return result;
  },
};

// Category queries
export const categoryQueries = {
  async findByUserId(userId: string): Promise<Category[]> {
    return query(
      categorySchema,
      sql`
        SELECT * FROM categories
        WHERE user_id = ${userId}
        ORDER BY sort_order, name
      `
    );
  },

  async findByBudgetId(budgetId: string, userId: string): Promise<Category[]> {
    return query(
      categorySchema,
      sql`
        SELECT * FROM categories
        WHERE budget_id = ${budgetId} AND user_id = ${userId}
        ORDER BY sort_order, name
      `
    );
  },
};

// Item creation with relations
export const itemWithRelationsQueries = {
  async create(userId: string, data: CreateItemWithRelationsDto): Promise<ItemWithRelations> {
    // Start a transaction
    const tx = await sql.begin(async sql => {
      // 1. Create the base item (without tags, attachments, hash)
      const { tags: tagNames, attachments, transaction_hash, ...itemData } = data;

      const item = await queryOne(
        itemSchema,
        sql`
          INSERT INTO items (
            user_id, budget_id, account_id, category_id, name, amount,
            type, date, is_recurring, recurring_schedule, status,
            notes, metadata
          ) VALUES (
            ${userId}, ${itemData.budget_id ?? null}, ${itemData.account_id ?? null},
            ${itemData.category_id ?? null}, ${itemData.name}, ${itemData.amount},
            ${itemData.type}, ${itemData.date}, ${itemData.is_recurring ?? false},
            ${(itemData.recurring_schedule ?? null) as any}, ${itemData.status ?? 'pending'},
            ${itemData.notes ?? null}, ${(itemData.metadata ?? null) as any}
          )
          RETURNING *
        `
      );

      if (!item) throw new Error('Failed to create item');

      // 2. Handle tags if provided
      const tags: Tag[] = [];
      if (tagNames && tagNames.length > 0) {
        for (const tagName of tagNames) {
          // Find or create the tag
          let tag = await queryOne(
            tagSchema,
            sql`SELECT * FROM tags WHERE name = ${tagName}`
          );

          if (!tag) {
            tag = await queryOne(
              tagSchema,
              sql`
                INSERT INTO tags (name)
                VALUES (${tagName})
                RETURNING *
              `
            );
          }

          if (tag) {
            // Link tag to item
            await sql`
              INSERT INTO item_tags (item_id, tag_id)
              VALUES (${item.id}, ${tag.id})
              ON CONFLICT DO NOTHING
            `;
            tags.push(tag);
          }
        }
      }

      // 3. Handle attachments if provided
      const createdAttachments: Attachment[] = [];
      if (attachments && attachments.length > 0) {
        for (const attachment of attachments) {
          const created = await queryOne(
            attachmentSchema,
            sql`
              INSERT INTO attachments (item_id, url, type, name, size_bytes)
              VALUES (${item.id}, ${attachment.url}, ${attachment.type ?? null},
                      ${attachment.name ?? null}, ${attachment.size_bytes ?? null})
              RETURNING *
            `
          );
          if (created) createdAttachments.push(created);
        }
      }

      // 4. Handle transaction hash if provided
      const hashes: TransactionHash[] = [];
      if (transaction_hash) {
        const hashEntry = await queryOne(
          transactionHashSchema,
          sql`
            INSERT INTO transaction_hashes (item_id, hash, source)
            VALUES (${item.id}, ${transaction_hash}, 'import')
            ON CONFLICT (hash) DO NOTHING
            RETURNING *
          `
        );

        if (!hashEntry) {
          // Hash already exists - this is a duplicate
          throw new Error(`Duplicate transaction: hash ${transaction_hash} already exists`);
        }
        hashes.push(hashEntry);
      }

      return {
        ...item,
        tags,
        attachments: createdAttachments,
        transaction_hashes: hashes,
      };
    });

    return tx;
  },

  async update(id: string, userId: string, data: Partial<CreateItemWithRelationsDto>): Promise<ItemWithRelations | null> {
    // Separate the relational data from the base item data
    const { tags: tagNames, attachments, transaction_hash, ...itemData } = data;

    // Update the base item
    const item = await itemQueries.update(id, userId, itemData as UpdateItemDto);
    if (!item) return null;

    // Handle tag updates if provided
    if (tagNames !== undefined) {
      // Remove all existing tags
      await sql`DELETE FROM item_tags WHERE item_id = ${id}`;

      // Add new tags
      for (const tagName of tagNames) {
        const tag = await tagQueries.findOrCreate(tagName);
        await tagQueries.attachToItem(id, tag.id);
      }
    }

    // Handle attachment updates if provided
    if (attachments !== undefined) {
      // Remove all existing attachments
      await sql`DELETE FROM attachments WHERE item_id = ${id}`;

      // Add new attachments
      for (const attachment of attachments) {
        await attachmentQueries.create(id, attachment);
      }
    }

    // Handle transaction hash update if provided
    if (transaction_hash !== undefined) {
      // Remove existing hashes
      await sql`DELETE FROM transaction_hashes WHERE item_id = ${id}`;

      // Add new hash if provided
      if (transaction_hash) {
        await transactionHashQueries.create(id, transaction_hash);
      }
    }

    // Fetch the updated item with all relations
    return itemQueries.findByIdWithRelations(id, userId);
  },
};

// Complex queries with joins
export const complexQueries = {
  // Get budget with all related data
  async getBudgetWithRelations(budgetId: string, userId: string) {
    const budget = await queryOne(
      budgetSchema,
      sql`SELECT * FROM budgets WHERE id = ${budgetId} AND user_id = ${userId}`
    );

    if (!budget) return null;

    const [categories, items, recentTransactions] = await Promise.all([
      query(
        categorySchema,
        sql`SELECT * FROM categories WHERE budget_id = ${budgetId} ORDER BY sort_order`
      ),
      query(
        itemSchema,
        sql`
          SELECT * FROM items
          WHERE budget_id = ${budgetId}
          AND date >= CURRENT_DATE - INTERVAL '30 days'
          ORDER BY date DESC
          LIMIT 50
        `
      ),
      query(
        itemSchema,
        sql`
          SELECT * FROM items
          WHERE budget_id = ${budgetId}
          AND status = 'completed'
          ORDER BY date DESC
          LIMIT 10
        `
      ),
    ]);

    return { ...budget, categories, items, recentTransactions };
  },

  // Aggregate query with type safety
  async getBudgetSummary(budgetId: string, userId: string) {
    const summarySchema = z.object({
      total_spent: z.number(),
      total_income: z.number(),
      transaction_count: z.number(),
      remaining_budget: z.number(),
    });

    return queryOne(
      summarySchema,
      sql`
        SELECT
          COALESCE(SUM(CASE WHEN type = 'expense' THEN amount ELSE 0 END), 0)::float as total_spent,
          COALESCE(SUM(CASE WHEN type = 'income' THEN amount ELSE 0 END), 0)::float as total_income,
          COUNT(*)::int as transaction_count,
          (
            SELECT amount FROM budgets WHERE id = ${budgetId} AND user_id = ${userId}
          ) - COALESCE(SUM(CASE WHEN type = 'expense' THEN amount ELSE 0 END), 0)::float as remaining_budget
        FROM items
        WHERE budget_id = ${budgetId}
        AND status = 'completed'
      `
    );
  },
};

// User queries
export const userQueries = {
  async findByFirebaseUid(firebaseUid: string): Promise<User | null> {
    return queryOne(
      userSchema,
      sql`SELECT * FROM users WHERE firebase_uid = ${firebaseUid}`
    );
  },

  async create(data: Omit<User, 'id' | 'created_at' | 'updated_at'>): Promise<User> {
    const result = await queryOne(
      userSchema,
      sql`
        INSERT INTO users (
          firebase_uid, email, display_name, photo_url
        ) VALUES (
          ${data.firebase_uid}, ${data.email}, ${data.display_name ?? null},
          ${data.photo_url ?? null}
        )
        ON CONFLICT (firebase_uid) DO UPDATE SET
          email = EXCLUDED.email,
          display_name = EXCLUDED.display_name,
          photo_url = EXCLUDED.photo_url,
          updated_at = NOW()
        RETURNING *
      `
    );
    if (!result) throw new Error('Failed to create user');
    return result;
  },
};

// Subscription queries
export const subscriptionQueries = {
  async findByUserId(userId: string): Promise<Subscription | null> {
    return queryOne(
      subscriptionSchema,
      sql`SELECT * FROM subscriptions WHERE user_id = ${userId}`
    );
  },

  async findByStripeCustomerId(stripeCustomerId: string): Promise<Subscription | null> {
    return queryOne(
      subscriptionSchema,
      sql`SELECT * FROM subscriptions WHERE stripe_customer_id = ${stripeCustomerId}`
    );
  },

  async create(data: Omit<Subscription, 'id' | 'created_at' | 'updated_at'>): Promise<Subscription> {
    const result = await queryOne(
      subscriptionSchema,
      sql`
        INSERT INTO subscriptions (
          user_id, stripe_customer_id, stripe_subscription_id,
          status, tier, source, current_period_start, current_period_end,
          cancel_at, canceled_at, trial_start, trial_end, metadata
        ) VALUES (
          ${data.user_id}, ${data.stripe_customer_id ?? null}, ${data.stripe_subscription_id ?? null},
          ${data.status ?? 'free'}, ${data.tier ?? 'free'}, ${data.source ?? null},
          ${data.current_period_start ?? null}, ${data.current_period_end ?? null},
          ${data.cancel_at ?? null}, ${data.canceled_at ?? null},
          ${data.trial_start ?? null}, ${data.trial_end ?? null},
          ${(data.metadata ?? null) as any}
        )
        ON CONFLICT (user_id) DO UPDATE SET
          stripe_customer_id = EXCLUDED.stripe_customer_id,
          stripe_subscription_id = EXCLUDED.stripe_subscription_id,
          status = EXCLUDED.status,
          tier = EXCLUDED.tier,
          source = EXCLUDED.source,
          current_period_start = EXCLUDED.current_period_start,
          current_period_end = EXCLUDED.current_period_end,
          cancel_at = EXCLUDED.cancel_at,
          canceled_at = EXCLUDED.canceled_at,
          trial_start = EXCLUDED.trial_start,
          trial_end = EXCLUDED.trial_end,
          metadata = EXCLUDED.metadata,
          updated_at = NOW()
        RETURNING *
      `
    );
    if (!result) throw new Error('Failed to create subscription');
    return result;
  },

  async updateByUserId(
    userId: string,
    data: Partial<Omit<Subscription, 'id' | 'user_id' | 'created_at' | 'updated_at'>>
  ): Promise<Subscription | null> {
    const setClauses = [];
    const values = [];
    let paramIndex = 2; // $1 is userId

    if (data.stripe_customer_id !== undefined) {
      setClauses.push(`stripe_customer_id = $${paramIndex++}`);
      values.push(data.stripe_customer_id);
    }
    if (data.stripe_subscription_id !== undefined) {
      setClauses.push(`stripe_subscription_id = $${paramIndex++}`);
      values.push(data.stripe_subscription_id);
    }
    if (data.status !== undefined) {
      setClauses.push(`status = $${paramIndex++}`);
      values.push(data.status);
    }
    if (data.tier !== undefined) {
      setClauses.push(`tier = $${paramIndex++}`);
      values.push(data.tier);
    }
    if (data.source !== undefined) {
      setClauses.push(`source = $${paramIndex++}`);
      values.push(data.source);
    }
    if (data.current_period_end !== undefined) {
      setClauses.push(`current_period_end = $${paramIndex++}`);
      values.push(data.current_period_end);
    }

    if (setClauses.length === 0) return null;

    setClauses.push('updated_at = NOW()');

    const queryText = `
      UPDATE subscriptions
      SET ${setClauses.join(', ')}
      WHERE user_id = $1
      RETURNING *
    `;

    const result = await sql.unsafe(queryText, [userId, ...values]);
    return result.length > 0 ? subscriptionSchema.parse(result[0]) : null;
  },
};

// Change tracking queries (for real-time updates)
export const changeQueries = {
  async getUnprocessedChanges(userId: string): Promise<Change[]> {
    return query(
      changeSchema,
      sql`
        SELECT * FROM changes
        WHERE user_id = ${userId}
        AND processed_at IS NULL
        ORDER BY created_at ASC
        LIMIT 100
      `
    );
  },

  async markChangesProcessed(changeIds: string[]): Promise<void> {
    if (changeIds.length === 0) return;

    await sql`
      UPDATE changes
      SET processed_at = NOW()
      WHERE id = ANY(${changeIds})
    `;
  },
};