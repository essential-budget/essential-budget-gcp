/**
 * AI Budget Creation API
 * POST /api/ai/create-budget
 *
 * Creates a budget using Gemini AI based on bank transaction CSV data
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
    // Debug headers
    console.log('Headers received:', Array.from(request.headers.entries()));

    // Verify authentication
    const authHeader = request.headers.get('Authorization') || request.headers.get('authorization');
    console.log('Auth header:', authHeader ? 'Present' : 'Missing', authHeader?.substring(0, 20));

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
    const { prompt, csvContent, iconTheme } = await request.json();

    if (!prompt || !csvContent) {
      return NextResponse.json(
        { error: 'Missing required fields: prompt and csvContent' },
        { status: 400 }
      );
    }

    // The frontend already sends a complete, well-structured prompt
    // Don't modify it - just pass it through to the AI
    const messages: AIMessage[] = [
      {
        role: 'system',
        content: 'You are a financial planning assistant that creates detailed budget backup data in JSON format. Follow the exact structure and requirements specified in the user\'s prompt. Return only valid JSON without any markdown formatting or explanations.',
      },
      {
        role: 'user',
        content: prompt, // Use the original prompt without modifications
      },
    ];

    // Get AI response using Gemini
    const aiResponse = await aiProvider.getCompletion(messages, 'high');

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
            { error: 'AI response was not valid JSON', rawResponse: aiResponse.content },
            { status: 500 }
          );
        }
      } else {
        return NextResponse.json(
          { error: 'AI response did not contain valid JSON', rawResponse: aiResponse.content },
          { status: 500 }
        );
      }
    }

    // Return the AI-generated budget with CORS headers
    const response = NextResponse.json({
      success: true,
      aiResponse: jsonResponse,
      tokens: aiResponse.tokens,
      model: aiResponse.model,
    });
    const origin = request.headers.get('origin');
    if (origin === 'http://localhost:4000' || origin === 'http://localhost:4001') {
      response.headers.set('Access-Control-Allow-Origin', origin);
    } else {
      response.headers.set('Access-Control-Allow-Origin', 'http://localhost:4000');
    }
    response.headers.set('Access-Control-Allow-Credentials', 'true');
    return response;

  } catch (error) {
    console.error('AI budget creation error:', error);
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    const response = NextResponse.json(
      {
        error: 'Failed to create budget with AI',
        details: errorMessage,
        stack: process.env.NODE_ENV === 'development' ? (error as Error).stack : undefined
      },
      { status: 500 }
    );
    const origin = request.headers.get('origin');
    if (origin === 'http://localhost:4000' || origin === 'http://localhost:4001') {
      response.headers.set('Access-Control-Allow-Origin', origin);
    } else {
      response.headers.set('Access-Control-Allow-Origin', 'http://localhost:4000');
    }
    response.headers.set('Access-Control-Allow-Credentials', 'true');
    return response;
  }
}