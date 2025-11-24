import { Hono } from 'hono';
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

    const result = await aiProvider.getCompletion(
      contextualizedMessages,
      body.reasoningLevel || 'medium'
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
      tokens: result.tokens,
      model: result.model,
      sessionId: sessionId
    });
  } catch (error) {
    console.error('Chat error:', error);
    throw new HTTPException(500, {
      message: error instanceof Error ? error.message : 'Failed to generate response'
    });
  }
});


export default app;