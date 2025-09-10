import { NextRequest, NextResponse } from 'next/server';
import { withPremiumAuth } from '@/lib/auth/route-protection';
import { visionService } from '@/lib/ocr/vision-service';
import { rateLimiter } from '@/lib/security/rate-limiter';

/**
 * @swagger
 * /api/ocr/extract:
 *   post:
 *     summary: Extract text from image
 *     description: Extract text from receipt images using OCR. **Requires premium subscription.**
 *     tags: [OCR]
 *     security:
 *       - firebaseAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - image
 *             properties:
 *               image:
 *                 type: string
 *                 description: Base64 encoded image data
 *                 maxLength: 13981014
 *               options:
 *                 type: object
 *                 properties:
 *                   language:
 *                     type: string
 *                     default: en
 *                     description: Language hint for OCR
 *                   detectHandwriting:
 *                     type: boolean
 *                     default: false
 *                   detectDocumentText:
 *                     type: boolean
 *                     default: true
 *                   enhanceImage:
 *                     type: boolean
 *                     default: false
 *     responses:
 *       200:
 *         description: Successfully extracted text
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 text:
 *                   type: string
 *                 confidence:
 *                   type: number
 *                 language:
 *                   type: string
 *                 blocks:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       text:
 *                         type: string
 *                       confidence:
 *                         type: number
 *                       blockType:
 *                         type: string
 *       400:
 *         description: Invalid request - image too large or missing
 *       401:
 *         description: Authentication required
 *       403:
 *         description: Premium subscription required
 *       429:
 *         description: Rate limit exceeded
 */
export async function POST(request: NextRequest) {
  return withPremiumAuth(request, async (user) => {
    const userId = user.uid;
    
    try {

    // Check rate limits
    const allowed = await rateLimiter.checkLimit(userId, 'ocr', {
      maxRequests: 100,
      windowMs: 60 * 60 * 1000 // 100 requests per hour
    });

    if (!allowed) {
      return NextResponse.json(
        { error: 'Rate limit exceeded. Please try again later.' },
        { status: 429 }
      );
    }

    // Parse request body
    const body = await request.json();
    const { image, options } = body;

    if (!image) {
      return NextResponse.json(
        { error: 'Image data is required' },
        { status: 400 }
      );
    }

    // Validate image size (max 10MB base64)
    if (image.length > 10 * 1024 * 1024 * 1.37) { // Base64 is ~37% larger
      return NextResponse.json(
        { error: 'Image too large. Maximum size is 10MB.' },
        { status: 400 }
      );
    }

    // Extract text using Vision service
    const result = await visionService.extractText(image, options || {});

    // Log usage for analytics (no sensitive data)
    console.log('OCR extraction completed', {
      userId,
      textLength: result.text.length,
      confidence: result.confidence,
      language: result.language
    });

      return NextResponse.json(result);
    } catch (error) {
      console.error('OCR extraction error:', error);
      
      return NextResponse.json(
        { 
          error: 'Failed to extract text from image',
          message: error instanceof Error ? error.message : 'Unknown error'
        },
        { status: 500 }
      );
    }
  });
}

// OPTIONS request for CORS
export async function OPTIONS() {
  return new NextResponse(null, {
    status: 200,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    },
  });
}