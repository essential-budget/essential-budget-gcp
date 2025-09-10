import { NextRequest, NextResponse } from 'next/server';
import { withPremiumAuth } from '@/lib/auth/route-protection';
import { aiProvider, type AIMessage, type ReasoningLevel } from '@/lib/ai-providers';
import { sessionManager } from '@/lib/session-manager';

export const runtime = 'nodejs';

interface ChatRequest {
  messages: AIMessage[];
  reasoningLevel?: ReasoningLevel;
  sessionId?: string;
}

/**
 * @swagger
 * /api/chat:
 *   post:
 *     summary: AI Chat Completion
 *     description: Send messages to AI and receive a complete response with session management. **Requires premium subscription.**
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
 *         description: Successful response
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 content:
 *                   type: string
 *                 sessionId:
 *                   type: string
 *                 tokens:
 *                   type: object
 *                   properties:
 *                     prompt:
 *                       type: number
 *                     completion:
 *                       type: number
 *                     total:
 *                       type: number
 *                 provider:
 *                   type: string
 *                   enum: [gemini, openai]
 *                 model:
 *                   type: string
 *                 usage:
 *                   type: object
 *                   properties:
 *                     dailyLimit:
 *                       type: number
 *                     used:
 *                       type: number
 *                     remaining:
 *                       type: number
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Premium subscription required
 *       429:
 *         description: Daily token limit exceeded
 */
export async function POST(request: NextRequest) {
  return withPremiumAuth(request, async (user) => {
    const userId = user.uid;
    
    try {
    const body: ChatRequest = await request.json();
    const { messages, reasoningLevel = 'medium', sessionId } = body;
    
    if (!messages || !Array.isArray(messages) || messages.length === 0) {
      return NextResponse.json(
        { error: 'Messages array is required' },
        { status: 400 }
      );
    }
    
    const tokenCheck = await sessionManager.checkTokenLimit(userId);
    if (!tokenCheck.allowed) {
      return NextResponse.json(
        { 
          error: 'Daily token limit exceeded',
          limit: 100000,
          used: tokenCheck.used,
          remaining: 0
        },
        { status: 429 }
      );
    }
    
    let session;
    if (sessionId) {
      session = await sessionManager.getSession(sessionId, userId);
      if (!session) {
        return NextResponse.json(
          { error: 'Session not found' },
          { status: 404 }
        );
      }
      if (session.status !== 'active') {
        return NextResponse.json(
          { error: `Session is ${session.status}` },
          { status: 400 }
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
    
    const response = await aiProvider.getCompletion(messages, reasoningLevel);
    
    await sessionManager.addMessage(
      session.id,
      userId,
      { role: 'assistant', content: response.content },
      response.tokens.total
    );
    
    const updatedTokenCheck = await sessionManager.checkTokenLimit(userId);
    
    return NextResponse.json({
      content: response.content,
      sessionId: session.id,
      tokens: response.tokens,
      provider: response.provider,
      model: response.model,
      usage: {
        dailyLimit: 100000,
        used: updatedTokenCheck.used,
        remaining: updatedTokenCheck.remaining
      }
    });
    
    } catch (error) {
      console.error('Chat error:', error);
      return NextResponse.json(
        { error: error instanceof Error ? error.message : 'Internal server error' },
        { status: 500 }
      );
    }
  });
}

/**
 * @swagger
 * /api/chat:
 *   get:
 *     summary: Get User Sessions
 *     description: Retrieve user chat sessions and token usage information. **Requires premium subscription.**
 *     tags: [AI Chat]
 *     security:
 *       - firebaseAuth: []
 *     responses:
 *       200:
 *         description: List of user sessions
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 sessions:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       id:
 *                         type: string
 *                       status:
 *                         type: string
 *                       messagesCount:
 *                         type: number
 *                       tokensUsed:
 *                         type: number
 *                       createdAt:
 *                         type: string
 *                       updatedAt:
 *                         type: string
 *                 usage:
 *                   type: object
 *                   properties:
 *                     dailyLimit:
 *                       type: number
 *                     used:
 *                       type: number
 *                     remaining:
 *                       type: number
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Premium subscription required
 */
export async function GET(request: NextRequest) {
  return withPremiumAuth(request, async (user) => {
    const userId = user.uid;
    
    try {
    
    const sessions = await sessionManager.getUserSessions(userId, 20);
    const tokenCheck = await sessionManager.checkTokenLimit(userId);
    
    return NextResponse.json({
      sessions: sessions.map(s => ({
        id: s.id,
        status: s.status,
        messagesCount: s.messages.length,
        tokensUsed: s.tokensUsed,
        createdAt: s.createdAt.toISOString(),
        updatedAt: s.updatedAt.toISOString(),
        metadata: s.metadata
      })),
      usage: {
        dailyLimit: 100000,
        used: tokenCheck.used,
        remaining: tokenCheck.remaining
      }
      });
      
    } catch (error) {
      console.error('Get sessions error:', error);
      return NextResponse.json(
        { error: error instanceof Error ? error.message : 'Internal server error' },
        { status: 500 }
      );
    }
  });
}