// Legal Compliance Feature Types

export interface ConsentRecord {
  userId: string;
  termsAccepted: boolean;
  termsVersion: string;
  termsAcceptedAt: number;
  privacyAccepted: boolean;
  privacyVersion: string;
  privacyAcceptedAt: number;
  isOver18: boolean;
  ageVerifiedAt: number;
  ipAddress?: string;
  bankUploadConsent?: boolean;
  bankUploadConsentAt?: number;
  aiFeatureConsent?: boolean;
  aiFeatureConsentAt?: number;
  createdAt: number;
  updatedAt: number;
}

export interface AuditEvent {
  userId: string;
  action: string;
  timestamp: number;
  metadata?: Record<string, any>;
  ipAddress?: string;
  userAgent?: string;
  success?: boolean;
  errorMessage?: string;
}

export interface RateLimitRecord {
  userId: string;
  action: string;
  attempts: number[];
  date: string;
  updatedAt: number;
}

export interface UserSubscription {
  isPremium: boolean;
  subscriptionStatus: 'active' | 'cancelled' | 'expired' | 'trial' | null;
  trialEndsAt?: number;
  subscriptionEndsAt?: number;
  features?: string[];
}

export interface RetentionPolicy {
  collectionName: string;
  retentionPeriod: number | null;
  timestampField: string;
  description: string;
}

// Re-export enums from services
export { AuditAction } from './services/AuditLogger';
export { PremiumFeature, FreeFeature } from './services/FeatureGate';
