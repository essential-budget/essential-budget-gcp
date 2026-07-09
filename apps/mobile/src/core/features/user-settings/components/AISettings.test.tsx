import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { Settings, User } from '@my-eb-app/shared/types/budget-tracker';

// Stateful fake subscription store: feeds the real useSubscriptionInfo hook
// so the premium gate is exercised end to end, including reactivity.
const { statusBus, mockUpdateSettings } = vi.hoisted(() => {
  type Listener = (value: unknown) => void;
  const listeners = new Set<Listener>();
  let value: unknown = null;
  return {
    statusBus: {
      next: (nextValue: unknown) => {
        value = nextValue;
        listeners.forEach((fn) => fn(nextValue));
      },
      getValue: () => value,
      asObservable: () => ({
        subscribe: (fn: Listener) => {
          listeners.add(fn);
          return { unsubscribe: () => listeners.delete(fn) };
        },
      }),
    },
    mockUpdateSettings: vi.fn(async () => undefined),
  };
});

vi.mock('@/core/features/subscription/services/SubscriptionService', () => ({
  subscriptionService: {
    getSubscriptionStatus: () => statusBus.asObservable(),
    getCurrentStatus: () => statusBus.getValue(),
  },
}));

vi.mock('@/core/features/user-account/contexts/AuthContext', () => ({
  useAuth: () => ({ user: null }),
}));

vi.mock('@/core/features/user-account/repositories/ApiUserRepository', () => ({
  ApiUserRepository: class {
    updateSettings = mockUpdateSettings;
  },
}));

vi.mock('@/core/services/payment', () => ({
  paymentService: {
    initialize: vi.fn(),
    openCheckout: vi.fn(),
  },
}));

vi.mock('@/core/components/Icon', () => ({
  Icon: () => <span data-testid="icon" />,
}));

vi.mock('@/core/components/EBToggle', () => ({
  EBToggle: ({
    checked,
    disabled,
    onIonChange,
  }: {
    checked: boolean;
    disabled: boolean;
    onIonChange: (e: { detail: { checked: boolean } }) => void;
  }) => (
    <button
      data-testid="ai-toggle"
      disabled={disabled}
      onClick={() => onIonChange({ detail: { checked: !checked } })}
    >
      {String(checked)}
    </button>
  ),
}));

vi.mock('@ionic/react', () => {
  const passthrough =
    (testId?: string) =>
    ({ children }: { children?: React.ReactNode }) => (
      <div data-testid={testId}>{children}</div>
    );
  return {
    IonList: passthrough(),
    IonListHeader: passthrough(),
    IonItem: passthrough(),
    IonLabel: passthrough(),
    IonNote: passthrough(),
    IonRadioGroup: passthrough('radio-group'),
    IonRadio: () => <div data-testid="radio" />,
    IonButton: ({
      children,
      onClick,
    }: {
      children?: React.ReactNode;
      onClick?: () => void;
    }) => <button onClick={onClick}>{children}</button>,
    IonAlert: ({ isOpen, header }: { isOpen: boolean; header?: string }) =>
      isOpen ? <div role="alertdialog">{header}</div> : null,
    IonToast: () => null,
  };
});

import AISettings from './AISettings';

const premiumState = { tier: 'premium', status: 'active' };
const freeState = { tier: 'free', status: 'none' };

const user = { id: 'user-1' } as User;
const settings = { aiEnabled: true, aiReasoningLevel: 'low' } as Settings;

describe('AISettings premium gate', () => {
  beforeEach(() => {
    mockUpdateSettings.mockClear();
    statusBus.next(null);
  });

  it('locks AI settings and offers an upgrade for free users', () => {
    statusBus.next(freeState);
    render(<AISettings user={user} settings={settings} />);

    expect(screen.getByText('(Premium)')).toBeTruthy();
    expect(
      (screen.getByTestId('ai-toggle') as HTMLButtonElement).disabled,
    ).toBe(true);

    fireEvent.click(screen.getByText('Upgrade to Premium'));
    expect(screen.getByRole('alertdialog').textContent).toBe('Premium Feature');
  });

  it('unlocks AI settings for premium users and saves toggle changes', () => {
    statusBus.next(premiumState);
    render(<AISettings user={user} settings={settings} />);

    expect(screen.queryByText('(Premium)')).toBeNull();
    const toggle = screen.getByTestId('ai-toggle') as HTMLButtonElement;
    expect(toggle.disabled).toBe(false);

    fireEvent.click(toggle);
    expect(mockUpdateSettings).toHaveBeenCalledWith({
      id: 'user-1',
      aiEnabled: false,
      aiReasoningLevel: 'low',
    });
  });

  it('reacts to mid-session subscription changes', () => {
    statusBus.next(freeState);
    render(<AISettings user={user} settings={settings} />);
    expect(screen.getByText('(Premium)')).toBeTruthy();

    act(() => {
      statusBus.next(premiumState);
    });

    expect(screen.queryByText('(Premium)')).toBeNull();
    expect(
      (screen.getByTestId('ai-toggle') as HTMLButtonElement).disabled,
    ).toBe(false);
  });
});
