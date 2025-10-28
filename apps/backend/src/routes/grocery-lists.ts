import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { requirePremium } from '../middleware/auth';
import type { AuthenticatedUser } from '../middleware/auth';

// Type-safe Hono app
type Variables = {
  user: AuthenticatedUser;
};

const app = new Hono<{ Variables: Variables }>();

/**
 * GET /api/grocery-lists
 * Retrieve user's active grocery lists
 */
app.get('/', requirePremium, async (c) => {
  try {
    // TODO: Implement actual data fetching when PostgreSQL is ready
    const lists: unknown[] = [];

    return c.json({
      lists,
      count: lists.length
    });
  } catch (error) {
    console.error('Error fetching grocery lists:', error);
    throw new HTTPException(500, {
      message: 'Failed to fetch grocery lists'
    });
  }
});

/**
 * POST /api/grocery-lists
 * Create a new grocery list
 */
app.post('/', requirePremium, async (c) => {
  const user = c.get('user');
  const userId = user.uid;

  try {
    const body = await c.req.json();
    const { name, items } = body;

    if (!name || !items) {
      throw new HTTPException(400, {
        message: 'Name and items are required'
      });
    }

    // TODO: Implement actual list creation when PostgreSQL is ready
    const newList = {
      id: 'temp-' + Date.now(),
      userId,
      name,
      items,
      createdAt: new Date(),
      updatedAt: new Date(),
      isActive: true
    };

    return c.json({
      success: true,
      list: newList
    }, 201);
  } catch (error) {
    console.error('Error creating grocery list:', error);

    if (error instanceof HTTPException) {
      throw error;
    }

    throw new HTTPException(500, {
      message: 'Failed to create grocery list'
    });
  }
});

/**
 * POST /api/grocery-lists/smart
 * AI-powered grocery list generation based on purchase patterns
 */
app.post('/smart', requirePremium, async (c) => {
  const user = c.get('user');
  const userId = user.uid;

  try {
    const body = await c.req.json();
    const {
      name = 'Smart Shopping List',
      scheduledFor
    } = body;

    // TODO: Implement actual smart list generation when ML service is ready
    // For now, return a mock response
    const mockList = {
      id: 'smart-' + Date.now(),
      userId,
      name,
      items: [],
      createdAt: new Date(),
      updatedAt: new Date(),
      isActive: true,
      scheduledFor: scheduledFor ? new Date(scheduledFor) : undefined
    };

    return c.json({
      list: mockList,
      autoAddedItems: [],
      suggestedItems: [],
      patterns: [],
      performance: {
        analysisTimeMs: 100,
        itemsAnalyzed: 0,
        patternsFound: 0
      }
    }, 201);
  } catch (error) {
    console.error('Error generating smart grocery list:', error);

    if (error instanceof HTTPException) {
      throw error;
    }

    throw new HTTPException(500, {
      message: 'Failed to generate smart grocery list'
    });
  }
});

export { app as groceryListRoutes };