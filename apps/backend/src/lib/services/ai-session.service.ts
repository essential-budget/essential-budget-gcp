/**
 * AI Session Service
 *
 * Single responsibility: Managing AI chat sessions and token usage.
 * Uses PostgreSQL as the persistence layer for session data.
 */

import { aiSessionRepository } from '../../repositories/ai-session.repository';
import type { AISession, AISessionData, UserTokenUsage } from '../../repositories/ai-session.repository';

// Re-export types
export type { AISession, AISessionData, UserTokenUsage };

class AISessionService {
  // ============================================
  // AI SESSION OPERATIONS
  // ============================================

  /**
   * Create a new AI session
   */
  async createAISession(data: AISessionData): Promise<AISession> {
    return aiSessionRepository.createAISession(data);
  }

  /**
   * Get an AI session by ID
   * Includes user verification for security
   */
  async getAISession(sessionId: string, userId: string): Promise<AISession | null> {
    const session = await aiSessionRepository.getAISession(sessionId, userId);

    if (!session) {
      return null;
    }

    // Security: Verify user owns this session
    if (session.userId !== userId) {
      throw new Error('Unauthorized access to session');
    }

    return session;
  }

  /**
   * Update an AI session
   */
  async updateAISession(sessionId: string, updates: Partial<AISession>): Promise<void> {
    return aiSessionRepository.updateAISession(sessionId, updates);
  }

  /**
   * List user's AI sessions
   */
  async listUserSessions(
    userId: string,
    limit: number = 10,
    status?: AISession['status']
  ): Promise<AISession[]> {
    return aiSessionRepository.listUserSessions(userId, limit, status);
  }

  // ============================================
  // TOKEN USAGE TRACKING
  // ============================================

  /**
   * Get token usage for a user on a specific date
   */
  async getTokenUsage(userId: string, date: string): Promise<UserTokenUsage | null> {
    return aiSessionRepository.getTokenUsage(userId, date);
  }

  /**
   * Update token usage for a user
   */
  async updateTokenUsage(userId: string, date: string, tokensToAdd: number): Promise<void> {
    return aiSessionRepository.updateTokenUsage(userId, date, tokensToAdd);
  }

  // ============================================
  // BATCH OPERATIONS
  // ============================================

  /**
   * Expire old sessions in batch
   * Returns the number of sessions expired
   */
  async expireOldSessions(cutoffDate: Date): Promise<number> {
    return aiSessionRepository.expireOldSessions(cutoffDate);
  }
}

// Export singleton instance
export const aiSessionService = new AISessionService();