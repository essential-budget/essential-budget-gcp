import { NextRequest, NextResponse } from 'next/server';
// import { verifyAuthToken } from '@/lib/auth/verify-token'; // TODO: Implement proper auth
import { rateLimiter } from '@/lib/security/rate-limiter';
import { transactionAnalyzer, type Transaction, type ItemEvent, type AIMatchResponse } from '@/lib/transaction-analyzer';

// Maximum file size: 5MB
const MAX_FILE_SIZE = 5 * 1024 * 1024;

// Rate limit: 10 analyses per day per user
const DAILY_ANALYSIS_LIMIT = 10;

export async function POST(request: NextRequest) {
  try {
    // Authentication verification
    const token = request.headers.get('Authorization')?.replace('Bearer ', '');
    
    if (!token) {
      return NextResponse.json({ error: 'No authorization token provided' }, { status: 401 });
    }

    // For now, we'll use a simple token check. In production, use verifyAuthToken
    const decodedToken = token ? { uid: 'test-user' } : null; // TODO: Implement proper auth
    
    if (!decodedToken) {
      return NextResponse.json({ error: 'Invalid authorization token' }, { status: 401 });
    }

    const userId = decodedToken.uid;

    // Check rate limit (10 analyses per day)
    // const rateLimitKey = `transaction-analysis:${userId}`; // Not used directly
    const isAllowed = await rateLimiter.checkLimit(
      userId,
      'transaction-analysis',
      { maxRequests: DAILY_ANALYSIS_LIMIT, windowMs: 24 * 60 * 60 * 1000 } // 24 hours
    );

    if (!isAllowed) {
      return NextResponse.json(
        { error: 'Daily analysis limit exceeded (10 per day)' },
        { status: 429 }
      );
    }

    // Parse request data
    const contentType = request.headers.get('content-type');
    let transactions: Transaction[] = [];
    let itemEvents: ItemEvent[] = [];
    let prompt: string = '';

    if (contentType?.includes('multipart/form-data')) {
      // Handle file upload
      const formData = await request.formData();
      const file = formData.get('file') as File | null;
      const textData = formData.get('text') as string | null;
      const itemEventsData = formData.get('itemEvents') as string;
      const promptData = formData.get('prompt') as string;

      // Validate required data
      if (!itemEventsData || !promptData) {
        return NextResponse.json(
          { error: 'Missing required data: itemEvents and prompt' },
          { status: 400 }
        );
      }

      prompt = promptData;

      // Parse user data
      try {
        itemEvents = JSON.parse(itemEventsData);
      } catch {
        return NextResponse.json(
          { error: 'Invalid JSON in itemEvents' },
          { status: 400 }
        );
      }

      if (file) {
        // Check file size
        if (file.size > MAX_FILE_SIZE) {
          return NextResponse.json(
            { error: 'File too large. Maximum size is 5MB' },
            { status: 400 }
          );
        }

        // Extract from file (PDF/image)
        const buffer = Buffer.from(await file.arrayBuffer());
        try {
          transactions = await transactionAnalyzer.extractTransactions(buffer, file.type);
        } catch {
          // If extraction fails, try text parsing as fallback
          const text = buffer.toString('utf-8');
          transactions = await transactionAnalyzer.parseTextTransactions(text);
        }
      } else if (textData) {
        // Parse text input
        transactions = await transactionAnalyzer.parseTextTransactions(textData);
      } else {
        return NextResponse.json(
          { error: 'No transaction data provided (file or text required)' },
          { status: 400 }
        );
      }
    } else if (contentType?.includes('application/json')) {
      // Handle JSON request
      const body = await request.json();

      if (!body.transactions || !body.itemEvents || !body.prompt) {
        return NextResponse.json(
          { error: 'Missing required fields: transactions, itemEvents, prompt' },
          { status: 400 }
        );
      }

      transactions = body.transactions;
      itemEvents = body.itemEvents;
      prompt = body.prompt;
    } else {
      return NextResponse.json(
        { error: 'Unsupported content type. Use multipart/form-data or application/json' },
        { status: 400 }
      );
    }

    // Validate we have transactions to process
    if (transactions.length === 0) {
      return NextResponse.json(
        { error: 'No transactions found to analyze' },
        { status: 400 }
      );
    }

    // Log what we're about to process
    console.log('Starting transaction analysis:', {
      transactionCount: transactions.length,
      itemEventCount: itemEvents.length,
      firstTransaction: transactions[0],
      firstItemEvent: itemEvents[0],
    });

    // Set a timeout for AI processing (5 minutes to allow for AI response time)
    const timeoutPromise = new Promise((_, reject) => {
      setTimeout(() => reject(new Error('Analysis timeout after 5 minutes')), 300000);
    });

    // Match transactions using AI (using new method that accepts ItemEvent array directly)
    console.log('Calling transaction analyzer...');
    const startTime = Date.now();

    const aiResponse = await Promise.race([
      transactionAnalyzer.matchTransactionsWithPrompt(
        transactions,
        itemEvents,
        prompt
      ),
      timeoutPromise
    ]).catch(error => {
      const duration = Date.now() - startTime;
      console.error(`Transaction analysis failed after ${duration}ms:`, error);
      console.error('Error details:', {
        name: error.name,
        message: error.message,
        stack: error.stack,
      });

      // Re-throw with more context
      if (error.message.includes('timeout')) {
        throw new Error(`AI analysis timed out after ${duration}ms`);
      }
      throw new Error(`Failed to analyze transactions: ${error.message}`);
    });

    const duration = Date.now() - startTime;
    console.log(`Transaction analysis completed in ${duration}ms`);

    // Log the analysis for audit purposes (no sensitive data)
    const tokensUsed = (aiResponse as AIMatchResponse).tokensUsed || 0;
    const model = (aiResponse as AIMatchResponse).model || 'unknown';
    const cost = (aiResponse as AIMatchResponse).cost || 0;

    console.log(`Transaction analysis completed for user ${userId}:`, {
      userId,
      timestamp: new Date().toISOString(),
      duration: `${duration}ms`,
      tokensUsed,
      model,
      cost: cost ? `$${cost.toFixed(6)}` : '$0.000000',
      // Count matches if available
      matchCount: (() => {
        if (!aiResponse) return 0;

        // Type guard for AIMatchResponse
        const response = aiResponse as AIMatchResponse;

        // Check if matches is an array (standard format)
        if (Array.isArray(response.matches)) {
          return response.matches.length;
        }

        // Check for alternative format with matches as object
        const responseWithObjectMatches = response as unknown as {
          matches?: Record<string, Array<{ matches?: unknown[] }>>,
          summary?: { matchedCount?: number }
        };

        if (responseWithObjectMatches.matches && typeof responseWithObjectMatches.matches === 'object') {
          // New hierarchical format - count all matches
          let count = 0;
          for (const account in responseWithObjectMatches.matches) {
            const events = responseWithObjectMatches.matches[account];
            if (Array.isArray(events)) {
              for (const event of events) {
                if (event.matches && Array.isArray(event.matches)) {
                  count += event.matches.length;
                }
              }
            }
          }
          return count;
        }

        return responseWithObjectMatches.summary?.matchedCount || 0;
      })(),
    });

    // Return the AI response directly (frontend controls the format)
    const response = NextResponse.json(aiResponse as AIMatchResponse);

    // Clear sensitive data after creating response
    transactions = [];
    itemEvents = [];

    return response;
  } catch (error) {
    console.error('Transaction analysis error:', error);
    
    // Clear any sensitive data
    const errorMessage = error instanceof Error ? error.message : 'Failed to analyze transactions';
    
    // Return appropriate error response
    if (errorMessage.includes('timeout')) {
      return NextResponse.json(
        { error: 'Analysis took too long. Please try with fewer transactions.' },
        { status: 504 }
      );
    }
    
    return NextResponse.json(
      { error: errorMessage },
      { status: 500 }
    );
  }
}

// OPTIONS for CORS preflight
export async function OPTIONS(_request: NextRequest) {
  return new NextResponse(null, {
    status: 200,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Max-Age': '86400',
    },
  });
}