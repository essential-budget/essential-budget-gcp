/**
 * WelcomeModal onboarding fork (receipt plan 2026-08-06 slice 3, D4).
 *
 * The choice step asks the intent question first: "Start with a budget"
 * (leads to the unchanged two-card step: sample budget or from scratch) vs
 * "Start by capturing receipts" (name field defaulting to "My Budget",
 * creates a receipts-first budget, parent lands the user on the Receipts
 * tab). Returning users with zero budgets open the modal directly at the
 * fork via initialStep='choice'.
 *
 * Harness: StandardModalLayout, pickers, and Ionic primitives are stubbed;
 * the modal's own step machine, handlers, and payloads are real. The
 * useApiRequest stub executes the real hook contract (fn gets
 * {correlationId, optimistic}; onSuccess/onError/onSettled fire like the
 * hook does) so the (opts) threading and callback ordering are exercised.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { RECEIPT_QUOTA_FREE_LIFETIME } from '@my-eb-app/shared';

const {
  mockRequest,
  mockSaveBudget,
  mockCompleteWelcome,
  mockCreateSampleBudget,
  mockGetThemes,
  mockGetIconSets,
} = vi.hoisted(() => ({
  mockRequest: vi.fn(),
  mockSaveBudget: vi.fn(),
  mockCompleteWelcome: vi.fn(async () => ({ success: true })),
  mockCreateSampleBudget: vi.fn(),
  mockGetThemes: vi.fn(async (): Promise<unknown> => null),
  mockGetIconSets: vi.fn(async (): Promise<unknown> => null),
}));

const { isPremiumMock } = vi.hoisted(() => ({
  isPremiumMock: vi.fn(() => false),
}));
vi.mock('@/core/features/subscription/services/SubscriptionService', () => ({
  subscriptionService: { isPremium: isPremiumMock },
}));
vi.mock('@/api/onboarding.api', () => ({
  createSampleBudget: mockCreateSampleBudget,
  completeWelcome: mockCompleteWelcome,
  getOnboardingThemes: mockGetThemes,
  getOnboardingIconSets: mockGetIconSets,
}));

vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({ request: mockRequest }),
}));

vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({
    budgetTrackerService: { saveBudget: mockSaveBudget },
  }),
}));

vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ isOpen, children, title, onBack, onClose }: any) =>
    isOpen ? (
      <div data-testid="modal">
        <h1>{title}</h1>
        {onBack && (
          <button data-testid="modal-back" onClick={onBack}>
            Back
          </button>
        )}
        <button data-testid="modal-close" onClick={onClose}>
          Close
        </button>
        {children}
      </div>
    ) : null,
}));

vi.mock('@/core/components/FeaturesList', () => ({
  default: () => <div data-testid="features-list" />,
}));
vi.mock('@/core/components/FieldLabel', () => ({
  default: ({ label }: any) => <label>{label}</label>,
}));
vi.mock('@/features/theming/components/ThemePickerModal', () => ({
  ThemePickerModal: () => null,
}));
vi.mock('@/features/theming/components/IconSetPickerModal', () => ({
  IconSetPickerModal: () => null,
}));

vi.mock('@ionic/react', () => ({
  // data-disabled instead of the native attribute so tests can still click
  // through to exercise the handlers' own guards
  IonButton: ({ children, onClick, disabled }: any) => (
    <button data-disabled={disabled ? 'true' : 'false'} onClick={onClick}>
      {children}
    </button>
  ),
  IonIcon: () => <span />,
  IonInput: (p: any) => (
    <input
      aria-label={p['aria-label']}
      value={p.value}
      onChange={(e) => p.onIonInput?.({ detail: { value: e.target.value } })}
    />
  ),
  IonItem: ({ children }: any) => <div>{children}</div>,
  IonList: ({ children }: any) => <div>{children}</div>,
  IonNote: ({ children }: any) => <span>{children}</span>,
  IonSpinner: () => <span data-testid="spinner" />,
  IonText: ({ children }: any) => <span>{children}</span>,
}));

import WelcomeModal from './WelcomeModal';

/** Executes the real useApiRequest contract against the component callbacks. */
function installRequestContract() {
  mockRequest.mockImplementation(async (fn: any, options: any) => {
    try {
      const data = await fn({
        correlationId: 'corr-1',
        optimistic: options?.optimistic,
      });
      await options?.onSuccess?.(data);
      return { ok: true, data, error: null };
    } catch (e) {
      options?.onError?.(
        { message: e instanceof Error ? e.message : 'failed' },
        false,
      );
      return { ok: false, data: null, error: { message: 'failed' } };
    } finally {
      options?.onSettled?.();
    }
  });
}

