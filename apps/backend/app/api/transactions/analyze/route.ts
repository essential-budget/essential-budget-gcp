import { NextRequest, NextResponse } from 'next/server';
// import { verifyAuthToken } from '@/lib/auth/verify-token'; // TODO: Implement proper auth
import { rateLimiter } from '@/lib/security/rate-limiter';
import { transactionAnalyzer, type Transaction, type BudgetItem, type PlannerItemEvent, type AIMatchResponse } from '@/lib/transaction-analyzer';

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
    let budgetItems: BudgetItem[] = [];
    let plannerEvents: PlannerItemEvent[] = [];

    if (contentType?.includes('multipart/form-data')) {
      // Handle file upload
      const formData = await request.formData();
      const file = formData.get('file') as File | null;
      const textData = formData.get('text') as string | null;
      const budgetItemsData = formData.get('budgetItems') as string;
      const plannerEventsData = formData.get('plannerEvents') as string;

      // Validate required data
      if (!budgetItemsData || !plannerEventsData) {
        return NextResponse.json(
          { error: 'Missing required data: budgetItems and plannerEvents' },
          { status: 400 }
        );
      }

      // Parse user data
      try {
        budgetItems = JSON.parse(budgetItemsData);
        plannerEvents = JSON.parse(plannerEventsData);
      } catch {
        return NextResponse.json(
          { error: 'Invalid JSON in budgetItems or plannerEvents' },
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
      
      if (!body.transactions || !body.budgetItems || !body.plannerEvents) {
        return NextResponse.json(
          { error: 'Missing required fields: transactions, budgetItems, plannerEvents' },
          { status: 400 }
        );
      }

      transactions = body.transactions;
      budgetItems = body.budgetItems;
      plannerEvents = body.plannerEvents;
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

    // Set a timeout for AI processing (30 seconds)
    const timeoutPromise = new Promise((_, reject) => {
      setTimeout(() => reject(new Error('Analysis timeout')), 30000);
    });

    // Match transactions using AI
    const aiResponse = await Promise.race([
      transactionAnalyzer.matchTransactionsWithAI(
        transactions,
        budgetItems,
        plannerEvents
      ),
      timeoutPromise
    ]).catch(error => {
      console.error('Transaction analysis error:', error);
      throw new Error('Failed to analyze transactions');
    });

    // Immediately clear sensitive data from memory
    transactions = [];
    budgetItems = [];
    plannerEvents = [];
    
    // Log the analysis for audit purposes (no sensitive data)
    console.log(`Transaction analysis completed for user ${userId}:`, {
      userId,
      timestamp: new Date().toISOString(),
      matchCount: (aiResponse as AIMatchResponse).summary?.matchedCount || 0,
      discrepancyCount: (aiResponse as AIMatchResponse).summary?.discrepanciesFound || 0,
    });

    // Return both the transactions and the AI response
    return NextResponse.json({
      transactions,
      matches: (aiResponse as AIMatchResponse).matches || [],
      summary: (aiResponse as AIMatchResponse).summary,
      scheduleAlignments: (aiResponse as AIMatchResponse).scheduleAlignments,
      discrepancyNotifications: (aiResponse as AIMatchResponse).discrepancyNotifications,
    });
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