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

    // Check if user has premium subscription
    const isPremium = await subscriptionService.isPremiumUser(decodedToken.uid);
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

    // Create refinement prompt
    const refinementPrompt = `The following budget JSON has validation errors. Please fix these errors and return a corrected version.

ORIGINAL JSON:
${JSON.stringify(originalResponse, null, 2)}

VALIDATION ERRORS:
${JSON.stringify(errors, null, 2)}

Required JSON Structure:
{
  "budgets": [
    {
      "name": "Category Name",
      "icon": "IconName", // Must be a valid icon name
      "color": "color-name", // Must be: primary, secondary, tertiary, success, warning, danger, dark, medium, or light
      "monthlyBudget": 0, // Monthly budget amount (positive number)
      "items": [
        {
          "name": "Item Name",
          "amount": 0, // Positive number
          "frequency": "monthly" | "weekly" | "biweekly" | "annual",
          "dueDate": 1 // Day of month (1-31)
        }
      ]
    }
  ],
  "accounts": [
    {
      "name": "Account Name",
      "type": "checking" | "savings",
      "balance": 0, // Can be any number
      "icon": "IconName",
      "color": "color-name"
    }
  ]
}

Please fix all validation errors and ensure:
1. All required fields are present
2. All values are the correct type
3. Colors are from the allowed list
4. Frequencies are from the allowed list
5. Due dates are between 1-31
6. All amounts are positive numbers (except account balances)

Return ONLY the corrected JSON object with no additional text.`;

    // Create messages for AI
    const messages: AIMessage[] = [
      {
        role: 'system',
        content: 'You are a JSON validation assistant. Fix validation errors in budget JSON structures and return only valid, corrected JSON.',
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