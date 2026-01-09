/**
 * Onboarding Analytics Service
 *
 * Provides a simple interface for tracking user behavior events throughout the app.
 * Uses fire-and-forget pattern to ensure analytics never blocks user experience.
 *
 * Usage:
 *   OnboardingAnalytics.trackPageView('/budgets');
 *   OnboardingAnalytics.trackAction('budget_created', { budgetId: '...' });
 *   OnboardingAnalytics.trackOnboardingStep('account_added');
 */

import { v4 as uuidv4 } from 'uuid';
import {
  trackOnboardingEvent,
  trackOnboardingEventsBatch,
  type OnboardingEvent,
} from '@/api/onboarding.api';

// ====================================================================
// SESSION MANAGEMENT
// ====================================================================

const SESSION_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes

class SessionManager {
  private sessionId: string;
  private lastActivity: number;

  constructor() {
    this.sessionId = uuidv4();
    this.lastActivity = Date.now();
  }

  getSessionId(): string {
    const now = Date.now();
    if (now - this.lastActivity > SESSION_TIMEOUT_MS) {
      // Session expired, create new one
      this.sessionId = uuidv4();
    }
    this.lastActivity = now;
    return this.sessionId;
  }

  resetSession(): void {
    this.sessionId = uuidv4();
    this.lastActivity = Date.now();
  }
}

const sessionManager = new SessionManager();

// ====================================================================
// EVENT BUFFER (for batching)
// ====================================================================

const eventBuffer: OnboardingEvent[] = [];
let flushTimeout: ReturnType<typeof setTimeout> | null = null;
const FLUSH_INTERVAL_MS = 5000; // Flush every 5 seconds
const MAX_BUFFER_SIZE = 10;

function scheduleFlush(): void {
  if (flushTimeout) return;

  flushTimeout = setTimeout(async () => {
    flushTimeout = null;
    if (eventBuffer.length > 0) {
      const events = [...eventBuffer];
      eventBuffer.length = 0;
      await trackOnboardingEventsBatch(events);
    }
  }, FLUSH_INTERVAL_MS);
}

function addToBuffer(event: OnboardingEvent): void {
  event.sessionId = sessionManager.getSessionId();
  eventBuffer.push(event);

  if (eventBuffer.length >= MAX_BUFFER_SIZE) {
    // Flush immediately when buffer is full
    if (flushTimeout) {
      clearTimeout(flushTimeout);
      flushTimeout = null;
    }
    const events = [...eventBuffer];
    eventBuffer.length = 0;
    trackOnboardingEventsBatch(events);
  } else {
    scheduleFlush();
  }
}

// ====================================================================
// PUBLIC API
// ====================================================================

export const OnboardingAnalytics = {
  /**
   * Track a page view
   */
  trackPageView(pagePath: string, metadata?: Record<string, unknown>): void {
    addToBuffer({
      eventType: 'page_view',
      eventCategory: 'engagement',
      pagePath,
      metadata,
    });
  },

  /**
   * Track a user action
   */
  trackAction(
    action: string,
    metadata?: Record<string, unknown>,
    category: OnboardingEvent['eventCategory'] = 'engagement'
  ): void {
    addToBuffer({
      eventType: action,
      eventCategory: category,
      metadata,
    });
  },

  /**
   * Track an onboarding step completion
   * These are sent immediately (not buffered) to ensure accurate funnel tracking
   */
  trackOnboardingStep(
    step:
      | 'signup_complete'
      | 'welcome_completed'
      | 'budget_created'
      | 'account_added'
      | 'category_added'
      | 'item_added'
      | 'planner_viewed',
    metadata?: Record<string, unknown>
  ): void {
    // Send immediately for critical onboarding events
    trackOnboardingEvent({
      eventType: step,
      eventCategory: 'onboarding',
      sessionId: sessionManager.getSessionId(),
      metadata,
    });
  },

  /**
   * Track a feature usage event
   */
  trackFeatureUsage(
    feature: string,
    metadata?: Record<string, unknown>
  ): void {
    addToBuffer({
      eventType: feature,
      eventCategory: 'feature_usage',
      metadata,
    });
  },

  /**
   * Track a retention-related event (return visit, subscription change, etc.)
   */
  trackRetention(
    event: string,
    metadata?: Record<string, unknown>
  ): void {
    addToBuffer({
      eventType: event,
      eventCategory: 'retention',
      metadata,
    });
  },

  /**
   * Reset the session (call on logout)
   */
  resetSession(): void {
    sessionManager.resetSession();
    // Flush any pending events before reset
    if (eventBuffer.length > 0) {
      const events = [...eventBuffer];
      eventBuffer.length = 0;
      trackOnboardingEventsBatch(events);
    }
  },

  /**
   * Flush all buffered events immediately
   */
  async flush(): Promise<void> {
    if (flushTimeout) {
      clearTimeout(flushTimeout);
      flushTimeout = null;
    }
    if (eventBuffer.length > 0) {
      const events = [...eventBuffer];
      eventBuffer.length = 0;
      await trackOnboardingEventsBatch(events);
    }
  },
};
