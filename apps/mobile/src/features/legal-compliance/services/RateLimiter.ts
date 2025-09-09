import { db as firestore } from '@/core/config/firebase-config';
import { doc, setDoc, getDoc, updateDoc } from 'firebase/firestore';

interface RateLimitRecord {
  userId: string;
  action: string;
  attempts: number[];
  date: string;
  updatedAt: number;
}

interface RateLimitConfig {
  bankUpload: number;
  aiChat: number;
  statementAnalysis: number;
  budgetCreation: number;
  export: number;
}

class RateLimiterService {
  private attempts = new Map<string, number[]>();
  private readonly COLLECTION = 'rate_limits';
  
  // Daily limits for different actions
  private readonly limits: RateLimitConfig = {
    bankUpload: 5,
    aiChat: 100,
    statementAnalysis: 10,
    budgetCreation: 20,
    export: 10
  };

  /**
   * Check if an action can be attempted based on rate limits
   * @param userId User ID
   * @param action Action to check (e.g., 'bank_upload', 'ai_chat')
   * @param customLimit Optional custom limit, otherwise uses default
   * @returns true if action is allowed, false if rate limited
   */
  async canAttempt(userId: string, action: string, customLimit?: number): Promise<boolean> {
    const limit = customLimit || this.getLimitForAction(action);
    const today = new Date().toDateString();
    const key = `${userId}:${action}:${today}`;
    const now = Date.now();

    // Try to get from Firestore first (for persistence across sessions)
    try {
      const docRef = doc(firestore, this.COLLECTION, key);
      const docSnap = await getDoc(docRef);
      
      let attempts: number[] = [];
      
      if (docSnap.exists()) {
        const data = docSnap.data() as RateLimitRecord;
        attempts = data.attempts || [];
      }
      
      // Remove attempts older than 24 hours
      const validAttempts = attempts.filter((time) => now - time < 86400000);
      
      if (validAttempts.length >= limit) {
        return false;
      }
      
      // Add new attempt
      validAttempts.push(now);
      
      // Update Firestore
      await setDoc(docRef, {
        userId,
        action,
        attempts: validAttempts,
        date: today,
        updatedAt: now
      });
      
      // Also update local cache
      this.attempts.set(key, validAttempts);
      
      return true;
    } catch (error) {
      console.error('Error checking rate limit:', error);
      // Fall back to local check
      return this.canAttemptLocal(userId, action, limit);
    }
  }

  /**
   * Local fallback for rate limiting (in case Firestore is unavailable)
   */
  private canAttemptLocal(userId: string, action: string, limit: number): boolean {
    const today = new Date().toDateString();
    const key = `${userId}:${action}:${today}`;
    const now = Date.now();
    const attempts = this.attempts.get(key) || [];

    // Remove attempts older than 24 hours
    const validAttempts = attempts.filter((time) => now - time < 86400000);

    if (validAttempts.length >= limit) {
      return false;
    }

    validAttempts.push(now);
    this.attempts.set(key, validAttempts);
    return true;
  }

  /**
   * Get the remaining attempts for a specific action
   */
  async getRemainingAttempts(userId: string, action: string): Promise<number> {
    const limit = this.getLimitForAction(action);
    const today = new Date().toDateString();
    const key = `${userId}:${action}:${today}`;
    const now = Date.now();

    try {
      const docRef = doc(firestore, this.COLLECTION, key);
      const docSnap = await getDoc(docRef);
      
      if (docSnap.exists()) {
        const data = docSnap.data() as RateLimitRecord;
        const attempts = data.attempts || [];
        const validAttempts = attempts.filter((time) => now - time < 86400000);
        return Math.max(0, limit - validAttempts.length);
      }
      
      return limit;
    } catch (error) {
      console.error('Error getting remaining attempts:', error);
      // Fall back to local
      const attempts = this.attempts.get(key) || [];
      const validAttempts = attempts.filter((time) => now - time < 86400000);
      return Math.max(0, limit - validAttempts.length);
    }
  }

  /**
   * Reset rate limit for a specific user and action (admin use)
   */
  async resetLimit(userId: string, action: string): Promise<void> {
    const today = new Date().toDateString();
    const key = `${userId}:${action}:${today}`;
    
    try {
      const docRef = doc(firestore, this.COLLECTION, key);
      await setDoc(docRef, {
        userId,
        action,
        attempts: [],
        date: today,
        updatedAt: Date.now()
      });
      
      this.attempts.delete(key);
    } catch (error) {
      console.error('Error resetting rate limit:', error);
    }
  }

  /**
   * Get limit for a specific action
   */
  private getLimitForAction(action: string): number {
    const actionKey = action.replace(/_/g, '') as keyof RateLimitConfig;
    return this.limits[actionKey] || 10; // Default to 10 if action not found
  }

  /**
   * Check if user is rate limited and return a user-friendly message
   */
  async checkAndGetMessage(userId: string, action: string): Promise<{ allowed: boolean; message?: string }> {
    const canProceed = await this.canAttempt(userId, action);
    
    if (!canProceed) {
      const remaining = await this.getRemainingAttempts(userId, action);
      const resetTime = this.getResetTime();
      
      return {
        allowed: false,
        message: `Daily limit reached for this action. You have ${remaining} attempts remaining. Limits reset at ${resetTime}.`
      };
    }
    
    return { allowed: true };
  }

  /**
   * Get the time when rate limits reset (midnight local time)
   */
  private getResetTime(): string {
    const now = new Date();
    const tomorrow = new Date(now);
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(0, 0, 0, 0);
    
    const hours = tomorrow.getHours();
    const minutes = tomorrow.getMinutes();
    const ampm = hours >= 12 ? 'PM' : 'AM';
    const displayHours = hours % 12 || 12;
    
    return `${displayHours}:${minutes.toString().padStart(2, '0')} ${ampm}`;
  }
}

export const rateLimiter = new RateLimiterService();