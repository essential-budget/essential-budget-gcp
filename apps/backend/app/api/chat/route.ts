import { NextRequest, NextResponse } from 'next/server';
import { verifyAuth } from '@/lib/firebase-admin';
import { aiProvider, type AIMessage, type ReasoningLevel } from '@/lib/ai-providers';
import { sessionManager } from '@/lib/session-manager';

export const runtime = 'nodejs';

interface ChatRequest {
  messages: AIMessage[];
  reasoningLevel?: ReasoningLevel;
  sessionId?: string;
}

export async function POST(request: NextRequest) {
  let userId: string;
  
  try {
    const authHeader = request.headers.get('Authorization');
    if (!authHeader?.startsWith('Bearer ')) {
      return NextResponse.json(
        { error: 'Missing or invalid authorization header' },
        { status: 401 }
      );
    }
    
    const token = authHeader.substring(7);
    const decodedToken = await verifyAuth(token);
    userId = decodedToken.uid;
  } catch (error) {
    console.error('Auth verification error:', error);
    return NextResponse.json(
      { error: 'Invalid authentication token' },
      { status: 401 }
    );
  }
  
  try {
    const body: ChatRequest = await request.json();
    const { messages, reasoningLevel = 'standard', sessionId } = body;
    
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
}

export async function GET(request: NextRequest) {
  try {
    const authHeader = request.headers.get('Authorization');
    if (!authHeader?.startsWith('Bearer ')) {
      return NextResponse.json(
        { error: 'Missing or invalid authorization header' },
        { status: 401 }
      );
    }
    
    const token = authHeader.substring(7);
    const decodedToken = await verifyAuth(token);
    const userId = decodedToken.uid;
    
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
}