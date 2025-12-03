/**
 * ApiErrorRepository - API-based implementation of ErrorRepository
 * Sends frontend errors to backend for logging and monitoring.
 */

import { ErrorRepository, ErrorRecord } from './ErrorRepository';
import { auth } from '@/core/config/firebase-config';
import { buildApiUrl } from '@/config/api';
import type { FrontendError } from '@my-eb-app/shared/schemas';

export class ApiErrorRepository implements ErrorRepository {
  private userId: string | null = null;

  setUserId(userId: string | null): void {
    this.userId = userId;
  }

  async logError(
    error: Error,
    context: { operation: string; entity: string; data?: any },
  ): Promise<void> {
    const errorRecord: ErrorRecord = {
      id: this.generateId(),
      userId: this.userId || 'unknown',
      date: new Date(),
      error: {
        code: error.name,
        message: error.message,
        stack: error.stack,
      },
      context,
      retryCount: 0,
    };

    // Log to console for development
    console.error('[Error]', errorRecord);

    // Send to backend (don't await - fire and forget to avoid blocking)
    this.sendToBackend(error, context).catch((sendError) => {
      // If sending fails, just log it - don't throw or block user
      console.warn('[ApiErrorRepository] Failed to send error to backend:', sendError);
    });
  }

  /**
   * Send error to backend API
   * This is fire-and-forget to avoid blocking the user
   */
  private async sendToBackend(
    error: Error,
    _context: { operation: string; entity: string; data?: any },
  ): Promise<void> {
    try {
      // Get auth token (required for API)
      const user = auth.currentUser;
      if (!user) {
        console.warn('[ApiErrorRepository] No authenticated user - skipping backend logging');
        return;
      }

      const token = await user.getIdToken();

      // Get app version from package.json if available
      const appVersion = import.meta.env.VITE_APP_VERSION || 'unknown';

      // Build error payload matching backend schema
      const errorPayload: FrontendError = {
        error_name: error.name,
        error_message: error.message,
        error_stack: error.stack || null,
        component_stack: (error as any).componentStack || null,
        url: window.location.href,
        user_agent: navigator.userAgent,
        app_version: appVersion,
      };

      // Send to backend
      const response = await fetch(buildApiUrl('/api/errors'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(errorPayload),
      });

      if (!response.ok) {
        throw new Error(`Failed to log error: ${response.status} ${response.statusText}`);
      }

      console.log('[ApiErrorRepository] Error logged to backend successfully');
    } catch (sendError) {
      // Don't throw - just log and continue
      console.error('[ApiErrorRepository] Error sending to backend:', sendError);
    }
  }

  async retryOperation(errorId: string): Promise<void> {
    console.log('[Error] Retry requested for:', errorId);
    // TODO: Implement retry tracking when backend service available
  }

  // ============= REPOSITORY INTERFACE METHODS =============

  generateId(): string {
    const timestamp = Date.now().toString(36);
    const randomStr = Math.random().toString(36).substring(2, 9);
    return `${timestamp}_${randomStr}`;
  }

  async getAll(): Promise<ErrorRecord[]> {
    // Not implemented - errors are logged, not retrieved
    return [];
  }

  async getById(_id: string): Promise<ErrorRecord | null> {
    // Not implemented
    return null;
  }

  async create(_item: ErrorRecord): Promise<void> {
    // Use logError instead - errors are sent via sendToBackend
  }

  async update(_item: Partial<ErrorRecord> & { id: string }): Promise<void> {
    // Not implemented
  }

  async delete(_id: string): Promise<void> {
    // Not implemented
  }

  dispose(): void {
    // Nothing to dispose
  }
}