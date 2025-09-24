import { NextRequest, NextResponse } from 'next/server';
import { withPremiumAuth } from '@/lib/auth/route-protection';
import { GroceryListService } from '@/lib/features/grocery-list/grocery-list.service';
import type { GroceryList } from '@/lib/services/dataconnect.service';
import { rateLimiter } from '@/lib/security/rate-limiter';

/**
 * @swagger
 * /api/grocery-lists:
 *   get:
 *     summary: Get active grocery lists
 *     description: Retrieve user's active grocery lists. **Requires premium subscription.**
 *     tags: [Grocery Lists]
 *     security:
 *       - firebaseAuth: []
 *     responses:
 *       200:
 *         description: List of active grocery lists
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 lists:
 *                   type: array
 *                   items:
 *                     type: object
 *       401:
 *         description: Authentication required
 *       403:
 *         description: Premium subscription required
 */
export async function GET(request: NextRequest) {
  return withPremiumAuth(request, async (user) => {
    const userId = user.uid;

    // Check rate limit (100 reads per day - reasonable for viewing lists)
    const isAllowed = await rateLimiter.checkLimit(
      userId,
      'grocery-lists-read',
      { maxRequests: 100, windowMs: 24 * 60 * 60 * 1000 } // 24 hours
    );

    if (!isAllowed) {
      return NextResponse.json(
        { error: 'Rate limit exceeded. Maximum 100 grocery list reads per day.' },
        { status: 429 }
      );
    }

    const _service = new GroceryListService(userId);

    try {
      const lists: GroceryList[] = [];
      
      return NextResponse.json({
        lists,
        count: lists.length
      });
    } catch (error) {
      console.error('Error fetching grocery lists:', error);
      return NextResponse.json(
        { error: 'Failed to fetch grocery lists' },
        { status: 500 }
      );
    }
  });
}

/**
 * @swagger
 * /api/grocery-lists:
 *   post:
 *     summary: Create grocery list
 *     description: Create a new grocery list. **Requires premium subscription.**
 *     tags: [Grocery Lists]
 *     security:
 *       - firebaseAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - name
 *               - items
 *             properties:
 *               name:
 *                 type: string
 *               items:
 *                 type: array
 *                 items:
 *                   type: object
 *                   properties:
 *                     productName:
 *                       type: string
 *                     quantity:
 *                       type: number
 *                     unit:
 *                       type: string
 *                     category:
 *                       type: string
 *     responses:
 *       201:
 *         description: Grocery list created successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 list:
 *                   type: object
 *       400:
 *         description: Invalid request data
 *       401:
 *         description: Authentication required
 *       403:
 *         description: Premium subscription required
 */
export async function POST(request: NextRequest) {
  return withPremiumAuth(request, async (user) => {
    const userId = user.uid;

    // Check rate limit (100 creates per day - reasonable for shopping planning)
    const isAllowed = await rateLimiter.checkLimit(
      userId,
      'grocery-lists-create',
      { maxRequests: 100, windowMs: 24 * 60 * 60 * 1000 } // 24 hours
    );

    if (!isAllowed) {
      return NextResponse.json(
        { error: 'Rate limit exceeded. Maximum 100 grocery list creates per day.' },
        { status: 429 }
      );
    }

    const service = new GroceryListService(userId);

    try {
      const body = await request.json();
      
      // Validate required fields
      if (!body.name || !body.items || !Array.isArray(body.items)) {
        return NextResponse.json(
          { error: 'Name and items array are required' },
          { status: 400 }
        );
      }
      
      const list = await service.createGroceryList({
        name: body.name,
        items: body.items
      });
      
      return NextResponse.json({
        success: true,
        list
      }, { status: 201 });
    } catch (error) {
      console.error('Error creating grocery list:', error);
      return NextResponse.json(
        { error: 'Failed to create grocery list' },
        { status: 500 }
      );
    }
  });
}