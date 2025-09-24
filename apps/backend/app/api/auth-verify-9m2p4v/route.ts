import { NextRequest, NextResponse } from 'next/server';
import { withPremiumAuth } from '@/lib/auth/route-protection';

/**
 * @swagger
 * /api/auth-verify-9m2p4v:
 *   get:
 *     summary: Authentication verification endpoint
 *     description: Verifies Firebase authentication token and returns user information
 *     tags: [Authentication]
 *     security:
 *       - firebaseAuth: []
 *     responses:
 *       200:
 *         description: Authentication successful
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 authenticated:
 *                   type: boolean
 *                   example: true
 *                 uid:
 *                   type: string
 *                   example: "user123"
 *                 email:
 *                   type: string
 *                   format: email
 *                   example: "user@example.com"
 *       401:
 *         description: Unauthorized - Invalid or missing token
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 error:
 *                   type: string
 *                   example: "No token provided"
 */
export async function GET(request: NextRequest) {
  return withPremiumAuth(request, async (user) => {
    return NextResponse.json({
      authenticated: true,
      uid: user.uid,
      email: user.email,
      isPremium: user.isPremium,
      subscriptionTier: user.subscriptionTier,
    });
  });
}