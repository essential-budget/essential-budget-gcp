import { aiSessionService, type AISession } from './services/ai-session.service';
import type { AIMessage } from './ai-providers';

const DAILY_TOKEN_LIMIT = 100000;
const SESSION_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes

// Re-export types from AISessionService for backward compatibility
export type { AISession } from './services/ai-session.service';

class SessionManager {

  async createSession(userId: string): Promise<AISession> {
    return await aiSessionService.createAISession({
      userId,
      messages: [],
      tokensUsed: 0
    });
  }

  async getSession(sessionId: string, userId: string): Promise<AISession | null> {
    const session = await aiSessionService.getAISession(sessionId, userId);
    
    if (!session) {
      return null;
    }
    
    // Check if session has expired
    const sessionAge = Date.now() - session.updatedAt.getTime();
    if (session.status === 'active' && sessionAge > SESSION_TIMEOUT_MS) {
      await this.updateSessionStatus(sessionId, 'expired');
      session.status = 'expired';
    }
    
    return session;
  }

  async addMessage(
    sessionId: string,
    userId: string,
    message: AIMessage,
    tokensUsed?: number
  ): Promise<void> {
    const session = await this.getSession(sessionId, userId);
    
    if (!session) {
      throw new Error('Session not found');
    }
    
    if (session.status !== 'active') {
      throw new Error(`Session is ${session.status}`);
    }
    
    const updates: Partial<AISession> = {
      messages: [...session.messages, message],
      updatedAt: new Date()
    };
    
    if (tokensUsed) {
      updates.tokensUsed = (session.tokensUsed || 0) + tokensUsed;
    }
    
    await aiSessionService.updateAISession(sessionId, updates);
    
    if (tokensUsed) {
      await this.updateTokenUsage(userId, tokensUsed);
    }
  }

  async updateSessionMetadata(
    sessionId: string,
    userId: string,
    metadata: AISession['metadata']
  ): Promise<void> {
    const session = await this.getSession(sessionId, userId);
    
    if (!session) {
      throw new Error('Session not found');
    }
    
    await aiSessionService.updateAISession(sessionId, {
      metadata,
      updatedAt: new Date()
    });
  }

  async completeSession(sessionId: string, userId: string): Promise<void> {
    const session = await this.getSession(sessionId, userId);
    
    if (!session) {
      throw new Error('Session not found');
    }
    
    await this.updateSessionStatus(sessionId, 'completed');
  }

  private async updateSessionStatus(sessionId: string, status: AISession['status']): Promise<void> {
    await aiSessionService.updateAISession(sessionId, {
      status,
      updatedAt: new Date()
    });
  }

  async checkTokenLimit(userId: string): Promise<{ allowed: boolean; remaining: number; used: number }> {
    const today = new Date().toISOString().split('T')[0];
    const usage = await aiSessionService.getTokenUsage(userId, today);
    
    const used = usage?.tokensUsed || 0;
    const remaining = DAILY_TOKEN_LIMIT - used;
    
    return {
      allowed: remaining > 0,
      remaining: Math.max(0, remaining),
      used
    };
  }

  private async updateTokenUsage(userId: string, tokensToAdd: number): Promise<void> {
    const today = new Date().toISOString().split('T')[0];
    await aiSessionService.updateTokenUsage(userId, today, tokensToAdd);
  }

  async getUserSessions(
    userId: string,
    limit: number = 10,
    status?: AISession['status']
  ): Promise<AISession[]> {
    return await aiSessionService.listUserSessions(userId, limit, status);
  }

  getContextualizedMessages(
    messages: AIMessage[],
    _sessionId: string,
    _userId: string
  ): AIMessage[] {
    // Add system context if not present
    const hasSystemMessage = messages.some(m => m.role === 'system');

    if (!hasSystemMessage) {
      const systemMessage: AIMessage = {
        role: 'system',
        content: 'You are a helpful AI assistant. Provide clear, accurate, and concise responses.'
      };
      return [systemMessage, ...messages];
    }

    return messages;
  }

  async cleanupExpiredSessions(): Promise<number> {
    const cutoffTime = new Date(Date.now() - SESSION_TIMEOUT_MS);
    return await aiSessionService.expireOldSessions(cutoffTime);
  }
}

export const sessionManager = new SessionManager();