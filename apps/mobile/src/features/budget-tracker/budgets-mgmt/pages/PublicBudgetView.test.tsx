/**
 * PublicBudgetView already-added description copy (flow-terminology slice
 * 2.2): a public budget the user has added is described as viewable "flows
 * and categories" (the budget parent renamed; categories untouched).
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

const BUDGET_ID = '44444444-4444-4444-a444-444444444444';

const { mockService, authState } = vi.hoisted(() => ({
  mockService: {
    getPublicBudget: vi.fn(),
    hasAddedPublicBudget: vi.fn(),
    addPublicBudget: vi.fn(),
    loadBudgets: vi.fn(),
  },
  authState: { user: { uid: 'user-1' } as { uid: string } | null },
}));

vi.mock('react-router', () => ({
  useParams: () => ({ budgetId: BUDGET_ID }),
  useHistory: () => ({ push: vi.fn() }),
}));
vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({ budgetTrackerService: mockService }),
}));
vi.mock('@/core/features/user-account/contexts/AuthContext', () => ({
  useAuth: () => authState,
}));
vi.mock('@/core/hooks/useUGCConsent', () => ({
  useUGCConsent: () => ({ status: 'accepted', retry: vi.fn() }),
}));
vi.mock('@/core/hooks/useAppToast', () => ({
  useAppToast: () => ({ presentError: vi.fn() }),
}));
vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({ request: vi.fn() }),
}));
vi.mock('@/core/components/AppHeader/AppHeader', () => ({
  default: () => null,
}));
vi.mock('@/core/components/UGCConsentInline', () => ({
  UGCConsentInline: () => null,
}));
vi.mock('@/core/components/Icon', () => ({ Icon: () => <span /> }));
vi.mock('@/services/api/entities/NotificationApiService', () => ({
  notificationApi: { flagBudget: vi.fn() },
}));
vi.mock('@ionic/react', () => {
  const Pass = ({ children }: any) => <div>{children}</div>;
  return {
    IonPage: Pass,
    IonContent: Pass,
    IonButton: ({ children, onClick }: any) => (
      <button onClick={onClick}>{children}</button>
    ),
    IonNote: Pass,
    IonSpinner: () => <span />,
    IonList: Pass,
    IonItem: Pass,
    IonLabel: Pass,
    IonRadio: () => <span />,
    IonRadioGroup: Pass,
    useIonAlert: () => [vi.fn()],
  };
});

import PublicBudgetView from './PublicBudgetView';

beforeEach(() => {
  vi.clearAllMocks();
  authState.user = { uid: 'user-1' };
  mockService.getPublicBudget.mockResolvedValue({
    id: BUDGET_ID,
    nm: 'Family Budget',
    isOwner: false,
    ai: false,
    ownerUsername: 'james',
    madePublicAt: '2026-06-01T12:00:00.000Z',
  });
  mockService.hasAddedPublicBudget.mockResolvedValue(true);
});

describe('PublicBudgetView', () => {
  it('describes an already-added budget as viewable flows and categories', async () => {
    render(<PublicBudgetView />);

    expect(
      await screen.findByText(
        'This budget is in your list. You can view all flows and categories.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/view all items/)).toBeNull();
    expect(screen.getByText('Already in your budgets')).toBeInTheDocument();
  });

  it('makes the signed-out public-budget state explicit', async () => {
    authState.user = null;

    render(<PublicBudgetView />);

    expect(await screen.findByText('Sign In Required')).toBeInTheDocument();
    expect(mockService.hasAddedPublicBudget).not.toHaveBeenCalled();
  });
});
