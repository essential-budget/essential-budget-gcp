import { verifyIdToken } from '@/lib/firebase-admin';
import { NextRequest, NextResponse } from 'next/server';

/**
 * @swagger
 * /api/test-auth:
 *   get:
 *     summary: Test authentication endpoint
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
  const token = request.headers.get('Authorization')?.replace('Bearer ', '');

  if (!token) {
    return NextResponse.json({ error: 'No token provided' }, { status: 401 });
  }

  const decodedToken = await verifyIdToken(token);

  if (!decodedToken) {
    return NextResponse.json({ error: 'Invalid token' }, { status: 401 });
  }

  return NextResponse.json({
    authenticated: true,
    uid: decodedToken.uid,
    email: decodedToken.email,
  });
}