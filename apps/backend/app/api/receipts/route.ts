import { NextRequest, NextResponse } from 'next/server';
import { withPremiumAuth } from '@/lib/auth/route-protection';
import { dataConnectService } from '@/lib/services/dataconnect.service';
import { rateLimiter } from '@/lib/security/rate-limiter';

/**
 * @swagger
 * /api/receipts:
 *   get:
 *     summary: Get user receipts
 *     description: Retrieve user receipts with pagination. **Requires premium subscription.**
 *     tags: [Receipts]
 *     security:
 *       - firebaseAuth: []
 *     parameters:
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *           default: 20
 *         description: Number of receipts to return
 *       - in: query
 *         name: offset
 *         schema:
 *           type: integer
 *           default: 0
 *         description: Number of receipts to skip
 *     responses:
 *       200:
 *         description: List of receipts
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 receipts:
 *                   type: array
 *                   items:
 *                     type: object
 *                 pagination:
 *                   type: object
 *                   properties:
 *                     limit:
 *                       type: integer
 *                     offset:
 *                       type: integer
 *                     total:
 *                       type: integer
 *       401:
 *         description: Authentication required
 *       403:
 *         description: Premium subscription required
 */
export async function GET(request: NextRequest) {
  return withPremiumAuth(request, async (user) => {
    const userId = user.uid;

    // Check rate limit (200 reads per day - reasonable for viewing receipts)
    const isAllowed = await rateLimiter.checkLimit(
      userId,
      'receipts-read',
      { maxRequests: 200, windowMs: 24 * 60 * 60 * 1000 } // 24 hours
    );

    if (!isAllowed) {
      return NextResponse.json(
        { error: 'Rate limit exceeded. Maximum 200 receipt reads per day.' },
        { status: 429 }
      );
    }

    try {

    // Get query parameters
    const searchParams = request.nextUrl.searchParams;
    const limit = parseInt(searchParams.get('limit') || '20');
    const offset = parseInt(searchParams.get('offset') || '0');

    // Get receipts from PostgreSQL
    const receipts = await dataConnectService.getUserReceipts(userId, limit, offset);

    return NextResponse.json({
      receipts,
      pagination: {
        limit,
        offset,
        hasMore: receipts.length === limit
      }
      });
    } catch (error) {
      console.error('Error fetching receipts:', error);
      return NextResponse.json(
        { error: 'Failed to fetch receipts' },
        { status: 500 }
      );
    }
  });
}

/**
 * @swagger
 * /api/receipts:
 *   post:
 *     summary: Create receipt
 *     description: Create a new receipt from OCR data. **Requires premium subscription.**
 *     tags: [Receipts]
 *     security:
 *       - firebaseAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - merchant
 *               - transactionDate
 *               - total
 *               - imageUrl
 *             properties:
 *               merchant:
 *                 type: string
 *               transactionDate:
 *                 type: string
 *                 format: date-time
 *               total:
 *                 type: number
 *               imageUrl:
 *                 type: string
 *               items:
 *                 type: array
 *                 items:
 *                   type: object
 *               ocrText:
 *                 type: string
 *               ocrConfidence:
 *                 type: number
 *     responses:
 *       201:
 *         description: Receipt created successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 receipt:
 *                   type: object
 *       400:
 *         description: Missing required fields
 *       401:
 *         description: Authentication required
 *       403:
 *         description: Premium subscription required
 */
export async function POST(request: NextRequest) {
  return withPremiumAuth(request, async (user) => {
    const userId = user.uid;

    // Check rate limit (100 creates per day - reasonable for receipt scanning)
    const isAllowed = await rateLimiter.checkLimit(
      userId,
      'receipts-create',
      { maxRequests: 100, windowMs: 24 * 60 * 60 * 1000 } // 24 hours
    );

    if (!isAllowed) {
      return NextResponse.json(
        { error: 'Rate limit exceeded. Maximum 100 receipt creates per day.' },
        { status: 429 }
      );
    }

    try {

    // Parse request body
    const body = await request.json();
    
    // Validate required fields
    if (!body.merchant || !body.transactionDate || !body.total || !body.imageUrl) {
      return NextResponse.json(
        { error: 'Missing required fields' },
        { status: 400 }
      );
    }

    // Create receipt in PostgreSQL
    const receipt = await dataConnectService.createReceipt(userId, {
      merchant: body.merchant,
      transactionDate: body.transactionDate,
      total: body.total,
      imageUrl: body.imageUrl,
      ocrText: body.ocrText,
      latitude: body.latitude,
      longitude: body.longitude,
      city: body.city,
      state: body.state,
      zip: body.zip,
      subtotal: body.subtotal,
      tax: body.tax,
      tip: body.tip,
      paymentMethod: body.paymentMethod,
      ocrConfidence: body.ocrConfidence,
      aiConfidence: body.aiConfidence,
      aiParsedJson: body.aiParsedJson
    });

    // If items are provided, create them
    if (body.items && Array.isArray(body.items)) {
      // Items would be created via Data Connect mutations
      // This would be handled by the Data Connect SDK
    }

    return NextResponse.json({
      success: true,
      receipt
      }, { status: 201 });
    } catch (error) {
      console.error('Error creating receipt:', error);
      return NextResponse.json(
        { error: 'Failed to create receipt' },
        { status: 500 }
      );
    }
  });
}