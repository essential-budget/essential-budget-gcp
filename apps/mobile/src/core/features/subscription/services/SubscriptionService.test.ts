import { beforeEach, describe, expect, it, vi } from 'vitest';
import { firstValueFrom } from 'rxjs';

// Hoisted mocks for modules the service imports at load time.
const { mockOnAuthStateChanged, mockFetchWithAuth, mockSubscribe } = vi.hoisted(
  () => ({
    mockOnAuthStateChanged: vi.fn(),
    mockFetchWithAuth: vi.fn(),
    mockSubscribe: vi.fn(() => () => {}),
  }),
);

vi.mock('@/core/config/firebase-config', () => ({
  auth: {
    onAuthStateChanged: mockOnAuthStateChanged,
  },
}));

vi.mock('@/config/api', () => ({
  buildApiUrl: (path: string) => path,
}));

vi.mock('@/services/api/fetchWithAuth', () => ({
  fetchWithAuth: mockFetchWithAuth,
}));

vi.mock('@/services/DataSyncSSEService', () => ({
  dataSyncSSE: {
    subscribe: mockSubscribe,
  },
  isSubscriptionChangeEvent: () => false,
}));

vi.mock('@/services/EventAckService', () => ({
  eventAckService: {
    queueAck: vi.fn(),
  },
}));

// Import AFTER mocks are registered so the module picks them up.
import { subscriptionService } from './SubscriptionService';

// Cast helper: module exports a singleton, so we exercise that directly.
const getStatus = () =>
  firstValueFrom(subscriptionService.getSubscriptionStatus());

describe('subscriptionService', () => {
  beforeEach(() => {
    mockFetchWithAuth.mockReset();
  });

  it('hydrates subscription state from the bootstrap payload without fetching', async () => {
    // Guard: the constructor-level auth listener must not fire
    // /api/subscription/status. All paths go through hydrate or explicit
    // refresh now.
    subscriptionService.hydrateFromBootstrap({
      isPremium: true,
      subscriptionTier: 'premium',
      subscriptionStatus: 'active',
      subscriptionId: 'sub_abc',
      subscriptionPeriodEnd: '2099-01-01T00:00:00.000Z',
      cancelAtPeriodEnd: false,
      manualPremiumOverride: false,
    });

    const status = await getStatus();

    expect(mockFetchWithAuth).not.toHaveBeenCalled();
    expect(status).not.toBeNull();
    expect(status!.tier).toBe('premium');
    expect(status!.status).toBe('active');
    expect(status!.features.aiAssistant).toBe(true);
    expect(status!.currentPeriodEnd?.toISOString()).toBe(
      '2099-01-01T00:00:00.000Z',
    );
    expect(status!.billing?.nextBillingDate?.toISOString()).toBe(
      '2099-01-01T00:00:00.000Z',
    );
  });

  it('falls back to sensible defaults when bootstrap reports a free tier', async () => {
    subscriptionService.hydrateFromBootstrap({
      isPremium: false,
      subscriptionStatus: 'none',
    });

    const status = await getStatus();

    expect(status!.tier).toBe('free');
    expect(status!.features.aiAssistant).toBe(false);
    expect(status!.billing).toBeUndefined();
  });

  it('does not re-emit when the same bootstrap payload hydrates repeatedly', () => {
    const payload = {
      isPremium: true,
      subscriptionTier: 'premium',
      subscriptionStatus: 'active',
      subscriptionId: 'sub_dedup',
      subscriptionPeriodEnd: '2099-02-01T00:00:00.000Z',
      cancelAtPeriodEnd: false,
      manualPremiumOverride: false,
    };
    subscriptionService.hydrateFromBootstrap(payload);

    const emissions: unknown[] = [];
    const subscription = subscriptionService
      .getSubscriptionStatus()
      .subscribe((status) => emissions.push(status));

    subscriptionService.hydrateFromBootstrap(payload);

    expect(emissions).toHaveLength(1);

    subscriptionService.hydrateFromBootstrap({
      ...payload,
      cancelAtPeriodEnd: true,
    });

    expect(emissions).toHaveLength(2);
    subscription.unsubscribe();
  });
});
