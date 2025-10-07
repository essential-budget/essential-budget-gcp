import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { requirePremium } from '../middleware/auth';
import { visionService } from '../lib/ocr/vision-service';
import { rateLimiter } from '../lib/security/rate-limiter';
import type { AuthenticatedUser } from '../middleware/auth';

// Type-safe Hono app
type Variables = {
  user: AuthenticatedUser;
};

const app = new Hono<{ Variables: Variables }>();

/**
 * POST /api/ocr/extract
 * Extract text from images using Google Cloud Vision API
 */
app.post('/extract', requirePremium, async (c) => {
  try {
    const user = c.get('user');
    const userId = user.uid;

    // Check rate limit (100 OCR requests per day - matches receipt creation limit)
    const isAllowed = await rateLimiter.checkLimit(
      userId,
      'ocr-extract',
      { maxRequests: 100, windowMs: 24 * 60 * 60 * 1000 }
    );

    if (!isAllowed) {
      throw new HTTPException(429, {
        message: 'Rate limit exceeded. Maximum 100 OCR extractions per day.'
      });
    }

    // Parse request body
    const body = await c.req.json();
    const { image, options } = body;

    if (!image) {
      throw new HTTPException(400, {
        message: 'Image data is required'
      });
    }

    // Validate image size (max 10MB base64)
    if (image.length > 10 * 1024 * 1024 * 1.37) { // Base64 is ~37% larger
      throw new HTTPException(400, {
        message: 'Image too large. Maximum size is 10MB.'
      });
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

    return c.json(result);

  } catch (error) {
    console.error('OCR extraction error:', error);

    if (error instanceof HTTPException) {
      throw error;
    }

    return c.json(
      {
        error: 'Failed to extract text from image',
        details: error instanceof Error ? error.message : 'Unknown error'
      },
      500
    );
  }
});

export { app as ocrRoutes };