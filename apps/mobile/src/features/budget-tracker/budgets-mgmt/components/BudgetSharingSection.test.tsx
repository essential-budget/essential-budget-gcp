/**
 * UI alert layer test for the sole-owner self-demote attempt.
 *
 * Pinning: when the only owner of a shared budget tries to change their own
 * permission to Editor or Viewer via the in-row dropdown, the component must
 * surface the literal `Cannot Change Permission` Ionic alert with the
 * specific body explaining how to step away (promote someone else first).
 * This is the third defense layer above the API and the database trigger;
 * if it ever regresses, the lower layers still block the action, but the
 * user would see a backend toast instead of the friendlier alert.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, act, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

// vi.hoisted: mocks used inside vi.mock factories must be initialized first.
const {
  mockPresentAlert,
  mockRequest,
  mockBudgetTrackerService,
  mockGetBudgetShares,
  mockSseSubscribe,
} = vi.hoisted(() => {
  const subscribers: Array<() => void> = [];
  return {
    mockPresentAlert: vi.fn(),
    mockRequest: vi.fn(),
    mockGetBudgetShares: vi.fn(),
    mockBudgetTrackerService: { getBudgetShares: vi.fn() },
    mockSseSubscribe: Object.assign(
      vi.fn().mockImplementation(() => () => {
        subscribers.length = 0;
      }),
      { _subscribers: subscribers },
    ),
  };
});

vi.mock('@ionic/react', () => ({
  IonButton: ({ children, onClick }: any) => (
    <button onClick={onClick}>{children}</button>
  ),
  IonInput: ({ value, onIonInput, placeholder }: any) => (
    <input
      value={value || ''}
      placeholder={placeholder}
      onChange={(e) => onIonInput?.({ detail: { value: e.target.value } })}
    />
  ),
  IonSelect: ({ children, value, onIonChange, className, ...rest }: any) => (
    <select
      className={className}
      data-testid={rest['data-testid'] || className}
      value={value || ''}
      onChange={(e) => onIonChange?.({ detail: { value: e.target.value } })}
    >
      {children}
    </select>
  ),
  IonSelectOption: ({ children, value }: any) => (
    <option value={value}>{children}</option>
  ),
  IonNote: ({ children }: any) => <span>{children}</span>,
  IonSpinner: () => <span data-testid="spinner" />,
  useIonAlert: () => [mockPresentAlert],
}));

vi.mock('ionicons/icons', () => ({
  checkmarkCircle: 'checkmarkCircle',
  checkmarkOutline: 'checkmarkOutline',
  closeOutline: 'closeOutline',
  addOutline: 'addOutline',
  copyOutline: 'copyOutline',
  timeOutline: 'timeOutline',
  bulbOutline: 'bulbOutline',
  exitOutline: 'exitOutline',
}));

vi.mock('@/core/components/Icon', () => ({
  Icon: ({ ariaLabel }: any) => <span aria-label={ariaLabel} />,
}));

vi.mock('@/core/components/IconButton', () => ({
  IconButton: ({ onClick, ariaLabel }: any) => (
    <button aria-label={ariaLabel} onClick={onClick} />
  ),
}));

vi.mock('@/core/components/EBToggle', () => ({
  EBToggle: ({ checked, onIonChange }: any) => (
    <input
      type="checkbox"
      checked={!!checked}
      onChange={(e) => onIonChange?.({ detail: { checked: e.target.checked } })}
    />
  ),
}));

vi.mock('@/core/components/FormError', () => ({
  __esModule: true,
  default: ({ message }: any) => <span role="alert">{message}</span>,
}));

vi.mock('@/core/components/InfoPopover', () => ({
  __esModule: true,
  default: () => null,
}));

vi.mock('@/core/hooks/useAppToast', () => ({
  useAppToast: () => ({ presentSuccess: vi.fn(), presentWarning: vi.fn() }),
}));

vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({ request: mockRequest }),
}));

vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({ budgetTrackerService: mockBudgetTrackerService }),
}));

vi.mock('@/services/DataSyncSSEService', () => ({
  dataSyncSSE: { subscribe: mockSseSubscribe },
}));

import { BudgetSharingSection } from './BudgetSharingSection';

// Real RFC 4122 UUIDs (with valid version + variant nibbles) so
// BudgetIdParamSchema.safeParse() in handleUpdatePermission's
// validateBudgetId guard does not short-circuit.
const SOLE_OWNER_USER_ID = '11111111-1111-4111-8111-111111111111';
const ANOTHER_USER_ID = '22222222-2222-4222-9222-222222222222';
const BUDGET_ID = '33333333-3333-4333-a333-333333333333';

const baseBudget = {
  id: BUDGET_ID,
  nm: 'Family Budget',
  acc: 2, // ACCESS_TYPE.SHARED
  plaid: false,
  shrVis: false,
} as any;

function setShares(
  shares: Array<{
    id: string;
    shared_with_user_id: string;
    shared_with_email: string;
    shared_by_user_id: string;
    permission: 'view' | 'edit' | 'owner';
    accepted_at: string | null;
  }>,
) {
  mockGetBudgetShares.mockResolvedValue(shares);
  // useApiRequest's `request(fn, { onSuccess })` pattern: invoke onSuccess with the result.
  mockRequest.mockImplementation(
    async (fn: () => Promise<unknown>, opts: any) => {
      const result = await fn();
      if (opts?.onSuccess) await opts.onSuccess(result);
      if (opts?.onSettled) await opts.onSettled();
      return result;
    },
  );
  mockBudgetTrackerService.getBudgetShares = mockGetBudgetShares;
}

describe('BudgetSharingSection — sole-owner demote alert', () => {
  beforeEach(() => {
    mockPresentAlert.mockReset();
    mockRequest.mockReset();
    mockGetBudgetShares.mockReset();
    mockSseSubscribe.mockClear();
  });

  it('opens the Cannot Change Permission alert when the only owner tries to demote themselves', async () => {
    setShares([
      {
        id: 'share-1',
        shared_with_user_id: SOLE_OWNER_USER_ID,
        shared_with_email: 'me@example.com',
        shared_by_user_id: SOLE_OWNER_USER_ID,
        permission: 'owner',
        accepted_at: '2026-01-01T00:00:00Z',
      },
    ]);

    let container: HTMLElement | null = null;
    await act(async () => {
      ({ container } = render(
        <BudgetSharingSection
          budget={baseBudget}
          isOwner={true}
          hasUsername={true}
          currentUserId={SOLE_OWNER_USER_ID}
          onOpenProfileEdit={vi.fn()}
        />,
      ));
    });

    // Wait for loadShares to complete and the share row to render
    await waitFor(() => {
      const selects = container!.querySelectorAll('select.permission-select');
      expect(selects.length).toBeGreaterThan(0);
    });

    const permissionSelects = container!.querySelectorAll(
      'select.permission-select',
    );
    const ownerRowSelect = permissionSelects[
      permissionSelects.length - 1
    ] as HTMLSelectElement;

    await act(async () => {
      fireEvent.change(ownerRowSelect, { target: { value: 'edit' } });
    });

    expect(mockPresentAlert).toHaveBeenCalledTimes(1);
    const args = mockPresentAlert.mock.calls[0][0];
    expect(args.header).toBe('Cannot Change Permission');
    expect(args.message).toContain('only owner of this budget');
    expect(args.message).toContain('promote another user to owner');
    expect(args.buttons).toEqual([
      expect.objectContaining({ text: 'OK', role: 'cancel' }),
    ]);
  });

  it('does not open the alert when another owner is present (allows self-demotion confirmation)', async () => {
    setShares([
      {
        id: 'share-1',
        shared_with_user_id: SOLE_OWNER_USER_ID,
        shared_with_email: 'me@example.com',
        shared_by_user_id: SOLE_OWNER_USER_ID,
        permission: 'owner',
        accepted_at: '2026-01-01T00:00:00Z',
      },
      {
        id: 'share-2',
        shared_with_user_id: ANOTHER_USER_ID,
        shared_with_email: 'co@example.com',
        shared_by_user_id: SOLE_OWNER_USER_ID,
        permission: 'owner',
        accepted_at: '2026-01-02T00:00:00Z',
      },
    ]);

    let container: HTMLElement | null = null;
    await act(async () => {
      ({ container } = render(
        <BudgetSharingSection
          budget={baseBudget}
          isOwner={true}
          hasUsername={true}
          currentUserId={SOLE_OWNER_USER_ID}
          onOpenProfileEdit={vi.fn()}
        />,
      ));
    });

    await waitFor(() => {
      const selects = container!.querySelectorAll('select.permission-select');
      expect(selects.length).toBeGreaterThanOrEqual(2);
    });

    const permissionSelects = container!.querySelectorAll(
      'select.permission-select',
    );
    const myRow = Array.from(permissionSelects).find((sel) => {
      const row = sel.closest('.share-row');
      return row?.textContent?.includes('me@example.com');
    }) as HTMLSelectElement;
    expect(myRow).toBeDefined();

    await act(async () => {
      fireEvent.change(myRow, { target: { value: 'edit' } });
    });

    // The alert IS called, but with the confirmation header, not the block.
    expect(mockPresentAlert).toHaveBeenCalledTimes(1);
    const args = mockPresentAlert.mock.calls[0][0];
    expect(args.header).toBe('Change Your Permission?');
    expect(args.header).not.toBe('Cannot Change Permission');
  });

  // Flow-terminology slice 2.2: the make-public privacy note names the budget
  // parent "flows" ("bank merchant names on flows will be hidden").
  it('make-public confirmation explains that merchant names on FLOWS are hidden', async () => {
    setShares([]);
    const privateBudget = {
      id: BUDGET_ID,
      nm: 'Family Budget',
      acc: 1, // ACCESS_TYPE.PRIVATE
      plaid: false,
      shrVis: false,
    } as any;

    let container: HTMLElement | null = null;
    await act(async () => {
      ({ container } = render(
        <BudgetSharingSection
          budget={privateBudget}
          isOwner={true}
          hasUsername={true}
          currentUserId={SOLE_OWNER_USER_ID}
          onOpenProfileEdit={vi.fn()}
        />,
      ));
    });

    const accessSelect = container!.querySelector(
      'select.access-level-select',
    ) as HTMLSelectElement;
    expect(accessSelect).toBeDefined();

    await act(async () => {
      fireEvent.change(accessSelect, { target: { value: 'public' } });
    });

    expect(mockPresentAlert).toHaveBeenCalledTimes(1);
    const args = mockPresentAlert.mock.calls[0][0];
    expect(args.header).toBe('Make Budget Public');
    expect(args.message).toContain(
      'bank merchant names on flows will be hidden from viewers',
    );
    expect(args.message).not.toContain('on items');
  });
});
