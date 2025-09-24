/**
 * AI Budget Refinement API
 * POST /api/ai/refine-budget
 *
 * Refines an AI-generated budget based on validation errors
 */

import { NextRequest, NextResponse } from 'next/server';
import { verifyIdToken } from '@/lib/firebase-admin';
import { subscriptionService } from '@/lib/services/subscription.service';
import { aiProvider } from '@/lib/ai-providers';
import type { AIMessage } from '@/lib/ai-providers';
import { rateLimiter } from '@/lib/security/rate-limiter';

// Export OPTIONS handler for CORS preflight
export async function OPTIONS() {
  return new NextResponse(null, { status: 200 });
}

export async function POST(request: NextRequest) {
  try {
    // Verify authentication
    const authHeader = request.headers.get('Authorization');
    if (!authHeader?.startsWith('Bearer ')) {
      return NextResponse.json(
        { error: 'Missing or invalid authorization header' },
        { status: 401 }
      );
    }

    const token = authHeader.replace('Bearer ', '');
    const decodedToken = await verifyIdToken(token);

    if (!decodedToken) {
      return NextResponse.json(
        { error: 'Invalid authentication token' },
        { status: 401 }
      );
    }

    const userId = decodedToken.uid;

    // Check rate limit (200 refinements per day - higher since refinement is iterative)
    const isAllowed = await rateLimiter.checkLimit(
      userId,
      'ai-refine-budget',
      { maxRequests: 200, windowMs: 24 * 60 * 60 * 1000 } // 24 hours
    );

    if (!isAllowed) {
      return NextResponse.json(
        { error: 'Rate limit exceeded. Maximum 200 budget refinements per day.' },
        { status: 429 }
      );
    }

    // Check if user has premium subscription
    const isPremium = await subscriptionService.isPremiumUser(userId);
    if (!isPremium) {
      return NextResponse.json(
        { error: 'Premium subscription required for AI budget creation' },
        { status: 403 }
      );
    }

    // Parse request body
    const { originalResponse, errors } = await request.json();

    if (!originalResponse || !errors) {
      return NextResponse.json(
        { error: 'Missing required fields: originalResponse and errors' },
        { status: 400 }
      );
    }

    // Create refinement prompt with the CORRECT backup data structure
    const refinementPrompt = `The following budget backup data has validation errors. Please fix these errors and return a corrected version.

ORIGINAL JSON:
${JSON.stringify(originalResponse, null, 2)}

VALIDATION ERRORS:
${JSON.stringify(errors, null, 2)}

CRITICAL: The JSON MUST have this EXACT structure (backup data format):
{
  "version": "1.0.0",
  "backupDate": "2025-01-15T00:00:00.000Z", // ISO date string
  "backupType": "complete",
  "budget": {
    "nm": "Budget Name", // Required string
    "cur": "USD", // 3-letter currency code
    "sort": 0,
    "x": false
  },
  "accounts": [
    {
      "nm": "Account Name", // Required string
      "sort": 0, // Sort order (integer)
      "icn": "BankCard", // Optional icon name
      "clr": "#FFFFFF", // Optional text color (hex)
      "bg": "#000000", // Optional background color (hex)
      "bal": 0 // Balance in minor units (cents)
    }
  ],
  "categories": [
    {
      "nm": "Category Name", // Required string
      "typ": "E", // Type: "E" for Expense, "I" for Income
      "sort": 0, // Sort order
      "icn": "ShoppingCart", // Optional icon
      "clr": "#FFFFFF", // Optional text color
      "bg": "#FF0000" // Optional background color
    }
  ],
  "items": [
    {
      "nm": "Item Name", // Required string
      "catId": "category-name", // Must match a category name
      "amt": 10000, // Amount in minor units (e.g., 10000 = $100.00)
      "frq": "M", // Frequency: "W"=weekly, "M"=monthly, "2W"=bi-weekly, "Y"=yearly
      "dys": [2], // For weekly: days of week (1=Sun, 2=Mon, etc.)
      "dts": [15], // For monthly: dates of month (1-31)
      "beg": "2025-01-15", // Start date (YYYY-MM-DD)
      "sort": 0
    }
  ]
}

IMPORTANT RULES:
1. DO NOT use "budgets" as a key - use the structure above
2. Amounts (amt, bal) must be in minor units (multiply dollars by 100)
3. Frequencies: "W" (weekly), "M" (monthly), "2W" (bi-weekly), "Y" (yearly)
4. For weekly items, use "dys" array with day numbers
5. For monthly items, use "dts" array with date numbers
6. Category type "typ" must be "E" (Expense) or "I" (Income)
7. Each item's "catId" must match an existing category's "nm"

Return ONLY the corrected JSON object with no additional text.`;

    // Create messages for AI
    const messages: AIMessage[] = [
      {
        role: 'system',
        content: 'You are a JSON validation assistant that fixes validation errors in budget backup data. You MUST maintain the exact structure with top-level keys: version, backupDate, backupType, budget, accounts, categories, items. Return only valid, corrected JSON.',
      },
      {
        role: 'user',
        content: refinementPrompt,
      },
    ];

    // Get AI response using Gemini
    const aiResponse = await aiProvider.getCompletion(messages, 'medium');

    // Extract JSON from response
    let jsonResponse;
    try {
      // Try to parse the response directly
      jsonResponse = JSON.parse(aiResponse.content);
    } catch {
      // If direct parsing fails, try to extract JSON from the response
      const jsonMatch = aiResponse.content.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        try {
          jsonResponse = JSON.parse(jsonMatch[0]);
        } catch {
          return NextResponse.json(
            { error: 'AI refinement response was not valid JSON', rawResponse: aiResponse.content },
            { status: 500 }
          );
        }
      } else {
        return NextResponse.json(
          { error: 'AI refinement did not produce valid JSON', rawResponse: aiResponse.content },
          { status: 500 }
        );
      }
    }

    // Return the refined budget
    return NextResponse.json({
      success: true,
      aiResponse: jsonResponse,
      tokens: aiResponse.tokens,
      model: aiResponse.model,
    });

  } catch (error) {
    console.error('AI budget refinement error:', error);
    return NextResponse.json(
      { error: 'Failed to refine budget with AI' },
      { status: 500 }
    );
  }
}