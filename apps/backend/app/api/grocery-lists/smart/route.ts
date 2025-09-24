import { NextRequest, NextResponse } from 'next/server';
import { withPremiumAuth } from '@/lib/auth/route-protection';
import { dataConnectService, type GroceryItem } from '@/lib/services/dataconnect.service';
import { rateLimiter } from '@/lib/security/rate-limiter';

/**
 * @swagger
 * /api/grocery-lists/smart:
 *   post:
 *     summary: Generate smart grocery list
 *     description: AI-powered grocery list generation based on purchase patterns. **Requires premium subscription.**
 *     tags: [Grocery Lists]
 *     security:
 *       - firebaseAuth: []
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               name:
 *                 type: string
 *                 description: Optional list name
 *               confidenceThreshold:
 *                 type: number
 *                 minimum: 0
 *                 maximum: 1
 *                 default: 0.7
 *                 description: Minimum confidence for auto-adding items
 *               scheduledFor:
 *                 type: string
 *                 format: date
 *                 description: Optional date for the shopping trip
 *     responses:
 *       201:
 *         description: Smart list generated successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 list:
 *                   type: object
 *                 autoAddedItems:
 *                   type: array
 *                 suggestedItems:
 *                   type: array
 *                 patterns:
 *                   type: array
 *                 performance:
 *                   type: object
 *                 estimatedSavings:
 *                   type: number
 *       401:
 *         description: Authentication required
 *       403:
 *         description: Premium subscription required
 */
export async function POST(request: NextRequest) {
  return withPremiumAuth(request, async (user) => {
    const startTime = Date.now();
    const userId = user.uid;

    // Check rate limit (100 per day - AI-powered but should be accessible)
    const isAllowed = await rateLimiter.checkLimit(
      userId,
      'grocery-lists-smart',
      { maxRequests: 100, windowMs: 24 * 60 * 60 * 1000 } // 24 hours
    );

    if (!isAllowed) {
      return NextResponse.json(
        { error: 'Rate limit exceeded. Maximum 100 smart grocery lists per day.' },
        { status: 429 }
      );
    }

    try {

    // Parse request body
    const body = await request.json();
    const confidenceThreshold = body.confidenceThreshold || 0.7;
    const listName = body.name || `Smart List - ${new Date().toLocaleDateString()}`;

    // Generate smart list using purchase patterns
    const smartListData = await dataConnectService.generateSmartList(
      userId,
      confidenceThreshold
    );

    // Calculate time saved
    const generationTime = (Date.now() - startTime) / 1000;
    const estimatedManualTime = 15 * 60; // 15 minutes in seconds
    const timeSaved = estimatedManualTime - generationTime;

    // Create the actual list in the database
    const groceryList = await dataConnectService.createGroceryList(userId, {
      name: listName,
      items: smartListData.suggestions
        .filter((s: GroceryItem) => (s.confidenceScore ?? 0) >= confidenceThreshold)
        .map((s: GroceryItem) => ({
          productName: s.productName,
          productNormalized: s.productNormalized,
          quantity: s.quantity || 1,
          unit: s.unit,
          estimatedPrice: s.estimatedPrice,
          checked: false,
          category: s.category,
          aiSuggested: true,
          confidenceScore: s.confidenceScore
        }))
    });

    // Format response
    const response = {
      list: groceryList,
      autoAddedItems: smartListData.suggestions.filter(
        (s: GroceryItem) => (s.confidenceScore || 0) >= confidenceThreshold
      ),
      suggestedItems: smartListData.suggestions.filter(
        (s: GroceryItem) => (s.confidenceScore || 0) >= 0.5 && (s.confidenceScore || 0) < confidenceThreshold
      ),
      patterns: smartListData.patterns,
      performance: {
        generationTime: `${generationTime.toFixed(1)}s`,
        timeSaved: `${Math.round(timeSaved / 60)} minutes`,
        itemsAnalyzed: smartListData.patterns.length,
        confidenceThreshold
      },
      estimatedSavings: await calculateEstimatedSavings(
        smartListData.suggestions
      )
    };

      return NextResponse.json(response, { status: 201 });
    } catch (error) {
      console.error('Error generating smart list:', error);
      return NextResponse.json(
        { error: 'Failed to generate smart grocery list' },
        { status: 500 }
      );
    }
  });
}

/**
 * Calculate estimated savings for the generated list
 */
async function calculateEstimatedSavings(items: GroceryItem[]): Promise<number> {
  // This would calculate potential savings based on:
  // 1. Historical prices vs current best prices
  // 2. Multi-store optimization potential
  // 3. Alternative product suggestions
  
  // Placeholder calculation
  const avgItemPrice = 5.00;
  const savingsPercent = 0.08; // 8% average savings
  const estimatedTotal = items.length * avgItemPrice;
  
  return estimatedTotal * savingsPercent;
}