import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { HTTPException } from 'hono/http-exception';
import { requirePremium } from '../middleware/auth';
import { aiProvider, type AIMessage, type ReasoningLevel } from '../lib/ai-providers';
import { createSessionManager } from '../lib/session-manager';
import type { AuthenticatedUser } from '../middleware/auth';
import { getRepositoryOptions } from '../utils/repository-helpers';

// Type definitions
interface ChatRequest {
  messages: AIMessage[];
  reasoningLevel?: ReasoningLevel;
  sessionId?: string;
}

type Variables = {
  user: AuthenticatedUser;
};

// Create typed Hono app
const app = new Hono<{ Variables: Variables }>();

// GET endpoint to retrieve user sessions
app.get('/', requirePremium, async (c) => {
  const user = c.get('user');
  const userId = user.uid;

  try {
    const options = getRepositoryOptions(c);
    const sessionManager = createSessionManager(options);
    const sessions = await sessionManager.getUserSessions(userId);
    return c.json({
      sessions,
      count: sessions.length
    });
  } catch (error) {
    console.error('Error fetching sessions:', error);
    throw new HTTPException(500, {
      message: 'Failed to fetch chat sessions'
    });
  }
});

// Regular chat endpoint (Hono pattern: middleware, then handler)
app.post('/', requirePremium, async (c) => {
  const user = c.get('user');
  const body: ChatRequest = await c.req.json();

  // Validation
  if (!body.messages || !Array.isArray(body.messages) || body.messages.length === 0) {
    throw new HTTPException(400, { message: 'Messages array is required' });
  }

  try {
    const options = getRepositoryOptions(c);
    const sessionManager = createSessionManager(options);
    const sessionId = body.sessionId || crypto.randomUUID();

    const contextualizedMessages = sessionManager.getContextualizedMessages(
      body.messages,
      sessionId,
      user.uid
    );

    const result = await aiProvider.generateResponse(
      contextualizedMessages,
      body.reasoningLevel || 'medium',
      { format: 'text' }
    );

    if (result.content) {
      sessionManager.addMessage(sessionId, user.uid, {
        role: 'user',
        content: body.messages[body.messages.length - 1].content
      });
      sessionManager.addMessage(sessionId, user.uid, {
        role: 'assistant',
        content: result.content
      });
    }

    return c.json({
      response: result.content,
      usage: result.usage,
      model: result.model,
      reasoningTokens: result.reasoningTokens,
      sessionId: sessionId
    });
  } catch (error) {
    console.error('Chat error:', error);
    throw new HTTPException(500, {
      message: error instanceof Error ? error.message : 'Failed to generate response'
    });
  }
});

// Streaming chat endpoint (Hono SSE pattern)
app.post('/stream', requirePremium, async (c) => {
  const user = c.get('user');
  const body: ChatRequest = await c.req.json();

  // Validation
  if (!body.messages || !Array.isArray(body.messages) || body.messages.length === 0) {
    throw new HTTPException(400, { message: 'Messages array is required' });
  }

  const options = getRepositoryOptions(c);
  const sessionManager = createSessionManager(options);

  // Use Hono's SSE streaming helper
  return streamSSE(c, async (stream) => {
    try {
      const sessionId = body.sessionId || crypto.randomUUID();

      // Send session ID
      await stream.writeSSE({
        data: JSON.stringify({ type: 'session', sessionId }),
      });

      const contextualizedMessages = sessionManager.getContextualizedMessages(
        body.messages,
        sessionId,
        user.uid
      );

      let fullResponse = '';
      const streamResponse = await aiProvider.generateStreamResponse(
        contextualizedMessages,
        body.reasoningLevel || 'medium',
        { format: 'text' }
      );

      // Stream chunks
      for await (const chunk of streamResponse) {
        if (chunk.type === 'content') {
          fullResponse += chunk.content;
          await stream.writeSSE({
            data: JSON.stringify({
              type: 'chunk',
              content: chunk.content
            }),
          });
        } else if (chunk.type === 'usage') {
          await stream.writeSSE({
            data: JSON.stringify({
              type: 'usage',
              usage: chunk.usage,
              model: chunk.model,
              reasoningTokens: chunk.reasoningTokens
            }),
          });
        }
      }

      // Save conversation
      if (fullResponse) {
        sessionManager.addMessage(sessionId, user.uid, {
          role: 'user',
          content: body.messages[body.messages.length - 1].content
        });
        sessionManager.addMessage(sessionId, user.uid, {
          role: 'assistant',
          content: fullResponse
        });
      }

      // Send completion signal
      await stream.writeSSE({
        data: '[DONE]',
      });
    } catch (error) {
      console.error('Stream error:', error);
      await stream.writeSSE({
        data: JSON.stringify({
          type: 'error',
          error: 'Failed to generate response',
          message: error instanceof Error ? error.message : 'Unknown error'
        }),
      });
    }
  });
});

export default app;