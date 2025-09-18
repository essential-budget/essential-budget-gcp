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
  console.log('[AI Create Budget] Request received at', new Date().toISOString());

  try {
    // Debug headers
    console.log('[AI Create Budget] Headers received:', Array.from(request.headers.entries()));

    // Verify authentication
    const authHeader =
      request.headers.get('Authorization') ||
      request.headers.get('authorization');
    console.log(
      '[AI Create Budget] Auth header:',
      authHeader ? 'Present' : 'Missing',
      authHeader?.substring(0, 20),
    );

    if (!authHeader?.startsWith('Bearer ')) {
      return NextResponse.json(
        { error: 'Missing or invalid authorization header' },
        { status: 401 },
      );
    }

    const token = authHeader.replace('Bearer ', '');
    console.log('[AI Create Budget] Verifying token...');
    const decodedToken = await verifyIdToken(token);

    if (!decodedToken) {
      console.log('[AI Create Budget] Token verification failed');
      return NextResponse.json(
        { error: 'Invalid authentication token' },
        { status: 401 },
      );
    }

    console.log('[AI Create Budget] Token verified for user:', decodedToken.uid);

    // Check if user has premium subscription
    console.log('[AI Create Budget] Checking premium status...');
    const isPremium = await subscriptionService.isPremiumUser(decodedToken.uid);
    console.log('[AI Create Budget] Premium status:', isPremium);

    if (!isPremium) {
      return NextResponse.json(
        { error: 'Premium subscription required for AI budget creation' },
        { status: 403 },
      );
    }

    // Parse request body
    console.log('[AI Create Budget] Parsing request body...');
    const { prompt, csvContent } = await request.json();
    console.log('[AI Create Budget] Request body parsed. Prompt length:', prompt?.length, 'CSV length:', csvContent?.length);

    if (!prompt || !csvContent) {
      console.log('[AI Create Budget] Missing required fields');
      return NextResponse.json(
        { error: 'Missing required fields: prompt and csvContent' },
        { status: 400 },
      );
    }

    // The frontend already sends a complete, well-structured prompt
    // Don't modify it - just pass it through to the AI
    const messages: AIMessage[] = [
      {
        role: 'system',
        content:
          'Output ONLY valid JSON. Start your response with { and end with }. No markdown. No backticks. No ```json. No explanations. Raw JSON only.',
      },
      {
        role: 'user',
        content:
          prompt +
          '\n\nREMINDER: Output ONLY raw JSON, no markdown formatting, no backticks.',
      },
    ];

    console.log('[AI Create Budget] Calling AI provider...');

    // BACKEND CONTROLS TEMPERATURE - This is the single source of truth
    // Frontend should NOT set temperature - let backend decide optimal value
    //
    // Temperature controls AI randomness/creativity (Gemini default: 1.0)
    // Temperature Scale:
    //   0.0 = Most deterministic (always picks highest probability token)
    //   0.1-0.2 = Very consistent but may miss edge cases or repeat
    //   0.3-0.4 = Sweet spot for structured data with variations
    //   0.5-0.7 = Moderate creativity
    //   1.0 = Gemini's default - high variability (causes inconsistent JSON structure)
    //   1.5-2.0 = Maximum creativity/randomness
    //
    // Using lower temperature (0.25) to prevent markdown formatting
    // const BUDGET_GENERATION_TEMPERATURE = 0.25;
    // const effectiveTemperature = temperature ?? BUDGET_GENERATION_TEMPERATURE;

    let aiResponse;
    try {
      aiResponse = await aiProvider.getCompletion(
        messages,
        'high',
        // effectiveTemperature,
      );
      console.log('[AI Create Budget] AI response received');
    } catch (aiError) {
      console.error('[AI Create Budget] AI provider error:', aiError);
      throw new Error(`AI provider failed: ${aiError instanceof Error ? aiError.message : 'Unknown error'}`);
    }

    // Extract JSON from response
    let jsonResponse;
    let cleanedContent = aiResponse.content.trim();

    // Log what we received for debugging
    console.log('[AI Create Budget] Raw response length:', cleanedContent.length);
    console.log('[AI Create Budget] First 100 chars:', cleanedContent.substring(0, 100));
    console.log(
      '[AI Create Budget] Last 100 chars:',
      cleanedContent.substring(cleanedContent.length - 100),
    );

    // Check if response seems truncated (doesn't end with })
    const lastChar = cleanedContent.trim().slice(-1);
    const seemsTruncated =
      lastChar !== '}' && !cleanedContent.trim().endsWith('```');
    if (seemsTruncated) {
      console.warn('Response appears truncated! Last char:', lastChar);
    }

    // Remove markdown code blocks if present (```json ... ```)
    // Handle both complete and truncated markdown blocks
    if (cleanedContent.startsWith('```')) {
      const endIndex = cleanedContent.lastIndexOf('```');
      if (endIndex > 3) {
        // Complete markdown block
        const startIndex = cleanedContent.indexOf('\n') + 1;
        cleanedContent = cleanedContent.substring(startIndex, endIndex).trim();
        console.log(
          'Stripped complete markdown wrapper, new length:',
          cleanedContent.length,
        );
      } else {
        // Truncated markdown block - just strip the opening ```json
        const startIndex = cleanedContent.indexOf('\n') + 1;
        cleanedContent = cleanedContent.substring(startIndex).trim();
        console.log(
          'Stripped truncated markdown wrapper, new length:',
          cleanedContent.length,
        );

        // Try to complete the JSON if it's truncated
        // Count open brackets to see if we need to close the JSON
        const openBraces = (cleanedContent.match(/{/g) || []).length;
        const closeBraces = (cleanedContent.match(/}/g) || []).length;
        const openBrackets = (cleanedContent.match(/\[/g) || []).length;
        const closeBrackets = (cleanedContent.match(/\]/g) || []).length;

        // Add closing brackets/braces if needed
        let fixedContent = cleanedContent;
        for (let i = 0; i < openBrackets - closeBrackets; i++) {
          fixedContent += ']';
        }
        for (let i = 0; i < openBraces - closeBraces; i++) {
          fixedContent += '}';
        }

        if (fixedContent !== cleanedContent) {
          console.log(
            'Attempted to fix truncated JSON by adding closing brackets',
          );
          cleanedContent = fixedContent;
        }
      }
    }

    try {
      // Try to parse the cleaned response
      jsonResponse = JSON.parse(cleanedContent);
    } catch (firstError) {
      console.error('Failed to parse cleaned content:', firstError);
      console.error('Cleaned content length:', cleanedContent.length);

      // If that fails, try to extract JSON object from the response
      const jsonMatch = cleanedContent.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        try {
          jsonResponse = JSON.parse(jsonMatch[0]);
        } catch (secondError) {
          console.error('Failed to parse JSON after extraction:', secondError);
          console.error('Content length:', cleanedContent.length);
          console.error('First 500 chars:', cleanedContent.substring(0, 500));
          return NextResponse.json(
            {
              error: 'AI response was not valid JSON',
              rawResponse: aiResponse.content,
            },
            { status: 500 },
          );
        }
      } else {
        console.error('No JSON object found in response');
        return NextResponse.json(
          {
            error: 'AI response did not contain valid JSON',
            rawResponse: aiResponse.content,
          },
          { status: 500 },
        );
      }
    }

    // Return the AI-generated budget with CORS headers
    const response = NextResponse.json({
      success: true,
      aiResponse: jsonResponse,
      tokens: aiResponse.tokens,
      model: aiResponse.model,
      temperature: aiResponse.temperature, // Include temperature used
    });
    const origin = request.headers.get('origin');
    if (
      origin === 'http://localhost:4000' ||
      origin === 'http://localhost:4001'
    ) {
      response.headers.set('Access-Control-Allow-Origin', origin);
    } else {
      response.headers.set(
        'Access-Control-Allow-Origin',
        'http://localhost:4000',
      );
    }
    response.headers.set('Access-Control-Allow-Credentials', 'true');
    return response;
  } catch (error) {
    console.error('AI budget creation error:', error);
    const errorMessage =
      error instanceof Error ? error.message : 'Unknown error';
    const response = NextResponse.json(
      {
        error: 'Failed to create budget with AI',
        details: errorMessage,
        stack:
          process.env.NODE_ENV === 'development'
            ? (error as Error).stack
            : undefined,
      },
      { status: 500 },
    );
    const origin = request.headers.get('origin');
    if (
      origin === 'http://localhost:4000' ||
      origin === 'http://localhost:4001'
    ) {
      response.headers.set('Access-Control-Allow-Origin', origin);
    } else {
      response.headers.set(
        'Access-Control-Allow-Origin',
        'http://localhost:4000',
      );
    }
    response.headers.set('Access-Control-Allow-Credentials', 'true');
    return response;
  }
}