function openAtFork() {
  render(<WelcomeModal isOpen onClose={vi.fn()} initialStep="choice" />);
}

function goToReceiptsName() {
  fireEvent.click(screen.getByText('Start by capturing receipts'));
}

beforeEach(() => {
  vi.clearAllMocks();
  isPremiumMock.mockReturnValue(false);
  installRequestContract();
  mockSaveBudget.mockResolvedValue({
    id: 'budget-9',
    nm: 'My Budget',
    cur: 'USD',
    upd: '2026-08-06T12:00:00.000Z',
    receiptsFirst: true,
  });
});

describe('WelcomeModal intent fork (D4)', () => {
  it('walks intro -> features -> intent fork for first-time users', () => {
    render(<WelcomeModal isOpen onClose={vi.fn()} />);

    expect(screen.getByText('Welcome to Essential Budget!')).toBeTruthy();
    fireEvent.click(screen.getByText('Get Started'));
    expect(screen.getByTestId('features-list')).toBeTruthy();
    fireEvent.click(screen.getByText('Continue'));

    expect(screen.getByText('Start with a budget')).toBeTruthy();
    expect(screen.getByText('Start by capturing receipts')).toBeTruthy();
  });

  it('opens directly at the intent fork for returning users (initialStep=choice) with no back button', () => {
    openAtFork();

    expect(screen.getByText('Start with a budget')).toBeTruthy();
    expect(screen.getByText('Start by capturing receipts')).toBeTruthy();
    expect(screen.queryByText('Welcome to Essential Budget!')).toBeNull();
    expect(screen.queryByTestId('modal-back')).toBeNull();
  });

  it('shows the back button at the fork when it was reached from the intro flow', () => {
    render(<WelcomeModal isOpen onClose={vi.fn()} />);
    fireEvent.click(screen.getByText('Get Started'));
    fireEvent.click(screen.getByText('Continue'));

    expect(screen.getByTestId('modal-back')).toBeTruthy();
  });
});

