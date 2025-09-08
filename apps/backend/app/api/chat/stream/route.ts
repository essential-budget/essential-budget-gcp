import { NextRequest } from 'next/server';
import { verifyAuth } from '@/lib/firebase-admin';
import { aiProvider, type AIMessage, type ReasoningLevel } from '@/lib/ai-providers';
import { sessionManager } from '@/lib/session-manager';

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

export async function POST(request: NextRequest) {
  let userId: string;
  
  try {
    const authHeader = request.headers.get('Authorization');
    if (!authHeader?.startsWith('Bearer ')) {
      return new Response(
        JSON.stringify({ error: 'Missing or invalid authorization header' }),
        { status: 401, headers: { 'Content-Type': 'application/json' } }
      );
    }
    
    const token = authHeader.substring(7);
    const decodedToken = await verifyAuth(token);
    userId = decodedToken.uid;
  } catch (error) {
    console.error('Auth verification error:', error);
    return new Response(
      JSON.stringify({ error: 'Invalid authentication token' }),
      { status: 401, headers: { 'Content-Type': 'application/json' } }
    );
  }
  
  try {
    const body: ChatRequest = await request.json();
    const { messages, reasoningLevel = 'standard', sessionId } = body;
    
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
}

export async function OPTIONS(request: NextRequest) {
  return new Response(null, {
    status: 200,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    },
  });
}