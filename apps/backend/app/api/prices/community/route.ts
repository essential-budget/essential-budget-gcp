import { NextRequest, NextResponse } from 'next/server';
import { withPremiumAuth } from '@/lib/auth/route-protection';
import { dataConnectService, type PriceData } from '@/lib/services/dataconnect.service';
import { rateLimiter } from '@/lib/security/rate-limiter';

interface PriceSubmissionItem {
  productName: string;
  price: number;
  unitType?: string;
  store: string;
}

/**
 * @swagger
 * /api/prices/community:
 *   get:
 *     summary: Get community prices
 *     description: Retrieve anonymous community price data for products. **Requires premium subscription.**
 *     tags: [Community Prices]
 *     security:
 *       - firebaseAuth: []
 *     parameters:
 *       - in: query
 *         name: product
 *         required: true
 *         schema:
 *           type: string
 *         description: Product name to search for
 *       - in: query
 *         name: state
 *         required: true
 *         schema:
 *           type: string
 *           pattern: '^[A-Z]{2}$'
 *         description: Two-letter state code
 *       - in: query
 *         name: city
 *         schema:
 *           type: string
 *         description: Optional city filter
 *     responses:
 *       200:
 *         description: Price statistics for the product
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 product:
 *                   type: string
 *                 location:
 *                   type: object
 *                 prices:
 *                   type: array
 *                 statistics:
 *                   type: object
 *                 sampleSize:
 *                   type: integer
 *       400:
 *         description: Product and state are required
 *       401:
 *         description: Authentication required
 *       403:
 *         description: Premium subscription required
 */
export async function GET(request: NextRequest) {
  // Reading community prices is a premium feature
  return withPremiumAuth(request, async (user) => {
    const userId = user.uid;

    // Check rate limit (200 lookups per day - reasonable for price checking)
    const isAllowed = await rateLimiter.checkLimit(
      userId,
      'prices-community-read',
      { maxRequests: 200, windowMs: 24 * 60 * 60 * 1000 } // 24 hours
    );

    if (!isAllowed) {
      return NextResponse.json(
        { error: 'Rate limit exceeded. Maximum 200 price lookups per day.' },
        { status: 429 }
      );
    }

    try {
    const searchParams = request.nextUrl.searchParams;
    const product = searchParams.get('product');
    const state = searchParams.get('state');
    const city = searchParams.get('city');
    
    if (!product || !state) {
      return NextResponse.json(
        { error: 'Product and state are required' },
        { status: 400 }
      );
    }

    // Get community prices from PostgreSQL
    const prices = await dataConnectService.getCommunityPrices(
      product.toLowerCase().replace(/[^a-z0-9 ]/g, ''),
      state.toUpperCase(),
      city || undefined
    );

    // Log usage for analytics (no PII)
    console.log('Community price lookup', {
      userId: userId,
      product: product?.substring(0, 20),
      state
    });

    // Calculate statistics
    const stats = calculatePriceStatistics(prices);

    return NextResponse.json({
      product,
      location: {
        state,
        city: city || 'All cities'
      },
      prices: prices.map((p: PriceData) => ({
        avgPrice: p.avgPrice,
        minPrice: p.minPrice,
        maxPrice: p.maxPrice,
        sampleCount: p.sampleCount,
        lastUpdated: p.lastUpdated
      })),
      statistics: stats,
      sampleSize: prices.length,
      lastUpdated: new Date()
      });
    } catch (error) {
      console.error('Error fetching community prices:', error);
      return NextResponse.json(
        { error: 'Failed to fetch community prices' },
        { status: 500 }
      );
    }
  });
}

