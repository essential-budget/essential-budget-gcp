/**
 * Receipt insights telemetry (Plan 2 section 3.5).
 *
 * Personal analytics are free now (decision 10), so the locked-card conversion
 * events are gone; what remains tracks engagement: who views the dashboard
 * (by tier), which products they drill into, and recap opens/shares (the viral
 * surface). Fire-and-forget through the existing analytics buffer (never
 * throws).
 */

import { OnboardingAnalytics } from '@/services/onboarding-analytics.service';

export const InsightsTelemetry = {
  /** A product detail page was opened (drill-through from a card). */
  productOpen(source: string): void {
    OnboardingAnalytics.trackAction('receipt_insight_product_open', { source });
  },
  /** The dashboard was viewed (once per mount); tier is the viewing signal. */
  dashboardView(tier: string, hasReceipts: boolean): void {
    OnboardingAnalytics.trackAction('receipt_insight_dashboard_view', {
      tier,
      hasReceipts,
    });
  },
  /** A recap deck was opened (Year or Month in Receipts). */
  recapOpen(period: string, tier: string): void {
    OnboardingAnalytics.trackAction('receipt_recap_open', { period, tier });
  },
  /** A recap was shared (or saved as a fallback). `outcome` is the share result. */
  recapShare(period: string, outcome: string): void {
    OnboardingAnalytics.trackAction('receipt_recap_share', { period, outcome });
  },
  /** The Shared Receipts panel rendered (Plan 2.5). `state` is which gate state
   * showed: 'optin' | 'relock' | 'comparison' | 'buildarea'. */
  communityView(state: string): void {
    OnboardingAnalytics.trackAction('receipt_community_view', { state });
  },
  /** The "build your area" recruiting CTA was shown (suppressed-area surface). */
  buildAreaImpression(): void {
    OnboardingAnalytics.trackAction('receipt_build_area_impression', {});
  },
  /** The "build your area" share CTA was tapped. `outcome` is the share result. */
  buildAreaShare(outcome: string): void {
    OnboardingAnalytics.trackAction('receipt_build_area_share', { outcome });
  },
};
