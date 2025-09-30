/**
 * ApiErrorRepository - API-based implementation of ErrorRepository
 * For now, errors are logged to console. Can be extended to send to backend monitoring service.
 */

import { ErrorRepository, ErrorRecord } from './ErrorRepository';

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

    // TODO: Send to backend monitoring service when available
    // await this.request('POST', '/api/errors', errorRecord);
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

  async getById(id: string): Promise<ErrorRecord | null> {
    // Not implemented
    return null;
  }

  async create(item: ErrorRecord): Promise<void> {
    // Use logError instead
    console.error('[Error] Record:', item);
  }

  async update(item: Partial<ErrorRecord> & { id: string }): Promise<void> {
    // Not implemented
  }

  async delete(id: string): Promise<void> {
    // Not implemented
  }

  dispose(): void {
    // Nothing to dispose
  }
}