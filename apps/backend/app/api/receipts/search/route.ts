import { NextRequest, NextResponse } from 'next/server';
import { withPremiumAuth } from '@/lib/auth/route-protection';
import { dataConnectService, type SearchResult } from '@/lib/services/dataconnect.service';
import { rateLimiter } from '@/lib/security/rate-limiter';

/**
 * @swagger
 * /api/receipts/search:
 *   get:
 *     summary: Search receipts
 *     description: Full-text search on receipt content using PostgreSQL. **Requires premium subscription.**
 *     tags: [Receipts]
 *     security:
 *       - firebaseAuth: []
 *     parameters:
 *       - in: query
 *         name: q
 *         required: true
 *         schema:
 *           type: string
 *         description: Search query
 *       - in: query
 *         name: startDate
 *         schema:
 *           type: string
 *           format: date
 *         description: Filter by start date
 *       - in: query
 *         name: endDate
 *         schema:
 *           type: string
 *           format: date
 *         description: Filter by end date
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *           default: 20
 *         description: Number of results to return
 *     responses:
 *       200:
 *         description: Search results with relevance ranking
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 results:
 *                   type: array
 *                   items:
 *                     type: object
 *                 searchMetadata:
 *                   type: object
 *                   properties:
 *                     query:
 *                       type: string
 *                     totalResults:
 *                       type: integer
 *                     searchTime:
 *                       type: string
 *                 vsFirestoreComparison:
 *                   type: object
 *       400:
 *         description: Search query is required
 *       401:
 *         description: Authentication required
 *       403:
 *         description: Premium subscription required
 */
export async function GET(request: NextRequest) {
  const startTime = Date.now();
  
  return withPremiumAuth(request, async (user) => {
    const userId = user.uid;

    // Check rate limit (100 searches per day - reasonable for finding receipts)
    const isAllowed = await rateLimiter.checkLimit(
      userId,
      'receipts-search',
      { maxRequests: 100, windowMs: 24 * 60 * 60 * 1000 } // 24 hours
    );

    if (!isAllowed) {
      return NextResponse.json(
        { error: 'Rate limit exceeded. Maximum 100 receipt searches per day.' },
        { status: 429 }
      );
    }

    try {

    // Get search parameters
    const searchParams = request.nextUrl.searchParams;
    const query = searchParams.get('q');
    
    if (!query) {
      return NextResponse.json(
        { error: 'Search query is required' },
        { status: 400 }
      );
    }

    const startDate = searchParams.get('startDate');
    const endDate = searchParams.get('endDate');
    const limit = parseInt(searchParams.get('limit') || '20');

    // Perform full-text search on PostgreSQL
    const searchResults = await dataConnectService.searchReceipts(
      userId,
      query,
      {
        startDate: startDate ? new Date(startDate) : undefined,
        endDate: endDate ? new Date(endDate) : undefined,
        limit
      }
    );

    // Format results with search metadata
    const formattedResults = searchResults.map((result: SearchResult) => ({
      receipt: {
        id: result.receipt.id,
        merchant: result.receipt.merchant,
        transactionDate: result.receipt.transactionDate,
        total: result.receipt.total,
        imageUrl: result.receipt.imageUrl,
        city: result.receipt.city,
        state: result.receipt.state
      },
      searchRelevance: {
        rank: result.rank,
        headline: result.headline, // Snippet with highlighted search terms
        matchedIn: result.rank > 0.5 ? 'merchant' : 'content'
      }
    }));

    return NextResponse.json({
      query,
      results: formattedResults,
      count: formattedResults.length,
      searchMetadata: {
        startDate,
        endDate,
        executionTime: `${Date.now() - startTime}ms`
      }
      });
    } catch (error) {
      console.error('Error searching receipts:', error);
      return NextResponse.json(
        { error: 'Failed to search receipts' },
        { status: 500 }
      );
    }
  });
}