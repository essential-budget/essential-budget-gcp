/**
 * Single Receipt API Routes
 * Handles operations on individual receipts
 */

import { NextRequest, NextResponse } from 'next/server';
import { withPremiumAuth } from '@/lib/auth/route-protection';
import { dataConnectService } from '@/lib/services/dataconnect.service';
import { rateLimiter } from '@/lib/security/rate-limiter';

interface RouteParams {
  params: Promise<{
    id: string;
  }>;
}

/**
 * GET /api/receipts/[id]
 * Get a single receipt by ID
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  const { id } = await params;
  
  return withPremiumAuth(request, async (user) => {
    const userId = user.uid;

    // Check rate limit (shares with receipt list reads)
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

    // Get receipt from PostgreSQL
    const receipt = await dataConnectService.getReceipt(id, userId);

    if (!receipt) {
      return NextResponse.json(
        { error: 'Receipt not found' },
        { status: 404 }
      );
    }

      return NextResponse.json(receipt);
    } catch (error) {
      console.error('Error fetching receipt:', error);
      return NextResponse.json(
        { error: 'Failed to fetch receipt' },
        { status: 500 }
      );
    }
  });
}

/**
 * PUT /api/receipts/[id]
 * Update a receipt
 */
export async function PUT(request: NextRequest, { params }: RouteParams) {
  const { id } = await params;
  
  return withPremiumAuth(request, async (user) => {
    const userId = user.uid;

    // Check rate limit (100 updates per day - reasonable for corrections)
    const isAllowed = await rateLimiter.checkLimit(
      userId,
      'receipts-update',
      { maxRequests: 100, windowMs: 24 * 60 * 60 * 1000 } // 24 hours
    );

    if (!isAllowed) {
      return NextResponse.json(
        { error: 'Rate limit exceeded. Maximum 100 receipt updates per day.' },
        { status: 429 }
      );
    }

    try {

      const body = await request.json();

      // Update would be handled via Data Connect mutation
      // For now, return placeholder
      return NextResponse.json({
        success: true,
        message: 'Receipt update will be implemented with Data Connect SDK',
        receiptId: id,
        userId, // Include to show it's being used for auth
        receivedData: body
      });
    } catch (error) {
      console.error('Error updating receipt:', error);
      return NextResponse.json(
        { error: 'Failed to update receipt' },
        { status: 500 }
      );
    }
  });
}

/**
 * DELETE /api/receipts/[id]
 * Delete a receipt
 */
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  const { id } = await params;
  
  return withPremiumAuth(request, async (user) => {
    const userId = user.uid;

    // Check rate limit (100 deletes per day - reasonable for cleanup)
    const isAllowed = await rateLimiter.checkLimit(
      userId,
      'receipts-delete',
      { maxRequests: 100, windowMs: 24 * 60 * 60 * 1000 } // 24 hours
    );

    if (!isAllowed) {
      return NextResponse.json(
        { error: 'Rate limit exceeded. Maximum 100 receipt deletes per day.' },
        { status: 429 }
      );
    }

    try {
      // Delete would be handled via Data Connect mutation
      // For now, return placeholder
      return NextResponse.json({
        success: true,
        message: 'Receipt deletion will be implemented with Data Connect SDK',
        receiptId: id,
        userId // Include to show it's being used for auth
      });
    } catch (error) {
      console.error('Error deleting receipt:', error);
      return NextResponse.json(
        { error: 'Failed to delete receipt' },
        { status: 500 }
      );
    }
  });
}