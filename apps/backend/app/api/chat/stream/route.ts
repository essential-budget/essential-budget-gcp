import { NextRequest } from 'next/server';
import { withPremiumAuth } from '@/lib/auth/route-protection';
import { aiProvider, type AIMessage, type ReasoningLevel } from '@/lib/ai-providers';
import { sessionManager } from '@/lib/session-manager';
import { rateLimiter } from '@/lib/security/rate-limiter';

export const runtime = 'nodejs';

interface ChatRequest {
  messages: AIMessage[];
  reasoningLevel?: ReasoningLevel;
  sessionId?: string;
}

function createSSEResponse(stream: ReadableStream): Response {
  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}

/**
 * @swagger
 * /api/chat/stream:
 *   post:
 *     summary: AI Chat Streaming
 *     description: Stream AI responses in real-time using Server-Sent Events. **Requires premium subscription.**
 *     tags: [AI Chat]
 *     security:
 *       - firebaseAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - messages
 *             properties:
 *               messages:
 *                 type: array
 *                 items:
 *                   type: object
 *                   properties:
 *                     role:
 *                       type: string
 *                       enum: [user, assistant, system]
 *                     content:
 *                       type: string
 *               reasoningLevel:
 *                 type: string
 *                 enum: [minimal, low, medium, high]
 *                 default: medium
 *                 description: AI reasoning level - minimal (fastest), low, medium (balanced), high (most thorough)
 *               sessionId:
 *                 type: string
 *                 description: Optional session ID to continue existing conversation
 *     responses:
 *       200:
 *         description: Server-Sent Events stream
 *         content:
 *           text/event-stream:
 *             schema:
 *               type: string
 *               description: SSE stream with session info, content chunks, and token usage
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Premium subscription required
 *       429:
 *         description: Daily token limit exceeded
 */
export async function POST(request: NextRequest) {
  // Note: We need to handle the streaming response differently
  // withPremiumAuth returns NextResponse, but we need Response for streaming
  return withPremiumAuth<Response>(request, async (user) => {
    const userId = user.uid;

    // Check rate limit (200 requests per day - balanced with token limits)
    const isAllowed = await rateLimiter.checkLimit(
      userId,
      'chat-stream',
      { maxRequests: 200, windowMs: 24 * 60 * 60 * 1000 } // 24 hours
    );

    if (!isAllowed) {
      return new Response(
        JSON.stringify({ error: 'Rate limit exceeded. Maximum 200 chat requests per day.' }),
        { status: 429, headers: { 'Content-Type': 'application/json' } }
      );
    }

    try {
    const body: ChatRequest = await request.json();
    const { messages, reasoningLevel = 'medium', sessionId } = body;
    
    if (!messages || !Array.isArray(messages) || messages.length === 0) {
      return new Response(
        JSON.stringify({ error: 'Messages array is required' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }
    
    const tokenCheck = await sessionManager.checkTokenLimit(userId);
    if (!tokenCheck.allowed) {
      return new Response(
        JSON.stringify({ 
          error: 'Daily token limit exceeded',
          limit: 100000,
          used: tokenCheck.used,
          remaining: 0
        }),
        { status: 429, headers: { 'Content-Type': 'application/json' } }
      );
    }
    
    let session;
    if (sessionId) {
      session = await sessionManager.getSession(sessionId, userId);
      if (!session) {
        return new Response(
          JSON.stringify({ error: 'Session not found' }),
          { status: 404, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (session.status !== 'active') {
        return new Response(
          JSON.stringify({ error: `Session is ${session.status}` }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }
    } else {
      session = await sessionManager.createSession(userId);
    }
    
    const lastUserMessage = messages[messages.length - 1];
    if (lastUserMessage.role === 'user') {
      await sessionManager.addMessage(session.id, userId, lastUserMessage);
    }
    
    const { provider, model } = aiProvider.getProviderForReasoningLevel(reasoningLevel);
    await sessionManager.updateSessionMetadata(session.id, userId, {
      reasoningLevel,
      provider,
      model
    });
    
    const encoder = new TextEncoder();
    let assistantMessage = '';
    let totalTokens = 0;
    
    const stream = new ReadableStream({
      async start(controller) {
        try {
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify({ 
              type: 'session',
              sessionId: session.id,
              provider,
              model
            })}\n\n`)
          );
          
          const generator = aiProvider.streamCompletion(messages, reasoningLevel);
          
          for await (const chunk of generator) {
            if (chunk.done) {
              if (chunk.tokens) {
                totalTokens = chunk.tokens.total;
                
                controller.enqueue(
                  encoder.encode(`data: ${JSON.stringify({
                    type: 'tokens',
                    tokens: chunk.tokens
                  })}\n\n`)
                );
                
                await sessionManager.addMessage(
                  session.id,
                  userId,
                  { role: 'assistant', content: assistantMessage },
                  totalTokens
                );
              }
              
              controller.enqueue(encoder.encode('data: [DONE]\n\n'));
            } else {
              assistantMessage += chunk.content;
              
              controller.enqueue(
                encoder.encode(`data: ${JSON.stringify({
                  type: 'content',
                  content: chunk.content
                })}\n\n`)
              );
            }
          }
        } catch (error) {
          console.error('Streaming error:', error);
          
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify({
              type: 'error',
              error: error instanceof Error ? error.message : 'An error occurred during streaming'
            })}\n\n`)
          );
        } finally {
          controller.close();
        }
      },
    });
    
      return createSSEResponse(stream);
      
    } catch (error) {
      console.error('Chat stream error:', error);
      return new Response(
        JSON.stringify({ 
          error: error instanceof Error ? error.message : 'Internal server error' 
        }),
        { status: 500, headers: { 'Content-Type': 'application/json' } }
      );
    }
  });
}

// OPTIONS handler removed - CORS is handled by middleware.ts
export async function OPTIONS() {
  return new Response(null, { status: 200 });
}