/**
 * @swagger
 * /api/prices/community:
 *   post:
 *     summary: Submit community prices
 *     description: Submit anonymous price data to help the community. **Requires premium subscription.**
 *     tags: [Community Prices]
 *     security:
 *       - firebaseAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - items
 *               - location
 *             properties:
 *               items:
 *                 type: array
 *                 items:
 *                   type: object
 *                   properties:
 *                     productName:
 *                       type: string
 *                     price:
 *                       type: number
 *                     unitType:
 *                       type: string
 *                     store:
 *                       type: string
 *               location:
 *                 type: object
 *                 properties:
 *                   state:
 *                     type: string
 *                   city:
 *                     type: string
 *                   zip:
 *                     type: string
 *               privacySettings:
 *                 type: object
 *                 properties:
 *                   shareCity:
 *                     type: boolean
 *                   shareZipPrefix:
 *                     type: boolean
 *     responses:
 *       201:
 *         description: Price data submitted successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 message:
 *                   type: string
 *                 itemsSubmitted:
 *                   type: integer
 *                 privacyNote:
 *                   type: string
 *       400:
 *         description: Invalid request data
 *       401:
 *         description: Authentication required
 *       403:
 *         description: Premium subscription required
 */
export async function POST(request: NextRequest) {
  // Submitting community prices is a premium feature
  return withPremiumAuth(request, async (user) => {
    // Note: userId is used for rate limiting logging but not stored with price data
    const userId = user.uid;

    // Check rate limit (100 submissions per day - encourage community contribution)
    const isAllowed = await rateLimiter.checkLimit(
      userId,
      'prices-community-submit',
      { maxRequests: 100, windowMs: 24 * 60 * 60 * 1000 } // 24 hours
    );

    if (!isAllowed) {
      return NextResponse.json(
        { error: 'Rate limit exceeded. Maximum 100 price submissions per day.' },
        { status: 429 }
      );
    }

    try {

    // Parse request body
    const body = await request.json();
    
    if (!body.items || !Array.isArray(body.items) || body.items.length === 0) {
      return NextResponse.json(
        { error: 'Items array is required' },
        { status: 400 }
      );
    }

    if (!body.location?.state) {
      return NextResponse.json(
        { error: 'State is required for price submission' },
        { status: 400 }
      );
    }

    // Process each item for anonymous submission
    const submissions = await Promise.all(
      body.items.map(async (item: PriceSubmissionItem) => {
        // Prepare anonymous data - NO userId is included
        const anonymousData = {
          productNormalized: item.productName.toLowerCase().replace(/[^a-z0-9 ]/g, ''),
          price: item.price,
          unit: item.unitType,
          merchant: item.store,
          state: body.location.state,
          city: body.privacySettings?.shareCity ? body.location.city : undefined,
          zipPrefix: body.privacySettings?.shareZipPrefix ? 
            body.location.zip?.substring(0, 3) : undefined,
          scannedDate: new Date()
        };
        
        return await dataConnectService.submitCommunityPrice(anonymousData);
      })
    );

    // Log submission for rate limiting and analytics (no PII)
    console.log('Community price submission', {
      userId: userId,
      itemCount: submissions.length,
      timestamp: new Date().toISOString()
    });

    return NextResponse.json({
      success: true,
      message: 'Price data submitted anonymously to help the community',
      itemsSubmitted: submissions.length,
      privacyNote: 'Your identity is not stored with this data'
      }, { status: 201 });
    } catch (error) {
      console.error('Error submitting community prices:', error);
      return NextResponse.json(
        { error: 'Failed to submit price data' },
        { status: 500 }
      );
    }
  });
}

/**
 * Calculate price statistics from community data
 */
function calculatePriceStatistics(prices: PriceData[]) {
  if (prices.length === 0) {
    return null;
  }

  const sortedPrices = prices.map(p => p.avgPrice).sort((a, b) => a - b);
  const sum = sortedPrices.reduce((acc, price) => acc + price, 0);
  
  return {
    average: sum / sortedPrices.length,
    median: sortedPrices[Math.floor(sortedPrices.length / 2)],
    min: sortedPrices[0],
    max: sortedPrices[sortedPrices.length - 1],
    percentile25: sortedPrices[Math.floor(sortedPrices.length * 0.25)],
    percentile75: sortedPrices[Math.floor(sortedPrices.length * 0.75)],
    standardDeviation: calculateStandardDeviation(sortedPrices, sum / sortedPrices.length)
  };
}

function calculateStandardDeviation(values: number[], mean: number): number {
  const squaredDifferences = values.map(value => Math.pow(value - mean, 2));
  const avgSquaredDiff = squaredDifferences.reduce((acc, diff) => acc + diff, 0) / values.length;
  return Math.sqrt(avgSquaredDiff);
}