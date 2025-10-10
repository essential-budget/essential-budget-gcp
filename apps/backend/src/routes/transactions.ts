import { Hono } from 'hono';
import { authMiddleware } from '../middleware/auth';
import { requireBudgetAccess } from '../utils/access-control';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { z } from 'zod';

const transactionsApp = new Hono<{ Variables: { user: DecodedIdToken; pgUserId: string; budgetId: string } }>();

// Apply auth middleware to all routes
transactionsApp.use('*', authMiddleware);

// Schema for AI transaction matching
const AIMatchSchema = z.object({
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

// POST /api/budgets/:budgetId/transactions/ai-match - Apply AI-matched transactions to items
transactionsApp.post('/budgets/:budgetId/transactions/ai-match', requireBudgetAccess('edit'), async (c) => {
  const budgetId = c.get('budgetId');
  const pgUserId = c.get('pgUserId');
  const correlationId = c.req.header('X-Correlation-ID');

  try {
    const body = await c.req.json();
    const validated = AIMatchSchema.parse(body);

    // Use atomic operation service for batch resolution
    const { atomicOperations } = await import('../services/AtomicOperations');

    // Convert matches to resolution format
    const resolutions = validated.matches.map(match => {
      const transaction = validated.transactions.find(t => t.hash === match.transactionHash);
      return {
        itemId: match.itemId,
        position: match.position,
        actualAmount: transaction?.amount,
        actualDate: transaction?.date,
        notes: transaction?.description
      };
    });

    const result = await atomicOperations.batchResolve(
      pgUserId,
      budgetId,
      resolutions,
      correlationId
    );

    if (!result.success && result.resolved === 0) {
      return c.json({
        error: 'Failed to process transaction matches',
        errors: result.errors
      }, 400);
    }

    return c.json({
      success: true,
      resolved: result.resolved,
      failed: result.failed,
      errors: result.errors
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
