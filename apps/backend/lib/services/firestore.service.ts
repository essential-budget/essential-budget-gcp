/**
 * Firestore Service (Backend-Only Operations)
 * 
 * IMPORTANT: This service ONLY implements what the backend actually needs.
 * - AI session management ✅
 * - Token usage tracking ✅
 * 
 * What this does NOT include (stays client-side):
 * - Budget operations ❌
 * - Profile operations ❌
 * - Settings/preferences ❌
 * 
 * Following separation of concerns - this service has ONE responsibility:
 * Managing AI sessions and token usage in Firestore.
 */

import { adminDb } from '../firebase-admin';
import type { AIMessage } from '../ai-providers';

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

class FirestoreService {
  private readonly sessionsCollection = 'ai-sessions';
  private readonly tokenUsageCollection = 'user-token-usage';

  // ============================================
  // AI SESSION OPERATIONS
  // ============================================

  /**
   * Create a new AI session
   */
  async createAISession(data: AISessionData): Promise<AISession> {
    const sessionRef = adminDb.collection(this.sessionsCollection).doc();
    const now = new Date();
    
    const session: AISession = {
      id: sessionRef.id,
      userId: data.userId,
      messages: data.messages || [],
      tokensUsed: data.tokensUsed || 0,
      createdAt: now,
      updatedAt: now,
      status: 'active',
      metadata: data.metadata
    };
    
    await sessionRef.set({
      ...session,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString()
    });
    
    return session;
  }

  /**
   * Get an AI session by ID
   * Includes user verification for security
   */
  async getAISession(sessionId: string, userId: string): Promise<AISession | null> {
    const sessionDoc = await adminDb
      .collection(this.sessionsCollection)
      .doc(sessionId)
      .get();
    
    if (!sessionDoc.exists) {
      return null;
    }
    
    const data = sessionDoc.data()!;
    
    // Security: Verify user owns this session
    if (data.userId !== userId) {
      throw new Error('Unauthorized access to session');
    }
    
    return {
      id: sessionDoc.id,
      userId: data.userId,
      messages: data.messages || [],
      tokensUsed: data.tokensUsed || 0,
      createdAt: new Date(data.createdAt),
      updatedAt: new Date(data.updatedAt),
      status: data.status,
      metadata: data.metadata
    };
  }

  /**
   * Update an AI session
   */
  async updateAISession(sessionId: string, updates: Partial<AISession>): Promise<void> {
    const updateData: Record<string, unknown> = {
      ...updates,
      updatedAt: new Date().toISOString()
    };
    
    // Convert Date objects to ISO strings
    if (updates.createdAt) {
      updateData.createdAt = updates.createdAt.toISOString();
    }
    
    await adminDb
      .collection(this.sessionsCollection)
      .doc(sessionId)
      .update(updateData);
  }

  /**
   * List user's AI sessions
   */
  async listUserSessions(
    userId: string, 
    limit: number = 10,
    status?: AISession['status']
  ): Promise<AISession[]> {
    let query = adminDb
      .collection(this.sessionsCollection)
      .where('userId', '==', userId)
      .orderBy('createdAt', 'desc')
      .limit(limit);
    
    if (status) {
      query = query.where('status', '==', status);
    }
    
    const snapshot = await query.get();
    
    return snapshot.docs.map(doc => {
      const data = doc.data();
      return {
        id: doc.id,
        userId: data.userId,
        messages: data.messages || [],
        tokensUsed: data.tokensUsed || 0,
        createdAt: new Date(data.createdAt),
        updatedAt: new Date(data.updatedAt),
        status: data.status,
        metadata: data.metadata
      };
    });
  }

  // ============================================
  // TOKEN USAGE TRACKING
  // ============================================

  /**
   * Get token usage for a user on a specific date
   */
  async getTokenUsage(userId: string, date: string): Promise<UserTokenUsage | null> {
    const docId = `${userId}_${date}`;
    const usageDoc = await adminDb
      .collection(this.tokenUsageCollection)
      .doc(docId)
      .get();
    
    if (!usageDoc.exists) {
      return null;
    }
    
    const data = usageDoc.data()!;
    return {
      userId: data.userId,
      date: data.date,
      tokensUsed: data.tokensUsed || 0,
      sessionsCount: data.sessionsCount || 0,
      lastUpdated: new Date(data.lastUpdated)
    };
  }

  /**
   * Update token usage for a user
   */
  async updateTokenUsage(userId: string, date: string, tokensToAdd: number): Promise<void> {
    const docId = `${userId}_${date}`;
    const usageRef = adminDb.collection(this.tokenUsageCollection).doc(docId);
    
    const doc = await usageRef.get();
    
    if (doc.exists) {
      const currentUsage = doc.data()!;
      await usageRef.update({
        tokensUsed: (currentUsage.tokensUsed || 0) + tokensToAdd,
        sessionsCount: (currentUsage.sessionsCount || 0) + 1,
        lastUpdated: new Date().toISOString()
      });
    } else {
      const usage: UserTokenUsage = {
        userId,
        date,
        tokensUsed: tokensToAdd,
        sessionsCount: 1,
        lastUpdated: new Date()
      };
      
      await usageRef.set({
        ...usage,
        lastUpdated: usage.lastUpdated.toISOString()
      });
    }
  }

  // ============================================
  // BATCH OPERATIONS
  // ============================================

  /**
   * Expire old sessions in batch
   * Returns the number of sessions expired
   */
  async expireOldSessions(cutoffDate: Date): Promise<number> {
    const snapshot = await adminDb
      .collection(this.sessionsCollection)
      .where('status', '==', 'active')
      .where('updatedAt', '<', cutoffDate.toISOString())
      .limit(100)
      .get();
    
    if (snapshot.empty) {
      return 0;
    }
    
    const batch = adminDb.batch();
    
    snapshot.docs.forEach(doc => {
      batch.update(doc.ref, {
        status: 'expired',
        updatedAt: new Date().toISOString()
      });
    });
    
    await batch.commit();
    
    return snapshot.size;
  }
}

// Export singleton instance
export const firestoreService = new FirestoreService();