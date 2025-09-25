import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { requirePremium } from '../middleware/auth';
import { aiProvider } from '../lib/ai-providers';
import type { AIMessage } from '../lib/ai-providers';
import { rateLimiter } from '../lib/security/rate-limiter';
import type { AuthenticatedUser } from '../middleware/auth';

// Type-safe Hono app
type Variables = {
  user: AuthenticatedUser;
};

const app = new Hono<{ Variables: Variables }>();

/**
 * POST /api/ai/create-budget
 * Creates a budget using Gemini AI based on bank transaction CSV data
 */
app.post('/create-budget', requirePremium, async (c) => {
  console.log('[AI Create Budget] Request received at', new Date().toISOString());

  try {
    const user = c.get('user');
    const userId = user.uid;

    console.log('[AI Create Budget] Processing for user:', userId);

    // Check rate limit (100 budget creations per day)
    const isAllowed = await rateLimiter.checkLimit(
      userId,
      'ai-create-budget',
      { maxRequests: 100, windowMs: 24 * 60 * 60 * 1000 }
    );

    if (!isAllowed) {
      throw new HTTPException(429, {
        message: 'Rate limit exceeded. Maximum 100 budget creations per day.'
      });
    }

    // Parse request body
    const { prompt, csvContent } = await c.req.json();
    console.log('[AI Create Budget] Request body parsed. Prompt length:', prompt?.length, 'CSV length:', csvContent?.length);

    if (!prompt || !csvContent) {
      throw new HTTPException(400, {
        message: 'Missing required fields: prompt and csvContent'
      });
    }

    // The frontend already sends a complete, well-structured prompt
    const messages: AIMessage[] = [
      {
        role: 'system',
        content: 'Output ONLY valid JSON. Start your response with { and end with }. No markdown. No backticks. No ```json. No explanations. Raw JSON only.',
      },
      {
        role: 'user',
        content: prompt + '\n\nREMINDER: Output ONLY raw JSON, no markdown formatting, no backticks.',
      },
    ];

    console.log('[AI Create Budget] Calling AI provider...');

    let aiResponse;
    try {
      aiResponse = await aiProvider.getCompletion(messages, 'high');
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

    // Check if response seems truncated
    const lastChar = cleanedContent.trim().slice(-1);
    const seemsTruncated = lastChar !== '}' && !cleanedContent.trim().endsWith('```');
    if (seemsTruncated) {
      console.warn('Response appears truncated! Last char:', lastChar);
    }

    // Remove markdown code blocks if present
    if (cleanedContent.startsWith('```')) {
      const endIndex = cleanedContent.lastIndexOf('```');
      if (endIndex > 3) {
        const startIndex = cleanedContent.indexOf('\n') + 1;
        cleanedContent = cleanedContent.substring(startIndex, endIndex).trim();
      } else {
        const startIndex = cleanedContent.indexOf('\n') + 1;
        cleanedContent = cleanedContent.substring(startIndex).trim();

        // Try to complete the JSON if truncated
        const openBraces = (cleanedContent.match(/{/g) || []).length;
        const closeBraces = (cleanedContent.match(/}/g) || []).length;
        const openBrackets = (cleanedContent.match(/\[/g) || []).length;
        const closeBrackets = (cleanedContent.match(/\]/g) || []).length;

        let fixedContent = cleanedContent;
        for (let i = 0; i < openBrackets - closeBrackets; i++) {
          fixedContent += ']';
        }
        for (let i = 0; i < openBraces - closeBraces; i++) {
          fixedContent += '}';
        }

        if (fixedContent !== cleanedContent) {
          console.log('Attempted to fix truncated JSON by adding closing brackets');
          cleanedContent = fixedContent;
        }
      }
    }

    try {
      jsonResponse = JSON.parse(cleanedContent);
    } catch (firstError) {
      console.error('Failed to parse cleaned content:', firstError);

      // Try to extract JSON object from the response
      const jsonMatch = cleanedContent.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        try {
          jsonResponse = JSON.parse(jsonMatch[0]);
        } catch (secondError) {
          console.error('Failed to parse JSON after extraction:', secondError);
          return c.json(
            {
              error: 'AI response was not valid JSON',
              rawResponse: aiResponse.content,
            },
            500
          );
        }
      } else {
        return c.json(
          {
            error: 'AI response did not contain valid JSON',
            rawResponse: aiResponse.content,
          },
          500
        );
      }
    }

    // Return the AI-generated budget
    return c.json({
      success: true,
      aiResponse: jsonResponse,
      tokens: aiResponse.tokens,
      model: aiResponse.model,
      temperature: aiResponse.temperature,
    });

  } catch (error) {
    console.error('AI budget creation error:', error);

    if (error instanceof HTTPException) {
      throw error;
    }

    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    return c.json(
      {
        error: 'Failed to create budget with AI',
        details: errorMessage,
        stack: process.env.NODE_ENV === 'development' ? (error as Error).stack : undefined,
      },
      500
    );
  }
});

