import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { firstValueFrom } from 'rxjs';

// Hoisted mocks for modules the service imports at load time.
const {
  mockAuth,
  mockOnAuthStateChanged,
  mockFetchWithAuth,
  mockSubscribe,
  mockIsSubscriptionChangeEvent,
  mockQueueAck,
} = vi.hoisted(() => {
  const mockOnAuthStateChanged = vi.fn();
  return {
    mockAuth: {
      onAuthStateChanged: mockOnAuthStateChanged,
      currentUser: null as { uid: string } | null,
    },
    mockOnAuthStateChanged,
    mockFetchWithAuth: vi.fn(),
    mockSubscribe: vi.fn(
      (_topic: string, _handler: (event: unknown) => void) => () => {},
    ),
    mockIsSubscriptionChangeEvent: vi.fn(() => false),
    mockQueueAck: vi.fn(),
  };
});

vi.mock('@/core/config/firebase-config', () => ({
  auth: mockAuth,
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
  isSubscriptionChangeEvent: mockIsSubscriptionChangeEvent,
}));

vi.mock('@/services/EventAckService', () => ({
  eventAckService: {
    queueAck: mockQueueAck,
  },
}));

/** The listener SubscriptionService registered with auth in its constructor. */
const fireAuthStateChange = (user: { uid: string } | null) => {
  const listener = mockOnAuthStateChanged.mock.calls[0][0] as (
    user: { uid: string } | null,
  ) => void;
  listener(user);
};

// Import AFTER mocks are registered so the module picks them up.
import { subscriptionService } from './SubscriptionService';

// Cast helper: module exports a singleton, so we exercise that directly.
const getStatus = () =>
  firstValueFrom(subscriptionService.getSubscriptionStatus());

