/**
 * UGCConsentApiService - Handles UGC (User Generated Content) consent API operations
 *
 * Used for Google Play UGC compliance - users must accept community content
 * disclaimer before viewing public budgets, shared budgets, themes, or icons.
 */

import { ApiClient } from '../ApiClient';
import { BehaviorSubject } from 'rxjs';

interface UGCConsentStatusResponse {
  hasAccepted: boolean;
}

interface UGCConsentAcceptResponse {
  success: boolean;
  message: string;
}

export type UGCConsentStatus =
  | 'unknown'
  | 'checking'
  | 'accepted'
  | 'required'
  | 'error';

export class UGCConsentApiService {
  private static instance: UGCConsentApiService;
  private apiClient = ApiClient.getInstance();
  private currentFirebaseUid: string | null = null;
  private userGeneration = 0;
  private statusSubject = new BehaviorSubject<UGCConsentStatus>('unknown');
  private checkInFlight: {
    generation: number;
    promise: Promise<boolean>;
  } | null = null;

  readonly status$ = this.statusSubject.asObservable();

  private constructor() {}

  static getInstance(): UGCConsentApiService {
    if (!UGCConsentApiService.instance) {
      UGCConsentApiService.instance = new UGCConsentApiService();
    }
    return UGCConsentApiService.instance;
  }

  get status(): UGCConsentStatus {
    return this.statusSubject.value;
  }

  setUser(firebaseUid: string | null): void {
    if (this.currentFirebaseUid === firebaseUid) return;
    this.currentFirebaseUid = firebaseUid;
    this.userGeneration += 1;
    this.checkInFlight = null;
    this.statusSubject.next('unknown');
  }

  hydrate(firebaseUid: string, hasAccepted: boolean | undefined): void {
    this.setUser(firebaseUid);
    if (hasAccepted === undefined) return;
    this.statusSubject.next(hasAccepted ? 'accepted' : 'required');
  }

  /**
   * Check if user has accepted UGC consent
   */
  async checkConsent(): Promise<boolean> {
    if (this.status === 'accepted') return true;
    if (this.status === 'required') return false;
    const generation = this.userGeneration;
    if (this.checkInFlight?.generation === generation) {
      return this.checkInFlight.promise;
    }

    this.statusSubject.next('checking');
    const request = this.loadConsentStatus(generation);
    this.checkInFlight = { generation, promise: request };
    try {
      return await request;
    } finally {
      if (this.checkInFlight?.promise === request) {
        this.checkInFlight = null;
      }
    }
  }

  private async loadConsentStatus(generation: number): Promise<boolean> {
    try {
      const response = await this.apiClient.request<UGCConsentStatusResponse>(
        'GET',
        '/api/users/ugc-consent',
        undefined,
        { timeoutMs: 8000, maxRetries: 1 },
      );
      if (this.userGeneration === generation) {
        this.statusSubject.next(response.hasAccepted ? 'accepted' : 'required');
      }
      return response.hasAccepted;
    } catch (error) {
      if (this.userGeneration === generation) {
        this.statusSubject.next('error');
      }
      throw error;
    }
  }

  /**
   * Record user's acceptance of UGC consent
   */
  async acceptConsent(): Promise<void> {
    const generation = this.userGeneration;
    await this.apiClient.request<UGCConsentAcceptResponse>(
      'POST',
      '/api/users/ugc-consent',
    );
    if (this.userGeneration === generation) {
      this.statusSubject.next('accepted');
    }
  }
}

// Export singleton instance
export const ugcConsentApi = UGCConsentApiService.getInstance();