describe('budget path (unchanged two-card step)', () => {
  it('"Start with a budget" leads to the sample/scratch cards, back returns to the fork', () => {
    openAtFork();
    fireEvent.click(screen.getByText('Start with a budget'));

    expect(screen.getByText('Start with Sample Budget')).toBeTruthy();
    expect(screen.getByText('Recommended')).toBeTruthy();
    expect(screen.getByText('Start from Scratch')).toBeTruthy();

    fireEvent.click(screen.getByTestId('modal-back'));
    expect(screen.getByText('Start by capturing receipts')).toBeTruthy();
  });

  it('"Start from Scratch" completes welcome, closes, and hands off to the create dialog', async () => {
    const onClose = vi.fn();
    const onStartFromScratch = vi.fn();
    render(
      <WelcomeModal
        isOpen
        onClose={onClose}
        onStartFromScratch={onStartFromScratch}
        initialStep="choice"
      />,
    );
    fireEvent.click(screen.getByText('Start with a budget'));
    fireEvent.click(screen.getByText('Start from Scratch'));

    await waitFor(() => expect(onStartFromScratch).toHaveBeenCalled());
    expect(mockCompleteWelcome).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('sample creation with no themes/icon sets runs directly and reports success', async () => {
    mockCreateSampleBudget.mockResolvedValue({
      success: true,
      budgetId: 'sample-1',
    });
    const onBudgetCreated = vi.fn();
    const onClose = vi.fn();
    render(
      <WelcomeModal
        isOpen
        onClose={onClose}
        onBudgetCreated={onBudgetCreated}
        initialStep="choice"
      />,
    );
    fireEvent.click(screen.getByText('Start with a budget'));
    fireEvent.click(screen.getByText('Start with Sample Budget'));

    await waitFor(() =>
      expect(onBudgetCreated).toHaveBeenCalledWith('sample-1'),
    );
    expect(mockCompleteWelcome).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('a sample-creation failure lands back on the two-card step, not the fork', async () => {
    mockCreateSampleBudget.mockRejectedValue(new Error('boom'));
    render(<WelcomeModal isOpen onClose={vi.fn()} initialStep="choice" />);
    fireEvent.click(screen.getByText('Start with a budget'));
    fireEvent.click(screen.getByText('Start with Sample Budget'));

    await waitFor(() =>
      expect(screen.getByText('Start with Sample Budget')).toBeTruthy(),
    );
    expect(screen.getByText('Start from Scratch')).toBeTruthy();
  });

  it('back from the theme-selection step returns to the two-card step', async () => {
    mockGetThemes.mockResolvedValue({
      themes: [{ id: 't1', nm: 'Ocean', likeCnt: 0, dlCnt: 0 }],
      defaultThemeId: 't1',
    });
    render(<WelcomeModal isOpen onClose={vi.fn()} initialStep="choice" />);
    fireEvent.click(screen.getByText('Start with a budget'));
    fireEvent.click(screen.getByText('Start with Sample Budget'));

    await waitFor(() =>
      expect(screen.getByText('Customize Your Budget')).toBeTruthy(),
    );
    fireEvent.click(screen.getByTestId('modal-back'));
    expect(screen.getByText('Start with Sample Budget')).toBeTruthy();
  });
});

describe('receipts path (D1/D4)', () => {
  it('shows the name field prefilled with the default container name', () => {
    openAtFork();
    goToReceiptsName();

    const input = screen.getByLabelText('Budget name') as HTMLInputElement;
    expect(input.value).toBe('My Budget');
    expect(screen.getByText('Start Capturing Receipts')).toBeTruthy();
  });

  it('creates a receipts-first budget with the default name and threads (opts) through', async () => {
    const onReceiptsBudgetCreated = vi.fn();
    const onClose = vi.fn();
    render(
      <WelcomeModal
        isOpen
        onClose={onClose}
        onReceiptsBudgetCreated={onReceiptsBudgetCreated}
        initialStep="choice"
      />,
    );
    goToReceiptsName();
    fireEvent.click(screen.getByText('Start Capturing Receipts'));

    await waitFor(() =>
      expect(onReceiptsBudgetCreated).toHaveBeenCalledWith('budget-9'),
    );

    // Payload: receipts-first container with the D1 default name, selected
    const [budget, select, opts] = mockSaveBudget.mock.calls[0];
    expect(budget).toMatchObject({
      id: '',
      nm: 'My Budget',
      cur: 'USD',
      receiptsFirst: true,
    });
    expect(select).toBe(true);
    expect(opts).toMatchObject({ correlationId: 'corr-1', optimistic: true });

    // Mutation options: optimistic create awaiting SSE confirmation
    const requestOptions = mockRequest.mock.calls[0][1];
    expect(requestOptions.optimistic).toBe(true);
    expect(requestOptions.awaitSSEConfirmation).toBe(true);

    expect(mockCompleteWelcome).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('uses the typed name instead of the default', async () => {
    openAtFork();
    goToReceiptsName();

    fireEvent.change(screen.getByLabelText('Budget name'), {
      target: { value: '  Groceries 2026  ' },
    });
    fireEvent.click(screen.getByText('Start Capturing Receipts'));

    await waitFor(() => expect(mockSaveBudget).toHaveBeenCalled());
    expect(mockSaveBudget.mock.calls[0][0].nm).toBe('Groceries 2026');
  });

  it('disables creation and refuses the click when the name is cleared', () => {
    openAtFork();
    goToReceiptsName();

    fireEvent.change(screen.getByLabelText('Budget name'), {
      target: { value: '   ' },
    });

    const button = screen.getByText('Start Capturing Receipts');
    expect(button.getAttribute('data-disabled')).toBe('true');
    expect(screen.getByText('Required')).toBeTruthy();

    // The handler's own guard also refuses (defense in depth)
    fireEvent.click(button);
    expect(mockSaveBudget).not.toHaveBeenCalled();
  });

  it('shows the receipts creating copy while the request is in flight', async () => {
    let resolveCreate: (b: unknown) => void = () => {};
    mockSaveBudget.mockReturnValue(
      new Promise((resolve) => {
        resolveCreate = resolve;
      }),
    );
    openAtFork();
    goToReceiptsName();
    fireEvent.click(screen.getByText('Start Capturing Receipts'));

    await waitFor(() =>
      expect(
        screen.getByText('Getting the Receipts tab ready for your first scan'),
      ).toBeTruthy(),
    );

    resolveCreate({ id: 'budget-9', nm: 'My Budget', cur: 'USD', upd: 'x' });
    await waitFor(() => expect(mockCompleteWelcome).toHaveBeenCalled());
  });

  it('a creation failure returns to the name step with the error shown', async () => {
    mockSaveBudget.mockRejectedValue(
      new Error('A budget named "My Budget" already exists in your list'),
    );
    const onClose = vi.fn();
    render(<WelcomeModal isOpen onClose={onClose} initialStep="choice" />);
    goToReceiptsName();
    fireEvent.click(screen.getByText('Start Capturing Receipts'));

    await waitFor(() =>
      expect(
        screen.getByText(
          'A budget named "My Budget" already exists in your list',
        ),
      ).toBeTruthy(),
    );
    expect(screen.getByLabelText('Budget name')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    expect(mockCompleteWelcome).not.toHaveBeenCalled();
  });

  it('treats a creation that returns no budget as an error', async () => {
    mockSaveBudget.mockResolvedValue(undefined);
    const onReceiptsBudgetCreated = vi.fn();
    render(
      <WelcomeModal
        isOpen
        onClose={vi.fn()}
        onReceiptsBudgetCreated={onReceiptsBudgetCreated}
        initialStep="choice"
      />,
    );
    goToReceiptsName();
    fireEvent.click(screen.getByText('Start Capturing Receipts'));

    await waitFor(() =>
      expect(
        screen.getByText('Something went wrong. Please try again.'),
      ).toBeTruthy(),
    );
    expect(onReceiptsBudgetCreated).not.toHaveBeenCalled();
  });

  it('back from the name step returns to the intent fork', () => {
    openAtFork();
    goToReceiptsName();
    expect(screen.getByLabelText('Budget name')).toBeTruthy();

    fireEvent.click(screen.getByTestId('modal-back'));
    expect(screen.getByText('Start by capturing receipts')).toBeTruthy();
  });

  it('reopening the modal resets the step and the name', () => {
    const { rerender } = render(
      <WelcomeModal isOpen onClose={vi.fn()} initialStep="choice" />,
    );
    goToReceiptsName();
    fireEvent.change(screen.getByLabelText('Budget name'), {
      target: { value: 'Old Name' },
    });

    rerender(
      <WelcomeModal isOpen={false} onClose={vi.fn()} initialStep="choice" />,
    );
    rerender(<WelcomeModal isOpen onClose={vi.fn()} initialStep="choice" />);

    expect(screen.getByText('Start by capturing receipts')).toBeTruthy();
    goToReceiptsName();
    expect(
      (screen.getByLabelText('Budget name') as HTMLInputElement).value,
    ).toBe('My Budget');
  });
});

describe('plan caption on the receipts fork (D12)', () => {
  it('tells free users the lifetime scan allowance AND the premium build gate on the receipts card', () => {
    openAtFork();
    const caption = screen.getByTestId('receipts-plan-caption');
    expect(caption).toHaveTextContent(
      `Free plan: ${RECEIPT_QUOTA_FREE_LIFETIME} receipt scans included`,
    );
    // v2 pricing D5: building from receipts is Premium. Saying so at the
    // fork keeps the roadblock out of mid-workflow.
    expect(caption).toHaveTextContent(
      'Building the budget from them is a Premium feature',
    );
  });

  it('shows no plan caption to premium users', () => {
    isPremiumMock.mockReturnValue(true);
    openAtFork();
    expect(screen.queryByTestId('receipts-plan-caption')).toBeNull();
  });
});