describe('subscriptionService', () => {
  beforeEach(() => {
    mockFetchWithAuth.mockReset();
    mockQueueAck.mockReset();
    mockIsSubscriptionChangeEvent.mockReset();
    mockIsSubscriptionChangeEvent.mockReturnValue(false);
    mockAuth.currentUser = null;
  });

  afterEach(() => {
    vi.unstubAllEnvs();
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

  it('reports premium from state via isPremium and hasFeature', () => {
    subscriptionService.hydrateFromBootstrap({
      isPremium: true,
      subscriptionTier: 'premium',
      subscriptionStatus: 'active',
    });

    expect(subscriptionService.isPremium()).toBe(true);
    expect(subscriptionService.hasFeature('aiAssistant')).toBe(true);

    subscriptionService.hydrateFromBootstrap({
      isPremium: false,
      subscriptionStatus: 'none',
    });

    expect(subscriptionService.isPremium()).toBe(false);
    expect(subscriptionService.hasFeature('aiAssistant')).toBe(false);
  });

  it('honors the dev bypass in isPremium and hasFeature regardless of state', () => {
    subscriptionService.hydrateFromBootstrap({
      isPremium: false,
      subscriptionStatus: 'none',
    });
    vi.stubEnv('VITE_DEV_BYPASS_SUBSCRIPTION', 'true');

    expect(subscriptionService.isPremium()).toBe(true);
    expect(subscriptionService.hasFeature('advancedCharts')).toBe(true);
  });

  it('emits a premium state without fetching when refreshing under dev bypass', async () => {
    vi.stubEnv('VITE_DEV_BYPASS_SUBSCRIPTION', 'true');

    await subscriptionService.refreshSubscriptionStatus();

    const status = await getStatus();
    expect(mockFetchWithAuth).not.toHaveBeenCalled();
    expect(status!.tier).toBe('premium');
    expect(status!.features.priceIntelligence).toBe(true);
  });

  it('clears state when refreshing without a signed-in user', async () => {
    subscriptionService.hydrateFromBootstrap({
      isPremium: true,
      subscriptionTier: 'premium',
      subscriptionStatus: 'active',
    });

    await subscriptionService.refreshSubscriptionStatus();

    expect(mockFetchWithAuth).not.toHaveBeenCalled();
    expect(await getStatus()).toBeNull();
  });

  it('maps the API payload through the canonical mapper on refresh', async () => {
    mockAuth.currentUser = { uid: 'user-1' };
    mockFetchWithAuth.mockResolvedValue({
      ok: true,
      json: async () => ({
        isPremium: true,
        subscriptionTier: 'premium',
        subscriptionStatus: 'active',
        subscriptionId: 'sub_api',
        subscriptionPeriodEnd: '2099-03-01T00:00:00.000Z',
        cancelAtPeriodEnd: true,
        manualPremiumOverride: false,
        priceId: 'pri_123',
      }),
    });

    await subscriptionService.refreshSubscriptionStatus();

    const status = await getStatus();
    expect(mockFetchWithAuth).toHaveBeenCalledWith('/api/subscription/status');
    expect(status!.subscriptionId).toBe('sub_api');
    expect(status!.cancelAtPeriodEnd).toBe(true);
    expect(status!.billing?.priceId).toBe('pri_123');
  });

  it('does not re-emit when an API refresh returns the same state', async () => {
    const payload = {
      isPremium: true,
      subscriptionTier: 'premium',
      subscriptionStatus: 'active',
      subscriptionId: 'sub_same',
      subscriptionPeriodEnd: '2099-04-01T00:00:00.000Z',
      cancelAtPeriodEnd: false,
      manualPremiumOverride: false,
    };
    subscriptionService.hydrateFromBootstrap(payload);
    mockAuth.currentUser = { uid: 'user-1' };
    mockFetchWithAuth.mockResolvedValue({
      ok: true,
      json: async () => payload,
    });

    const emissions: unknown[] = [];
    const subscription = subscriptionService
      .getSubscriptionStatus()
      .subscribe((status) => emissions.push(status));

    await subscriptionService.refreshSubscriptionStatus();
    expect(emissions).toHaveLength(1); // BehaviorSubject replay only

    mockFetchWithAuth.mockResolvedValue({
      ok: true,
      json: async () => ({ ...payload, cancelAtPeriodEnd: true }),
    });
    await subscriptionService.refreshSubscriptionStatus();
    expect(emissions).toHaveLength(2);

    subscription.unsubscribe();
  });

  it('clears exactly once when sign-out fires repeatedly', async () => {
    subscriptionService.hydrateFromBootstrap({
      isPremium: true,
      subscriptionTier: 'premium',
      subscriptionStatus: 'active',
    });

    const emissions: unknown[] = [];
    const subscription = subscriptionService
      .getSubscriptionStatus()
      .subscribe((status) => emissions.push(status));

    fireAuthStateChange(null);
    fireAuthStateChange(null);

    expect(emissions).toHaveLength(2); // replay + one null
    expect(emissions[1]).toBeNull();
    subscription.unsubscribe();
  });

  it('clears loading and error even when a duplicate hydration is suppressed', async () => {
    const payload = { isPremium: false, subscriptionStatus: 'none' };
    subscriptionService.hydrateFromBootstrap(payload);

    // A failed refresh sets error$ but lands on the identical free state.
    mockAuth.currentUser = { uid: 'user-1' };
    mockFetchWithAuth.mockResolvedValue({
      ok: false,
      statusText: 'Server Error',
      text: async () => 'boom',
    });
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});
    await subscriptionService.refreshSubscriptionStatus();
    expect(await firstValueFrom(subscriptionService.getError())).not.toBeNull();

    const emissions: unknown[] = [];
    const subscription = subscriptionService
      .getSubscriptionStatus()
      .subscribe((status) => emissions.push(status));

    subscriptionService.hydrateFromBootstrap(payload);

    expect(emissions).toHaveLength(1); // duplicate state suppressed
    expect(await firstValueFrom(subscriptionService.getError())).toBeNull();
    expect(await firstValueFrom(subscriptionService.isLoading())).toBe(false);

    subscription.unsubscribe();
    consoleError.mockRestore();
  });

  it('refetches status and ACKs the event on an SSE subscription change', async () => {
    mockAuth.currentUser = { uid: 'user-1' };
    mockIsSubscriptionChangeEvent.mockReturnValue(true);
    mockFetchWithAuth.mockResolvedValue({
      ok: true,
      json: async () => ({
        isPremium: true,
        subscriptionTier: 'premium',
        subscriptionStatus: 'active',
        subscriptionId: 'sub_sse',
      }),
    });

    // Sign-in subscribes the service to SSE subscription events.
    fireAuthStateChange({ uid: 'user-1' });
    expect(mockSubscribe).toHaveBeenCalledWith(
      'subscription',
      expect.any(Function),
    );
    const handler = mockSubscribe.mock.calls.at(-1)![1];

    handler({ metadata: { eventId: 'evt_1' } });

    await vi.waitFor(async () => {
      const status = await getStatus();
      expect(status?.subscriptionId).toBe('sub_sse');
    });
    expect(mockFetchWithAuth).toHaveBeenCalledWith('/api/subscription/status');
    expect(mockQueueAck).toHaveBeenCalledWith('evt_1');
  });

  it('clears subscription state on sign-out', async () => {
    subscriptionService.hydrateFromBootstrap({
      isPremium: true,
      subscriptionTier: 'premium',
      subscriptionStatus: 'active',
    });

    fireAuthStateChange(null);

    expect(await getStatus()).toBeNull();
    expect(subscriptionService.isPremium()).toBe(false);
  });

  it('falls back to the free tier and records the error when refresh fails', async () => {
    mockAuth.currentUser = { uid: 'user-1' };
    mockFetchWithAuth.mockResolvedValue({
      ok: false,
      statusText: 'Server Error',
      text: async () => 'boom',
    });
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});

    await subscriptionService.refreshSubscriptionStatus();

    const status = await getStatus();
    const error = await firstValueFrom(subscriptionService.getError());
    expect(status!.tier).toBe('free');
    expect(status!.features.aiAssistant).toBe(false);
    expect(error).toContain('Server Error');
    expect(await firstValueFrom(subscriptionService.isLoading())).toBe(false);

    consoleError.mockRestore();
  });
});
