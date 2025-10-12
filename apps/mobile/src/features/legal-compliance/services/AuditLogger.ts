import { auth } from '@/core/config/firebase-config';
import { buildApiUrl } from '@/config/api';

export interface AuditEvent {
  userId: string;
  action: string;
  timestamp: number;
  metadata?: Record<string, any>; // Never include actual data
  ipAddress?: string;
  userAgent?: string;
  success?: boolean;
  errorMessage?: string;
}

export interface AuditLogEntry {
  id?: string;
  userId: string;
  action: string;
  timestamp: number;
  metadata?: Record<string, any>;
  ipAddress?: string;
  userAgent?: string;
  success?: boolean;
  errorMessage?: string;
}

// Audit action types
export enum AuditAction {
  // Authentication
  LOGIN_ATTEMPT = 'login_attempt',
  LOGIN_SUCCESS = 'login_success',
  LOGIN_FAILED = 'login_failed',
  LOGOUT = 'logout',
  
  // Consent
  CONSENT_TERMS_ACCEPTED = 'consent_terms_accepted',
  CONSENT_PRIVACY_ACCEPTED = 'consent_privacy_accepted',
  CONSENT_AGE_VERIFIED = 'consent_age_verified',
  CONSENT_BANK_UPLOAD = 'consent_bank_upload',
  CONSENT_AI_FEATURES = 'consent_ai_features',
  
  // Data operations
  BANK_UPLOAD_ATTEMPTED = 'bank_upload_attempted',
  BANK_UPLOAD_SUCCESS = 'bank_upload_success',
  BANK_UPLOAD_FAILED = 'bank_upload_failed',
  
  // AI operations
  AI_CHAT_INITIATED = 'ai_chat_initiated',
  AI_ANALYSIS_REQUESTED = 'ai_analysis_requested',
  AI_BUDGET_CREATED = 'ai_budget_created',
  
  // Budget operations
  BUDGET_CREATED = 'budget_created',
  BUDGET_UPDATED = 'budget_updated',
  BUDGET_DELETED = 'budget_deleted',
  
  // Export operations
  DATA_EXPORTED = 'data_exported',
  
  // Account operations
  ACCOUNT_UPDATED = 'account_updated',
  ACCOUNT_DELETED_REQUESTED = 'account_deleted_requested',
  
  // Security events
  RATE_LIMIT_EXCEEDED = 'rate_limit_exceeded',
  SUSPICIOUS_ACTIVITY = 'suspicious_activity',
  FILE_SIZE_EXCEEDED = 'file_size_exceeded'
}

class AuditLoggerService {
  private readonly COLLECTION = 'audit_logs';

  /**
   * Get user's timezone using browser API
   */
  private getUserTimezone(): string {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch {
      return 'UTC';
    }
  }

