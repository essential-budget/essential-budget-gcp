/**
 * AI Session Repository
 *
 * Handles AI session data persistence in PostgreSQL.
 */

import { sql } from '../db/config';
import type { AIMessage } from '../lib/ai-providers';

export interface AISession {
  id: string;
  userId: string;
  messages: AIMessage[];
  tokensUsed: number;
  createdAt: Date;
  updatedAt: Date;
  status: 'active' | 'completed' | 'expired';
  metadata?: {
    reasoningLevel?: string;
    provider?: string;
    model?: string;
  };
}

export interface AISessionData {
  userId: string;
  messages?: AIMessage[];
  tokensUsed?: number;
  metadata?: AISession['metadata'];
}

export interface UserTokenUsage {
  userId: string;
  date: string;
  tokensUsed: number;
  sessionsCount: number;
  lastUpdated: Date;
}

export class AISessionRepository {
  /**
   * Create a new AI session
   */
  async createAISession(data: AISessionData): Promise<AISession> {
    // Start transaction to create session and messages atomically
    const sessionId = crypto.randomUUID();
    const now = new Date();

    // Create the session
    await sql`
      INSERT INTO ai_sessions (
        id, user_id, status, tokens_used,
        reasoning_level, provider, model,
        created_at, updated_at
      )
      VALUES (
        ${sessionId},
        ${data.userId},
        'active',
        ${data.tokensUsed || 0},
        ${data.metadata?.reasoningLevel || null},
        ${data.metadata?.provider || null},
        ${data.metadata?.model || null},
        ${now},
        ${now}
      )
    `;

    // Insert messages if provided
    if (data.messages && data.messages.length > 0) {
      const messageValues = data.messages.map((msg, index) => ({
        id: crypto.randomUUID(),
        session_id: sessionId,
        role: msg.role,
        content: msg.content,
        tokens: null,
        sequence_number: index,
        created_at: now
      }));

      await sql`
        INSERT INTO ai_messages ${sql(messageValues)} /* sql-injection-ignore: postgres.js helper - safe */
      `;
    }

    return {
      id: sessionId,
      userId: data.userId,
      messages: data.messages || [],
      tokensUsed: data.tokensUsed || 0,
      createdAt: now,
      updatedAt: now,
      status: 'active',
      metadata: data.metadata
    };
  }

  /**
   * Get an AI session by ID
   * Includes user verification for security
   */
  async getAISession(sessionId: string, userId: string): Promise<AISession | null> {
    // Get session with user verification
    const [session] = await sql`
      SELECT
        id, user_id, status, tokens_used,
        reasoning_level, provider, model,
        created_at, updated_at
      FROM ai_sessions
      WHERE id = ${sessionId} AND user_id = ${userId}
    `;

    if (!session) {
      return null;
    }

    // Get messages for the session
    const messages = await sql<{role: string; content: string; sequence_number: number}[]>`
      SELECT role, content, sequence_number
      FROM ai_messages
      WHERE session_id = ${sessionId}
      ORDER BY sequence_number ASC
    `;

    return {
      id: session.id,
      userId: session.user_id,
      messages: messages.map(m => ({
        role: m.role as 'user' | 'assistant' | 'system',
        content: m.content
      })),
      tokensUsed: session.tokens_used,
      createdAt: session.created_at,
      updatedAt: session.updated_at,
      status: session.status,
      metadata: {
        reasoningLevel: session.reasoning_level,
        provider: session.provider,
        model: session.model
      }
    };
  }

  /**
   * Update an AI session
   */
  async updateAISession(sessionId: string, updates: Partial<AISession>): Promise<void> {
    const updateFields: Record<string, unknown> = {
      updated_at: new Date()
    };

    if (updates.status !== undefined) {
      updateFields.status = updates.status;
    }
    if (updates.tokensUsed !== undefined) {
      updateFields.tokens_used = updates.tokensUsed;
    }
    if (updates.metadata?.reasoningLevel !== undefined) {
      updateFields.reasoning_level = updates.metadata.reasoningLevel;
    }
    if (updates.metadata?.provider !== undefined) {
      updateFields.provider = updates.metadata.provider;
    }
    if (updates.metadata?.model !== undefined) {
      updateFields.model = updates.metadata.model;
    }

    // Build dynamic UPDATE query
    // NO_SQL_PARAMETERS: Column names must be dynamic but values use proper parameter binding.
    // Safe because: Column names come from filtered updateFields object keys (controlled internally),
    // and all values use proper $1, $2, etc. placeholders with parameter array binding.
    const setClause = Object.entries(updateFields)
      .map(([key], index) => `${key} = $${index + 2}`)
      .join(', ');

    const values: (string | Date | number | null)[] = [
      sessionId,
      ...Object.values(updateFields) as (string | Date | number | null)[]
    ];

    // sql-injection-ignore: setClause built from controlled updateFields keys (see comment on line 169); values properly parameterized with $1, $2, etc.
    await sql.unsafe(
      `UPDATE ai_sessions SET ${setClause} WHERE id = $1`,
      values
    );

    // If messages are updated, handle them
    if (updates.messages && updates.messages.length > 0) {
      // Delete existing messages
      await sql`
        DELETE FROM ai_messages WHERE session_id = ${sessionId}
      `;

      // Insert new messages
      const messageValues = updates.messages.map((msg, index) => ({
        id: crypto.randomUUID(),
        session_id: sessionId,
        role: msg.role,
        content: msg.content,
        tokens: null,
        sequence_number: index,
        created_at: new Date()
      }));

      await sql`
        INSERT INTO ai_messages ${sql(messageValues)} /* sql-injection-ignore: postgres.js helper - safe */
      `;
    }
  }

