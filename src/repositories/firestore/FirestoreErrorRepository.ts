/**
 * Firestore implementation of ErrorRepository.
 * Tracks application errors
 * - Error logging and storage
 * - Operation retry management
 */

import { FirestoreRepository } from './base/FirestoreRepository';
import { ErrorRepository, ErrorRecord } from '../interfaces/ErrorRepository';
import {
  Firestore,
  getDocs,
  writeBatch,
  Query,
  QuerySnapshot,
} from 'firebase/firestore';
import { BehaviorSubject } from 'rxjs';
import { DateUtils } from '@/utils/DateUtils';
import { removeUndefined } from '@/utils/ObjectUtils';

export class FirestoreErrorRepository
  extends FirestoreRepository<ErrorRecord>
  implements ErrorRepository
{
  private userId?: string;
  private errorsSubject = new BehaviorSubject<ErrorRecord[]>([]);
  private unsubscribeErrors?: () => void;

  constructor(protected readonly firestore: Firestore) {
    super(firestore);
  }

  initialize(): void {
    this.userId = '';
    this.errorsSubject.next([]);
  }

  protected getCollectionPath(): string {
    if (!this.userId) {
      throw new Error('User ID not set. Call setUserId first.');
    }
    return `users/${this.userId}/errors`;
  }

  async setUserId(userId: string | null): Promise<void> {
    this.initialize();
    if (userId) {
      this.userId = userId;
    }
  }

  /**
   * Logs a new error with context
   */
  async logError(
    error: Error,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    context: { operation: string; entity: string; data?: any },
  ): Promise<void> {
    if (!this.userId) {
      throw new Error('User ID not set. Call setUserId first.');
    }

    const errorRecord: ErrorRecord = {
      id: this.generateId(),
      userId: this.userId,
      timestamp: DateUtils.getServerTimestamp(),
      error: {
        code: error.name,
        message: error.message,
        stack: error.stack,
      },
      context,
      retryCount: 0,
    };

    removeUndefined(errorRecord);
    await this.create(errorRecord);
  }

  /**
   * Marks an error for retry
   */
  async retryOperation(errorId: string): Promise<void> {
    if (!this.userId) {
      throw new Error('User ID not set. Call setUserId first.');
    }

    const error = await this.getById(errorId);
    if (!error) return;

    const batch = writeBatch(this.firestore);
    error.retryCount++;
    await this.update(error, batch);
    await batch.commit();
  }

  /**
   * Gets documents from a query
   */
  protected async getDocs(q: Query): Promise<QuerySnapshot> {
    return await getDocs(q);
  }

  /**
   * Serializes an error record for storage
   */
  protected override serialize(error: ErrorRecord): Record<string, unknown> {
    const data = super.serialize(error);
    return data;
  }

  /**
   * Cleans up resources
   */
  override dispose(): void {
    this.unsubscribeErrors?.();
    this.errorsSubject.complete();
    super.dispose();
  }
}
