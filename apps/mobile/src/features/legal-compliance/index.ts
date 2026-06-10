// Legal Compliance Feature Module

// Components
export { BankUploadConsent } from './components/BankUploadConsent';
export {
  AIDisclaimer,
  AIDisclaimerCompact,
  AIDisclaimerFull,
} from './components/AIDisclaimer';

// Services
export { ConsentManager } from './services/ConsentManager';
export { auditLogger, AuditAction } from './services/AuditLogger';
export { rateLimiter } from './services/RateLimiter';
// DataRetentionService removed - future roadmap feature
export {
  featureGate,
  PremiumFeature,
  FreeFeature,
} from './services/FeatureGate';

// Types
export type {
  ConsentRecord,
  AuditEvent,
  RateLimitRecord,
  UserSubscription,
  RetentionPolicy,
} from './types';
