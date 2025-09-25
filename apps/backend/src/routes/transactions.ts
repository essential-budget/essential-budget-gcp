import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { requireAuth } from '../middleware/auth';
import { rateLimiter } from '../lib/security/rate-limiter';
import { transactionAnalyzer } from '../lib/transaction-analyzer';
import type { Transaction, ItemEvent, AIMatchResponse } from '../lib/transaction-analyzer';
import type { DecodedIdToken } from 'firebase-admin/auth';

// Maximum file size: 5MB
const MAX_FILE_SIZE = 5 * 1024 * 1024;

// Rate limit: 100 analyses per day per user
const DAILY_ANALYSIS_LIMIT = 100;

// Type-safe Hono app
type Variables = {
  user: DecodedIdToken;
};

const app = new Hono<{ Variables: Variables }>();

/**
 * POST /api/transactions/analyze
 * Analyze bank transactions and match them to budget items using AI
 */
app.post('/analyze', requireAuth, async (c) => {
  try {
    const user = c.get('user');
    const userId = user.uid;

    // Check rate limit (100 analyses per day)
    const isAllowed = await rateLimiter.checkLimit(
      userId,
      'transaction-analysis',
      { maxRequests: DAILY_ANALYSIS_LIMIT, windowMs: 24 * 60 * 60 * 1000 }
    );

    if (!isAllowed) {
      throw new HTTPException(429, {
        message: 'Daily analysis limit exceeded (100 per day)'
      });
    }

    // Parse request data
    const contentType = c.req.header('content-type');
    let transactions: Transaction[] = [];
    let itemEvents: ItemEvent[] = [];
    let prompt = '';

    if (contentType?.includes('multipart/form-data')) {
      // Handle file upload
      const formData = await c.req.formData();
      const file = formData.get('file') as File | null;
      const textData = formData.get('text') as string | null;
      const itemEventsData = formData.get('itemEvents') as string;
      const promptData = formData.get('prompt') as string;

      // Validate required data
      if (!itemEventsData || !promptData) {
        throw new HTTPException(400, {
          message: 'Missing required data: itemEvents and prompt'
        });
      }

      prompt = promptData;

      // Parse user data
      try {
        itemEvents = JSON.parse(itemEventsData);
      } catch {
        throw new HTTPException(400, {
          message: 'Invalid JSON in itemEvents'
        });
      }

      if (file) {
        // Check file size
        if (file.size > MAX_FILE_SIZE) {
          throw new HTTPException(400, {
            message: `File too large. Maximum size is ${MAX_FILE_SIZE / (1024 * 1024)}MB`
          });
        }

        // Parse CSV/TSV file
        await file.text();
        // TODO: Implement transaction parser
        transactions = [];
      } else if (textData) {
        // Parse text data as CSV/TSV
        // TODO: Implement transaction parser
        transactions = [];
      } else {
        throw new HTTPException(400, {
          message: 'No transaction data provided'
        });
      }
    } else {
      // Handle JSON request
      const body = await c.req.json();
      if (!body.transactions || !body.itemEvents || !body.prompt) {
        throw new HTTPException(400, {
          message: 'Missing required fields: transactions, itemEvents, prompt'
        });
      }

      transactions = body.transactions;
      itemEvents = body.itemEvents;
      prompt = body.prompt;
    }

    // Validate transactions
    if (!Array.isArray(transactions) || transactions.length === 0) {
      throw new HTTPException(400, {
        message: 'No valid transactions provided'
      });
    }

    if (transactions.length > 500) {
      throw new HTTPException(400, {
        message: 'Too many transactions. Maximum is 500 per request'
      });
    }

    // Validate item events
    if (!Array.isArray(itemEvents) || itemEvents.length === 0) {
      throw new HTTPException(400, {
        message: 'No item events provided'
      });
    }

    // Perform AI analysis using the correct method
    const analysisResult: AIMatchResponse = await transactionAnalyzer.matchTransactionsWithPrompt(
      transactions,
      itemEvents,
      prompt
    );

    return c.json({
      success: true,
      ...analysisResult,
      transactionCount: transactions.length,
      itemEventCount: itemEvents.length
    });

  } catch (error) {
    console.error('Transaction analysis error:', error);

    if (error instanceof HTTPException) {
      throw error;
    }

    return c.json(
      {
        error: 'Failed to analyze transactions',
        details: error instanceof Error ? error.message : 'Unknown error'
      },
      500
    );
  }
});

export { app as transactionRoutes };