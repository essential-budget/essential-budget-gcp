import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { requirePremium } from '../middleware/auth';
import { ReceiptPostgresService } from '../lib/features/receipt-scanner/receipt-postgres.service';
import { rateLimiter } from '../lib/security/rate-limiter';
import type { AuthenticatedUser } from '../middleware/auth';

// Type-safe Hono app
type Variables = {
  user: AuthenticatedUser;
};

const app = new Hono<{ Variables: Variables }>();

/**
 * GET /api/receipts
 * Get user's receipts with optional filtering
 */
app.get('/', requirePremium, async (c) => {
  const user = c.get('user');
  const userId = user.uid;

  // Check rate limit
  const isAllowed = await rateLimiter.checkLimit(
    userId,
    'receipts-read',
    { maxRequests: 100, windowMs: 24 * 60 * 60 * 1000 }
  );

  if (!isAllowed) {
    throw new HTTPException(429, {
      message: 'Rate limit exceeded. Maximum 100 receipt reads per day.'
    });
  }

  try {
    // Parse query parameters
    const { limit = '50', offset = '0' } = c.req.query();

    const service = new ReceiptPostgresService(userId);
    const receipts = await service.getUserReceipts(
      parseInt(limit),
      parseInt(offset)
    );

    return c.json({
      receipts,
      count: receipts.length,
      limit: parseInt(limit),
      offset: parseInt(offset)
    });
  } catch (error) {
    console.error('Error fetching receipts:', error);
    throw new HTTPException(500, {
      message: 'Failed to fetch receipts'
    });
  }
});

/**
 * POST /api/receipts
 * Create a new receipt from scanned data
 */
app.post('/', requirePremium, async (c) => {
  const user = c.get('user');
  const userId = user.uid;

  // Check rate limit
  const isAllowed = await rateLimiter.checkLimit(
    userId,
    'receipts-create',
    { maxRequests: 50, windowMs: 24 * 60 * 60 * 1000 }
  );

  if (!isAllowed) {
    throw new HTTPException(429, {
      message: 'Rate limit exceeded. Maximum 50 receipt creations per day.'
    });
  }

  try {
    const body = await c.req.json();
    const { merchant, transactionDate, items, total, imageUrl } = body;

    if (!merchant || !transactionDate || !total || !imageUrl) {
      throw new HTTPException(400, {
        message: 'Missing required fields: merchant, transactionDate, total, imageUrl'
      });
    }

    const service = new ReceiptPostgresService(userId);
    const receipt = await service.createReceipt({
      merchant,
      transactionDate: new Date(transactionDate),
      total,
      imageUrl,
      ocrText: items ? JSON.stringify(items) : undefined
    });

    return c.json({
      success: true,
      receiptId: receipt.id,
      message: 'Receipt created successfully'
    }, 201);
  } catch (error) {
    console.error('Error creating receipt:', error);

    if (error instanceof HTTPException) {
      throw error;
    }

    throw new HTTPException(500, {
      message: 'Failed to create receipt'
    });
  }
});

/**
 * GET /api/receipts/:id
 * Get a specific receipt by ID
 */
app.get('/:id', requirePremium, async (c) => {
  const user = c.get('user');
  const userId = user.uid;
  const receiptId = c.req.param('id');

  try {
    const service = new ReceiptPostgresService(userId);
    const receipt = await service.getReceipt(receiptId);

    if (!receipt) {
      throw new HTTPException(404, {
        message: 'Receipt not found'
      });
    }

    return c.json({
      receipt
    });
  } catch (error) {
    console.error('Error fetching receipt:', error);

    if (error instanceof HTTPException) {
      throw error;
    }

    throw new HTTPException(500, {
      message: 'Failed to fetch receipt'
    });
  }
});

/**
 * DELETE /api/receipts/:id
 * Delete a receipt
 */
app.delete('/:id', requirePremium, async (c) => {
  const user = c.get('user');
  const userId = user.uid;
  const receiptId = c.req.param('id');

  try {
    const service = new ReceiptPostgresService(userId);
    await service.deleteReceipt(receiptId);

    return c.json({
      success: true,
      message: 'Receipt deleted successfully'
    });
  } catch (error) {
    console.error('Error deleting receipt:', error);

    if (error instanceof HTTPException) {
      throw error;
    }

    throw new HTTPException(500, {
      message: 'Failed to delete receipt'
    });
  }
});

/**
 * POST /api/receipts/search
 * Search receipts with advanced filters
 */
app.post('/search', requirePremium, async (c) => {
  const user = c.get('user');
  const userId = user.uid;

  // Check rate limit
  const isAllowed = await rateLimiter.checkLimit(
    userId,
    'receipts-search',
    { maxRequests: 50, windowMs: 24 * 60 * 60 * 1000 }
  );

  if (!isAllowed) {
    throw new HTTPException(429, {
      message: 'Rate limit exceeded. Maximum 50 searches per day.'
    });
  }

  try {
    const body = await c.req.json();
    const { query, filters = {} } = body;

    const service = new ReceiptPostgresService(userId);
    // TODO: Implement search functionality
    const results = await service.searchReceipts(query || '');

    return c.json({
      results,
      count: results.length,
      query,
      filters
    });
  } catch (error) {
    console.error('Error searching receipts:', error);

    if (error instanceof HTTPException) {
      throw error;
    }

    throw new HTTPException(500, {
      message: 'Failed to search receipts'
    });
  }
});

export { app as receiptsRoutes };