import { Hono } from 'hono';
import { authMiddleware } from '../middleware/auth';
import { itemRepository, itemEventChangeRepository, userRepository } from '../repositories';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { z } from 'zod';

const transactionsApp = new Hono<{ Variables: { user: DecodedIdToken } }>();

// Apply auth middleware to all routes
transactionsApp.use('*', authMiddleware);

// Schema for AI transaction matching
const AIMatchSchema = z.object({
  budgetId: z.string(),
  transactions: z.array(z.object({
    hash: z.string(),
    date: z.string(),
    description: z.string(),
    amount: z.number(),
    rawLine: z.string(),
  })),
  matches: z.array(z.object({
    transactionHash: z.string(),
    itemId: z.string(),
    itemEventId: z.string(),
    position: z.number(),
    confidence: z.number().min(0).max(1),
    isTracked: z.boolean(),
  })),
});

// POST /api/transactions/ai-match - Apply AI-matched transactions to items
transactionsApp.post('/transactions/ai-match', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  try {
    const body = await c.req.json();
    const validated = AIMatchSchema.parse(body);

    // Get or create PostgreSQL user
    const pgUser = await userRepository.findOrCreate(user.uid, user.email || '');

    const results = [];
    const errors = [];

    // Process each match atomically
    for (const match of validated.matches) {
      try {
        // Find the transaction data
        const transaction = validated.transactions.find(t => t.hash === match.transactionHash);
        if (!transaction) {
          errors.push({
            itemId: match.itemId,
            error: `Transaction with hash ${match.transactionHash} not found`
          });
          continue;
        }

        if (match.isTracked) {
          // For tracked items, create or update an ItemEventChange
          const existingChange = await itemEventChangeRepository.findByPosition(
            match.itemId,
            match.position
          );

          const changeData = {
            budgetId: validated.budgetId,
            itemId: match.itemId,
            pos: match.position,
            actAmt: transaction.amount,
            actDt: transaction.date,
            transactions: [{
              hash: transaction.hash,
              date: transaction.date,
              description: transaction.description,
              amount: transaction.amount,
              rawLine: transaction.rawLine,
            }],
          };

          let change;
          if (existingChange) {
            // Update existing change
            change = await itemEventChangeRepository.upsert(pgUser.id, {
              id: existingChange.id,
              ...changeData,
            } as Parameters<typeof itemEventChangeRepository.upsert>[1]);
          } else {
            // Create new change
            change = await itemEventChangeRepository.upsert(pgUser.id, changeData as Parameters<typeof itemEventChangeRepository.upsert>[1]);
          }

          results.push({
            itemId: match.itemId,
            position: match.position,
            changeId: change.id,
            success: true,
          });
        } else {
          // For non-tracked items, just store the transaction hash
          await itemRepository.addTransactionHash(
            match.itemId,
            transaction.hash,
            new Date(transaction.date)
          );

          results.push({
            itemId: match.itemId,
            transactionHash: transaction.hash,
            success: true,
          });
        }
      } catch (error) {
        console.error(`Error processing match for item ${match.itemId}:`, error);
        errors.push({
          itemId: match.itemId,
          error: error instanceof Error ? error.message : 'Unknown error',
        });
      }
    }

    // Emit event for SSE
    itemEventChangeRepository.emit('transactions:matched', {
      budgetId: validated.budgetId,
      matchCount: results.length,
      errorCount: errors.length,
    });

    return c.json({
      success: true,
      results,
      errors,
      summary: {
        totalMatches: validated.matches.length,
        successful: results.length,
        failed: errors.length,
      }
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return c.json({ error: 'Invalid input', details: error.issues }, 400);
    }
    console.error('Error in AI transaction matching:', error);
    return c.json({ error: 'Failed to process transaction matches' }, 500);
  }
});

export default transactionsApp;