/**
 * POST /api/ai/refine-budget
 * Refines an AI-generated budget based on validation errors
 */
app.post('/refine-budget', requirePremium, async (c) => {
  try {
    const user = c.get('user');
    const userId = user.uid;

    // Check rate limit (200 refinements per day)
    const isAllowed = await rateLimiter.checkLimit(
      userId,
      'ai-refine-budget',
      { maxRequests: 200, windowMs: 24 * 60 * 60 * 1000 }
    );

    if (!isAllowed) {
      throw new HTTPException(429, {
        message: 'Rate limit exceeded. Maximum 200 refinements per day.'
      });
    }

    // Parse request body
    const { prompt, currentBudget, errors } = await c.req.json();

    if (!prompt || !currentBudget || !errors) {
      throw new HTTPException(400, {
        message: 'Missing required fields: prompt, currentBudget, and errors'
      });
    }

    // Build the refinement prompt
    const refinementPrompt = `${prompt}

Current budget that has validation errors:
${JSON.stringify(currentBudget, null, 2)}

Validation errors to fix:
${JSON.stringify(errors, null, 2)}

Please fix these validation errors and return a corrected budget in the same JSON format.
REMINDER: Output ONLY raw JSON, no markdown formatting, no backticks.`;

    const messages: AIMessage[] = [
      {
        role: 'system',
        content: 'You are a budget refinement assistant. Fix validation errors in budgets while maintaining the overall structure and intent. Output ONLY valid JSON.',
      },
      {
        role: 'user',
        content: refinementPrompt,
      },
    ];

    const aiResponse = await aiProvider.getCompletion(messages, 'medium');

    // Parse the refined budget
    let refinedBudget;
    let cleanedContent = aiResponse.content.trim();

    // Remove markdown if present
    if (cleanedContent.startsWith('```')) {
      const endIndex = cleanedContent.lastIndexOf('```');
      if (endIndex > 3) {
        const startIndex = cleanedContent.indexOf('\n') + 1;
        cleanedContent = cleanedContent.substring(startIndex, endIndex).trim();
      }
    }

    try {
      refinedBudget = JSON.parse(cleanedContent);
    } catch (parseError) {
      console.error('Failed to parse refined budget:', parseError);
      return c.json(
        {
          error: 'AI response was not valid JSON',
          rawResponse: aiResponse.content,
        },
        500
      );
    }

    return c.json({
      success: true,
      refinedBudget,
      tokens: aiResponse.tokens,
      model: aiResponse.model,
    });

  } catch (error) {
    console.error('AI budget refinement error:', error);

    if (error instanceof HTTPException) {
      throw error;
    }

    return c.json(
      {
        error: 'Failed to refine budget',
        details: error instanceof Error ? error.message : 'Unknown error',
      },
      500
    );
  }
});

export { app as aiRoutes };