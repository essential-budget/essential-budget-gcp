/**
 * AI Session Service
 *
 * Single responsibility: Managing AI chat sessions and token usage.
 * Uses PostgreSQL as the persistence layer for session data.
 */

import { createAISessionRepository, type AISessionRepository } from '../../repositories/ai-session.repository';
import type { AISession, AISessionData, UserTokenUsage } from '../../repositories/ai-session.repository';
import type { RepositoryOptions } from '../../repositories/base.repository';

// Re-export types
export type { AISession, AISessionData, UserTokenUsage };

export class AISessionService {
  private repository: AISessionRepository;

  constructor(repository?: AISessionRepository) {
    this.repository = repository || createAISessionRepository();
  }

  // ============================================
  // AI SESSION OPERATIONS
  // ============================================

  /**
   * Create a new AI session
   */
  async createAISession(data: AISessionData): Promise<AISession> {
    return this.repository.createAISession(data);
  }

  /**
   * Get an AI session by ID
   * Includes user verification for security
   */
  async getAISession(sessionId: string, userId: string): Promise<AISession | null> {
    const session = await this.repository.getAISession(sessionId, userId);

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
    return this.repository.updateAISession(sessionId, updates);
  }

  /**
   * List user's AI sessions
   */
  async listUserSessions(
    userId: string,
    limit: number = 10,
    status?: AISession['status']
  ): Promise<AISession[]> {
    return this.repository.listUserSessions(userId, limit, status);
  }

  // ============================================
  // TOKEN USAGE TRACKING
  // ============================================

  /**
   * Get token usage for a user on a specific date
   */
  async getTokenUsage(userId: string, date: string): Promise<UserTokenUsage | null> {
    return this.repository.getTokenUsage(userId, date);
  }

  /**
   * Update token usage for a user
   */
  async updateTokenUsage(userId: string, date: string, tokensToAdd: number): Promise<void> {
    return this.repository.updateTokenUsage(userId, date, tokensToAdd);
  }

  // ============================================
  // BATCH OPERATIONS
  // ============================================

  /**
   * Expire old sessions in batch
   * Returns the number of sessions expired
   */
  async expireOldSessions(cutoffDate: Date): Promise<number> {
    return this.repository.expireOldSessions(cutoffDate);
  }
}

/**
 * Factory function to create AISessionService with proper repository context
 */
export function createAISessionService(options?: RepositoryOptions): AISessionService {
  const repository = createAISessionRepository(options);
  return new AISessionService(repository);
}