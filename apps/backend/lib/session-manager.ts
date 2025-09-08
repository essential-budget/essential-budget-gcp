import { adminDb } from './firebase-admin';
import type { AIMessage } from './ai-providers';

const DAILY_TOKEN_LIMIT = 100000;
const SESSION_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes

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

export interface UserTokenUsage {
  userId: string;
  date: string;
  tokensUsed: number;
  sessionsCount: number;
  lastUpdated: Date;
}

class SessionManager {
  private sessionsCollection = 'ai-sessions';
  private tokenUsageCollection = 'user-token-usage';

  async createSession(userId: string): Promise<AISession> {
    const sessionRef = adminDb.collection(this.sessionsCollection).doc();
    const now = new Date();
    
    const session: AISession = {
      id: sessionRef.id,
      userId,
      messages: [],
      tokensUsed: 0,
      createdAt: now,
      updatedAt: now,
      status: 'active'
    };
    
    await sessionRef.set({
      ...session,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString()
    });
    
    return session;
  }

  async getSession(sessionId: string, userId: string): Promise<AISession | null> {
    const sessionDoc = await adminDb
      .collection(this.sessionsCollection)
      .doc(sessionId)
      .get();
    
    if (!sessionDoc.exists) {
      return null;
    }
    
    const data = sessionDoc.data()!;
    
    if (data.userId !== userId) {
      throw new Error('Unauthorized access to session');
    }
    
    const session: AISession = {
      id: sessionDoc.id,
      userId: data.userId,
      messages: data.messages || [],
      tokensUsed: data.tokensUsed || 0,
      createdAt: new Date(data.createdAt),
      updatedAt: new Date(data.updatedAt),
      status: data.status,
      metadata: data.metadata
    };
    
    const sessionAge = Date.now() - session.updatedAt.getTime();
    if (session.status === 'active' && sessionAge > SESSION_TIMEOUT_MS) {
      session.status = 'expired';
      await this.updateSessionStatus(sessionId, 'expired');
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
    
    const now = new Date();
    const updates: any = {
      messages: [...session.messages, message],
      updatedAt: now.toISOString()
    };
    
    if (tokensUsed) {
      updates.tokensUsed = (session.tokensUsed || 0) + tokensUsed;
    }
    
    await adminDb
      .collection(this.sessionsCollection)
      .doc(sessionId)
      .update(updates);
    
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
    
    await adminDb
      .collection(this.sessionsCollection)
      .doc(sessionId)
      .update({
        metadata,
        updatedAt: new Date().toISOString()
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
    await adminDb
      .collection(this.sessionsCollection)
      .doc(sessionId)
      .update({
        status,
        updatedAt: new Date().toISOString()
      });
  }

  async checkTokenLimit(userId: string): Promise<{ allowed: boolean; remaining: number; used: number }> {
    const today = new Date().toISOString().split('T')[0];
    const usageDoc = await adminDb
      .collection(this.tokenUsageCollection)
      .doc(`${userId}_${today}`)
      .get();
    
    const used = usageDoc.exists ? (usageDoc.data()?.tokensUsed || 0) : 0;
    const remaining = DAILY_TOKEN_LIMIT - used;
    
    return {
      allowed: remaining > 0,
      remaining: Math.max(0, remaining),
      used
    };
  }

  private async updateTokenUsage(userId: string, tokensToAdd: number): Promise<void> {
    const today = new Date().toISOString().split('T')[0];
    const docId = `${userId}_${today}`;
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
        date: today,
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

  async getUserSessions(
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
    
    return snapshot.docs.map((doc: any) => {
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

  async cleanupExpiredSessions(): Promise<number> {
    const cutoffTime = new Date(Date.now() - SESSION_TIMEOUT_MS);
    
    const snapshot = await adminDb
      .collection(this.sessionsCollection)
      .where('status', '==', 'active')
      .where('updatedAt', '<', cutoffTime.toISOString())
      .limit(100)
      .get();
    
    const batch = adminDb.batch();
    
    snapshot.docs.forEach((doc: any) => {
      batch.update(doc.ref, {
        status: 'expired',
        updatedAt: new Date().toISOString()
      });
    });
    
    await batch.commit();
    
    return snapshot.size;
  }
}

export const sessionManager = new SessionManager();