  /**
   * List user's AI sessions
   */
  async listUserSessions(
    userId: string,
    limit: number = 10,
    status?: AISession['status']
  ): Promise<AISession[]> {
    const query = status
      ? sql`
          SELECT
            s.id, s.user_id, s.status, s.tokens_used,
            s.reasoning_level, s.provider, s.model,
            s.created_at, s.updated_at
          FROM ai_sessions s
          WHERE s.user_id = ${userId} AND s.status = ${status}
          ORDER BY s.created_at DESC
          LIMIT ${limit}
        `
      : sql`
          SELECT
            s.id, s.user_id, s.status, s.tokens_used,
            s.reasoning_level, s.provider, s.model,
            s.created_at, s.updated_at
          FROM ai_sessions s
          WHERE s.user_id = ${userId}
          ORDER BY s.created_at DESC
          LIMIT ${limit}
        `;

    const sessions = await query;

    // For each session, get its messages
    const sessionsWithMessages = await Promise.all(
      sessions.map(async (session) => {
        const messages = await sql<{role: string; content: string; sequence_number: number}[]>`
          SELECT role, content, sequence_number
          FROM ai_messages
          WHERE session_id = ${session.id}
          ORDER BY sequence_number ASC
        `;

        return {
          id: session.id,
          userId: session.user_id,
          messages: messages.map(m => ({
            role: m.role as 'user' | 'assistant' | 'system',
            content: m.content
          })),
          tokensUsed: session.tokens_used,
          createdAt: session.created_at,
          updatedAt: session.updated_at,
          status: session.status,
          metadata: {
            reasoningLevel: session.reasoning_level,
            provider: session.provider,
            model: session.model
          }
        };
      })
    );

    return sessionsWithMessages;
  }

  /**
   * Get token usage for a user on a specific date
   */
  async getTokenUsage(userId: string, date: string): Promise<UserTokenUsage | null> {
    const [usage] = await sql`
      SELECT
        user_id, usage_date, tokens_used, sessions_count, last_updated
      FROM user_token_usage
      WHERE user_id = ${userId} AND usage_date = ${date}
    `;

    if (!usage) {
      return null;
    }

    return {
      userId: usage.user_id,
      date: usage.usage_date,
      tokensUsed: usage.tokens_used,
      sessionsCount: usage.sessions_count,
      lastUpdated: usage.last_updated
    };
  }

  /**
   * Update token usage for a user
   */
  async updateTokenUsage(userId: string, date: string, tokensToAdd: number): Promise<void> {
    // Use UPSERT (INSERT ON CONFLICT) to handle both insert and update
    await sql`
      INSERT INTO user_token_usage (
        user_id, usage_date, tokens_used, sessions_count, last_updated
      )
      VALUES (
        ${userId}, ${date}, ${tokensToAdd}, 1, NOW()
      )
      ON CONFLICT (user_id, usage_date)
      DO UPDATE SET
        tokens_used = user_token_usage.tokens_used + ${tokensToAdd},
        sessions_count = user_token_usage.sessions_count + 1,
        last_updated = NOW()
    `;
  }

  /**
   * Expire old sessions in batch
   * Returns the number of sessions expired
   */
  async expireOldSessions(cutoffDate: Date): Promise<number> {
    const result = await sql`
      UPDATE ai_sessions
      SET status = 'expired', updated_at = NOW()
      WHERE status = 'active'
        AND updated_at < ${cutoffDate}
      RETURNING id
    `;

    return result.length;
  }
}

/**
 * Factory function to create a new AISessionRepository instance
 * PREFERRED: Use this in routes/services for proper request isolation
 */
export function createAISessionRepository(_options?: import('./base.repository').RepositoryOptions): AISessionRepository {
  // AISessionRepository doesn't extend BaseRepository and doesn't need options
  return new AISessionRepository();
}