  /**
   * Log an audit event
   * IMPORTANT: Never include sensitive data like transaction amounts, account numbers, etc.
   */
  async log(event: AuditEvent): Promise<void> {
    try {
      // Sanitize the event to ensure no sensitive data is logged
      const sanitizedEvent = this.sanitizeEvent(event);

      const user = auth.currentUser;
      if (!user) {
        console.warn('[AUDIT] Cannot log event - user not authenticated');
        return;
      }

      const token = await user.getIdToken();
      const url = buildApiUrl('/api/legal/audit');

      await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
          'X-Timezone': this.getUserTimezone(),
        },
        body: JSON.stringify({
          action: sanitizedEvent.action,
          resource: 'user_action', // Generic resource
          details: `${sanitizedEvent.action}: ${JSON.stringify(sanitizedEvent.metadata || {})}`,
          metadata: sanitizedEvent.metadata,
        }),
      });

      // Also log to console in development
      if (import.meta.env.DEV) {
        console.log('[AUDIT]', sanitizedEvent.action, sanitizedEvent);
      }
    } catch (error) {
      console.error('Error logging audit event:', error);
      // Don't throw - audit logging should not break the app
    }
  }

  /**
   * Log a successful action
   */
  async logSuccess(userId: string, action: AuditAction, metadata?: Record<string, any>): Promise<void> {
    await this.log({
      userId,
      action,
      timestamp: Date.now(),
      success: true,
      metadata: this.sanitizeMetadata(metadata)
    });
  }

  /**
   * Log a failed action
   */
  async logFailure(userId: string, action: AuditAction, errorMessage: string, metadata?: Record<string, any>): Promise<void> {
    await this.log({
      userId,
      action,
      timestamp: Date.now(),
      success: false,
      errorMessage: this.sanitizeString(errorMessage),
      metadata: this.sanitizeMetadata(metadata)
    });
  }

  /**
   * Get user activity for compliance reporting
   */
  async getUserActivity(userId: string, days: number = 30): Promise<AuditLogEntry[]> {
    try {
      const user = auth.currentUser;
      if (!user) {
        return [];
      }

      const token = await user.getIdToken();
      const url = buildApiUrl(`/api/legal/audit?limit=100&offset=0`);

      const response = await fetch(url, {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
          'X-Timezone': this.getUserTimezone(),
        },
      });

      if (!response.ok) {
        throw new Error('Failed to fetch audit logs');
      }

      const data = await response.json();
      return data.logs || [];
    } catch (error) {
      console.error('Error getting user activity:', error);
      return [];
    }
  }

  /**
   * Get security events for monitoring
   */
  async getSecurityEvents(hours: number = 24): Promise<AuditLogEntry[]> {
    // Security events are now in the audit logs
    return await this.getUserActivity('current', Math.ceil(hours / 24));
  }

  /**
   * Sanitize event to remove sensitive data
   */
  private sanitizeEvent(event: AuditEvent): AuditEvent {
    return {
      userId: event.userId,
      action: event.action,
      timestamp: event.timestamp,
      success: event.success,
      errorMessage: event.errorMessage ? this.sanitizeString(event.errorMessage) : undefined,
      metadata: event.metadata ? this.sanitizeMetadata(event.metadata) : undefined,
      // Never log raw IP addresses - hash them if needed
      ipAddress: event.ipAddress ? this.hashString(event.ipAddress) : undefined,
      userAgent: event.userAgent ? this.sanitizeString(event.userAgent) : undefined
    };
  }

  /**
   * Sanitize metadata to remove sensitive information
   */
  private sanitizeMetadata(metadata?: Record<string, any>): Record<string, any> | undefined {
    if (!metadata) return undefined;
    
    const sanitized: Record<string, any> = {};
    const blockedKeys = [
      'password', 'token', 'secret', 'key', 'amount', 
      'balance', 'account', 'ssn', 'credit', 'card'
    ];
    
    for (const [key, value] of Object.entries(metadata)) {
      // Skip blocked keys
      if (blockedKeys.some(blocked => key.toLowerCase().includes(blocked))) {
        continue;
      }
      
      // Sanitize values
      if (typeof value === 'string') {
        sanitized[key] = this.sanitizeString(value);
      } else if (typeof value === 'number') {
        // Don't log specific amounts, just ranges
        if (key.toLowerCase().includes('amount') || key.toLowerCase().includes('balance')) {
          sanitized[key] = this.getAmountRange(value);
        } else {
          sanitized[key] = value;
        }
      } else if (typeof value === 'boolean') {
        sanitized[key] = value;
      }
      // Skip objects and arrays to avoid nested sensitive data
    }
    
    return sanitized;
  }

  /**
   * Sanitize string to remove potential sensitive data
   */
  private sanitizeString(str: string): string {
    // Remove potential credit card numbers (basic check)
    str = str.replace(/\b\d{4}[\s-]?\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g, '[REDACTED]');
    
    // Remove potential SSNs
    str = str.replace(/\b\d{3}-\d{2}-\d{4}\b/g, '[REDACTED]');
    
    // Truncate if too long
    if (str.length > 200) {
      str = `${str.substring(0, 197)}...`;
    }
    
    return str;
  }

  /**
   * Simple hash function for IP addresses
   */
  private hashString(str: string): string {
    // In production, use a proper hashing function
    return btoa(str).substring(0, 16);
  }

  /**
   * Convert amount to range for logging
   */
  private getAmountRange(amount: number): string {
    if (amount < 100) return '<100';
    if (amount < 1000) return '100-1000';
    if (amount < 10000) return '1000-10000';
    return '>10000';
  }
}

export const auditLogger = new AuditLoggerService();