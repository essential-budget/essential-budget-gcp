/**
 * OCR Text Extraction API Endpoint
 * 
 * POST /api/ocr/extract
 * Extracts text from images using Google Cloud Vision
 */

import { NextRequest, NextResponse } from 'next/server';
import { visionService } from '@/lib/ocr/vision-service';
import { verifyAuthToken } from '@/lib/auth/verify-token';
import { rateLimiter } from '@/lib/security/rate-limiter';

export async function POST(request: NextRequest) {
  try {
    // Verify authentication
    const userId = await verifyAuthToken(request);
    if (!userId) {
      return NextResponse.json(
        { error: 'Unauthorized' },
        { status: 401 }
      );
    }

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
}

// OPTIONS request for CORS
export async function OPTIONS(request: NextRequest) {
  return new NextResponse(null, {
    status: 200,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    },
  });
}