/**
 * BuildReviewModal - the D10 Build review flow (receipt-first workflow,
 * slice 6). Covers: rendering from both payload modes, the checkable rows
 * with editable amounts and basis lines, the explicit paying-account step
 * (apply stays disabled until the account is resolved), edited amounts
 * reaching the apply request as integer cents, revisions-only applies that
 * skip the account step, and the accounts fetch error + retry path.
 *
 * CurrencyInput and NumberUtils are REAL here on purpose: the
 * "edited amounts in cents" tests exercise the actual parse path
 * (text -> validateCurrency -> currencyToMinorUnits), not a mock of it.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type {
  ProposalBasis,
  ReceiptBudgetProposal,
} from '@my-eb-app/shared/schemas/budget-tracker';

const { mockRequestOrThrow, mockApply, mockGetAccounts, modalProps } =
  vi.hoisted(() => ({
    mockRequestOrThrow: vi.fn(),
    mockApply: vi.fn(),
    mockGetAccounts: vi.fn(),
    // The latest props StandardModalLayout received, for asserting handler
    // behavior (e.g. a failed apply REJECTS so the real layout can toast it).
    modalProps: {
      current: null as null | {
        onSave?: () => Promise<void>;
        saveDisabled?: boolean;
      },
    },
  }));

vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({
    requestOrThrow: mockRequestOrThrow,
    request: vi.fn(),
  }),
}));

vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({
    budgetTrackerService: { getAccounts: mockGetAccounts },
  }),
}));

vi.mock('../services/ReceiptApiService', () => ({
  receiptApiService: { applyBudgetProposal: mockApply },
}));

// StandardModalLayout is mocked to expose the toolbar buttons (Save/Next/
// Back) with their disabled state, so the flow-control contract is
// assertable without booting Ionic's modal stack.
vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({
    isOpen,
    title,
    children,
    onSave,
    saveDisabled,
    hideSave,
    onNext,
    nextDisabled,
    onBack,
  }: {
    isOpen: boolean;
    title: string;
    children: React.ReactNode;
    onSave?: () => void;
    saveDisabled?: boolean;
    hideSave?: boolean;
    onNext?: () => void;
    nextDisabled?: boolean;
    onBack?: () => void;
  }) => {
    modalProps.current = {
      onSave: onSave as () => Promise<void>,
      saveDisabled,
    };
    if (!isOpen) return null;
    // The real layout wraps async handlers with catch + toast; mirror the
    // catch here so a rejection test never leaks an unhandled rejection.
    const guarded = (fn?: () => void | Promise<void>) => () =>
      void Promise.resolve(fn?.()).catch(() => {});
    return (
      <div data-testid="modal">
        <h1>{title}</h1>
        {onNext && (
          <button
            data-testid="modal-next"
            disabled={nextDisabled}
            onClick={guarded(onNext)}
          >
            Next
          </button>
        )}
        {onBack && (
          <button data-testid="modal-back" onClick={guarded(onBack)}>
            Back
          </button>
        )}
        {onSave && !hideSave && (
          <button
            data-testid="modal-save"
            disabled={saveDisabled}
            onClick={guarded(onSave)}
          >
            Save
          </button>
        )}
        {children}
      </div>
    );
  },
}));

// FieldLabel renders its label and records whether the info popover is
// populated (the UI conformance contract requires it on entry fields).
vi.mock('@/core/components/FieldLabel', () => ({
  default: ({ label, info }: { label: string; info?: unknown }) => (
    <div data-testid="field-label" data-has-info={info ? 'yes' : 'no'}>
      {label}
    </div>
  ),
}));

vi.mock('@/core/components/DelayedSpinner', () => ({
  default: () => <div data-testid="delayed-spinner" />,
}));

vi.mock('@ionic/react', async () => {
  const ReactModule = await import('react');
  const RadioCtx = ReactModule.createContext<{
    value: string;
    onIonChange?: (e: { detail: { value: string } }) => void;
  } | null>(null);
  return {
    IonButton: ({ children, onClick, ...p }: any) => (
      <button data-testid={p['data-testid']} onClick={onClick}>
        {children}
      </button>
    ),
    IonItem: ({ children }: any) => <div>{children}</div>,
    IonList: ({ children }: any) => <div>{children}</div>,
    IonNote: ({ children, className }: any) => (
      <span className={className}>{children}</span>
    ),
    IonText: ({ children }: any) => <span>{children}</span>,
    IonInput: (p: any) => (
      <input
        aria-label={p['aria-label']}
        data-testid={p['data-testid']}
        value={p.value ?? ''}
        disabled={p.disabled}
        placeholder={p.placeholder}
        onChange={(e) =>
          p.onIonInput?.({
            detail: { value: e.target.value },
            target: { value: e.target.value },
          })
        }
        onBlur={(e) => p.onIonBlur?.({ target: { value: e.target.value } })}
      />
    ),
    IonCheckbox: (p: any) => (
      <input
        type="checkbox"
        aria-label={p['aria-label']}
        data-testid={p['data-testid']}
        checked={!!p.checked}
        onChange={(e) =>
          p.onIonChange?.({ detail: { checked: e.target.checked } })
        }
      />
    ),
    IonRadioGroup: ({ value, onIonChange, children }: any) => (
      <RadioCtx.Provider value={{ value, onIonChange }}>
        <div data-testid="radio-group">{children}</div>
      </RadioCtx.Provider>
    ),
    IonRadio: ({ value, children, ...p }: any) => (
      <RadioCtx.Consumer>
        {(ctx) => (
          <button
            type="button"
            data-testid={p['data-testid']}
            aria-label={p['aria-label']}
            aria-pressed={ctx?.value === value}
            onClick={() => ctx?.onIonChange?.({ detail: { value } })}
          >
            {children}
          </button>
        )}
      </RadioCtx.Consumer>
    ),
  };
});

import BuildReviewModal, {
  rowsFromProposal,
  describeBasisLine,
  amountCentsFromText,
} from './BuildReviewModal';
import { lastReviewedReceiptCount } from '../utils/buildReviewMarkers';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const basisEarly: ProposalBasis = {
  receipts: 8,
  firstDate: '2026-07-15',
  lastDate: '2026-08-05',
  spanDays: 22,
  method: 'early',
  months: 0,
};

const basisMedian: ProposalBasis = {
  receipts: 23,
  firstDate: '2026-02-01',
  lastDate: '2026-08-05',
  spanDays: 186,
  method: 'median',
  months: 5,
};

const readyProposal: ReceiptBudgetProposal = {
  state: 'ready',
  cur: 'USD',
  progress: { receipts: 12, spanDays: 22, proposableDepartments: 2 },
  proposals: [
    {
      dept: 'produce',
      name: 'Produce',
      amountCents: 45000,
      observedTotalCents: 32100,
      basis: basisEarly,
    },
    {
      dept: 'household',
      name: 'Household',
      amountCents: 12000,
      observedTotalCents: 9000,
      basis: basisMedian,
    },
  ],
  update: null,
};

const FLOW_ID = '11111111-1111-4111-8111-111111111111';
const SCHEDULE_ID = '22222222-2222-4222-8222-222222222222';

const builtProposal: ReceiptBudgetProposal = {
  state: 'built',
  cur: 'USD',
  progress: { receipts: 40, spanDays: 190, proposableDepartments: 3 },
  proposals: [],
  update: {
    newCategories: [
      {
        dept: 'pet',
        name: 'Pet',
        amountCents: 6000,
        observedTotalCents: 5100,
        basis: basisEarly,
      },
    ],
    amountRevisions: [
      {
        dept: 'produce',
        categoryName: 'Produce',
        categoryId: 'cat-1',
        flowId: FLOW_ID,
        flowName: 'Produce',
        scheduleId: SCHEDULE_ID,
        currentAmountCents: 40000,
        proposedAmountCents: 45000,
        basis: basisMedian,
      },
    ],
  },
};

const collectingProposal: ReceiptBudgetProposal = {
  state: 'collecting',
  cur: 'USD',
  progress: { receipts: 3, spanDays: 4, proposableDepartments: 0 },
  proposals: [],
  update: null,
};

function renderModal(
  proposal: ReceiptBudgetProposal,
  overrides: Partial<React.ComponentProps<typeof BuildReviewModal>> = {},
) {
  const onClose = vi.fn();
  const onApplied = vi.fn();
  const utils = render(
    <BuildReviewModal
      isOpen
      onClose={onClose}
      budgetId="b-1"
      proposal={proposal}
      onApplied={onApplied}
      {...overrides}
    />,
  );
  return { ...utils, onClose, onApplied };
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  mockGetAccounts.mockResolvedValue([]);
  // The real orchestration seam: execute the API function with opts so the
  // correlationId pass-through is exercised, and return its result.
  mockRequestOrThrow.mockImplementation(
    async (fn: (opts: { correlationId: string }) => Promise<unknown>) =>
      fn({ correlationId: 'corr-1' }),
  );
  mockApply.mockResolvedValue({
    accountId: 'a-new',
    accountCreated: true,
    createdCategories: 2,
    reusedCategories: 0,
    createdFlows: 2,
    revisedFlows: 0,
    skipped: [],
  });
});

// ---------------------------------------------------------------------------
// D6 last-reviewed marker
// ---------------------------------------------------------------------------

describe('last-reviewed marker (D6)', () => {
  it('opening the review records the payload receipt count for this budget', () => {
    expect(lastReviewedReceiptCount('b-1')).toBeNull();
    renderModal(readyProposal);
    expect(lastReviewedReceiptCount('b-1')).toBe(12);
  });

  it('every surface flows through here: an update-mode open advances the baseline', () => {
    renderModal(builtProposal);
    expect(lastReviewedReceiptCount('b-1')).toBe(40);
  });

  it('a closed modal records nothing', () => {
    renderModal(readyProposal, { isOpen: false });
    expect(lastReviewedReceiptCount('b-1')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

describe('rowsFromProposal', () => {
  it('ready: one category row per proposal, in payload order', () => {
    const rows = rowsFromProposal(readyProposal);
    expect(rows.map((r) => r.key)).toEqual(['cat:produce', 'cat:household']);
    expect(rows[0]).toMatchObject({
      kind: 'category',
      dept: 'produce',
      name: 'Produce',
      proposedAmountCents: 45000,
    });
  });

  it('built: new categories first, then revisions with their flow chain', () => {
    const rows = rowsFromProposal(builtProposal);
    expect(rows.map((r) => r.key)).toEqual(['cat:pet', `rev:${FLOW_ID}`]);
    expect(rows[1]).toMatchObject({
      kind: 'revision',
      flowId: FLOW_ID,
      scheduleId: SCHEDULE_ID,
      currentAmountCents: 40000,
      proposedAmountCents: 45000,
    });
  });

  it('collecting and built-without-update have nothing to review', () => {
    expect(rowsFromProposal(collectingProposal)).toEqual([]);
    expect(rowsFromProposal({ ...builtProposal, update: null })).toEqual([]);
  });
});

describe('describeBasisLine', () => {
  it('early estimate under two weeks reads in days', () => {
    expect(
      describeBasisLine({ ...basisEarly, spanDays: 12, receipts: 1 }),
    ).toBe('Early estimate from 1 receipt across 12 days.');
  });

  it('early estimate from two weeks reads in weeks', () => {
    expect(describeBasisLine(basisEarly)).toBe(
      'Early estimate from 8 receipts across 3 weeks.',
    );
  });

  it('median reads in full months and names the method honestly', () => {
    expect(describeBasisLine(basisMedian)).toBe(
      'From 23 receipts across 5 full months. The amount is the middle month.',
    );
  });
});

describe('amountCentsFromText', () => {
  it('parses currency text to integer cents through NumberUtils', () => {
    expect(amountCentsFromText('$123.45', 'USD')).toBe(12345);
    expect(amountCentsFromText('450', 'USD')).toBe(45000);
  });

  it('rejects empty and invalid text as null', () => {
    expect(amountCentsFromText('', 'USD')).toBeNull();
    expect(amountCentsFromText('   ', 'USD')).toBeNull();
    expect(amountCentsFromText('abc', 'USD')).toBeNull();
    expect(amountCentsFromText('$1.234', 'USD')).toBeNull();
  });

  it('an unknown currency code reads as "not a valid amount", never a crash', () => {
    expect(amountCentsFromText('5', 'NOPE')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Render from payload (ready mode)
// ---------------------------------------------------------------------------

describe('initial build (state ready)', () => {
  it('renders every proposal as a checked row with formatted amount and basis line', () => {
    renderModal(readyProposal);

    expect(screen.getByText('Build from Receipts')).toBeTruthy();
    expect(screen.getByText('Produce')).toBeTruthy();
    expect(screen.getByText('Household')).toBeTruthy();

    const produceCheck = screen.getByTestId(
      'build-row-check-cat:produce',
    ) as HTMLInputElement;
    expect(produceCheck.checked).toBe(true);

    const produceAmount = screen.getByTestId(
      'build-row-amount-cat:produce',
    ) as HTMLInputElement;
    expect(produceAmount.value).toBe('$450.00');

    expect(
      screen.getByText('Early estimate from 8 receipts across 3 weeks.'),
    ).toBeTruthy();
    expect(
      screen.getByText(
        'From 23 receipts across 5 full months. The amount is the middle month.',
      ),
    ).toBeTruthy();
  });

  it('section label carries a populated info popover (UI contract)', () => {
    renderModal(readyProposal);
    const labels = screen.getAllByTestId('field-label');
    const proposed = labels.find(
      (l) => l.textContent === 'Proposed Categories',
    );
    expect(proposed?.getAttribute('data-has-info')).toBe('yes');
  });

  it('category selections need the account step: Next shown, Save hidden', () => {
    renderModal(readyProposal);
    expect(screen.getByTestId('modal-next')).toBeTruthy();
    expect(screen.queryByTestId('modal-save')).toBeNull();
  });

  it('unchecking every row leaves no way forward (no Next, Save disabled)', () => {
    renderModal(readyProposal);
    fireEvent.click(screen.getByTestId('build-row-check-cat:produce'));
    fireEvent.click(screen.getByTestId('build-row-check-cat:household'));
    // No category selection means no account step, so the flow collapses to
    // a single Save, which nothing-selected keeps disabled.
    expect(screen.queryByTestId('modal-next')).toBeNull();
    expect(
      (screen.getByTestId('modal-save') as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('an invalid or zero amount on a selected row disables Next', () => {
    renderModal(readyProposal);
    const amount = screen.getByTestId('build-row-amount-cat:produce');
    fireEvent.change(amount, { target: { value: 'abc' } });
    expect(
      (screen.getByTestId('modal-next') as HTMLButtonElement).disabled,
    ).toBe(true);
    fireEvent.change(amount, { target: { value: '0' } });
    expect(
      (screen.getByTestId('modal-next') as HTMLButtonElement).disabled,
    ).toBe(true);
    fireEvent.change(amount, { target: { value: '$450.00' } });
    expect(
      (screen.getByTestId('modal-next') as HTMLButtonElement).disabled,
    ).toBe(false);
  });

  it('an unchecked row with a broken amount does not block the build', () => {
    renderModal(readyProposal);
    const amount = screen.getByTestId('build-row-amount-cat:household');
    fireEvent.change(amount, { target: { value: 'abc' } });
    fireEvent.click(screen.getByTestId('build-row-check-cat:household'));
    expect(
      (screen.getByTestId('modal-next') as HTMLButtonElement).disabled,
    ).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// The paying-account step (D10: never inferred)
// ---------------------------------------------------------------------------

describe('paying-account step', () => {
  it('with no accounts: the new-account form, and apply stays disabled until named', async () => {
    renderModal(readyProposal);
    await waitFor(() => expect(mockGetAccounts).toHaveBeenCalledWith('b-1'));

    fireEvent.click(screen.getByTestId('modal-next'));
    const nameInput = await screen.findByTestId('build-account-name');

    const save = screen.getByTestId('modal-save') as HTMLButtonElement;
    expect(save.disabled).toBe(true); // account not resolved yet

    fireEvent.change(nameInput, { target: { value: 'Everyday Checking' } });
    expect(save.disabled).toBe(false); // balance prefills to $0.00

    // Clearing the starting balance un-resolves the account again.
    fireEvent.change(screen.getByTestId('build-account-balance'), {
      target: { value: '' },
    });
    expect(save.disabled).toBe(true);
  });

  it('with existing accounts: nothing preselected; apply enables on an explicit pick', async () => {
    mockGetAccounts.mockResolvedValue([
      { id: 'a-1', nm: 'Checking', bal: 125000 },
      { id: 'a-2', nm: 'Savings', bal: 400000 },
    ]);
    renderModal(readyProposal);

    fireEvent.click(screen.getByTestId('modal-next'));
    await screen.findByTestId('build-account-a-1');

    expect(screen.getByText('$1,250.00')).toBeTruthy();
    const save = screen.getByTestId('modal-save') as HTMLButtonElement;
    expect(save.disabled).toBe(true);

    fireEvent.click(screen.getByTestId('build-account-a-1'));
    expect(save.disabled).toBe(false);

    // The new-account form only appears when "New account" is chosen.
    expect(screen.queryByTestId('build-account-name')).toBeNull();
    fireEvent.click(screen.getByTestId('build-account-new'));
    expect(screen.getByTestId('build-account-name')).toBeTruthy();
    expect(save.disabled).toBe(true); // switched to new, name empty again
  });

  it('Back returns to the rows step', async () => {
    renderModal(readyProposal);
    fireEvent.click(screen.getByTestId('modal-next'));
    await screen.findByTestId('build-account-name');
    fireEvent.click(screen.getByTestId('modal-back'));
    expect(screen.getByTestId('build-row-check-cat:produce')).toBeTruthy();
  });

  it('a failed accounts load shows the recoverable error, and retry heals it', async () => {
    mockGetAccounts
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce([]);
    renderModal(readyProposal);

    fireEvent.click(screen.getByTestId('modal-next'));
    await screen.findByTestId('build-accounts-error');

    fireEvent.click(screen.getByTestId('build-accounts-retry'));
    await screen.findByTestId('build-account-name');
    expect(mockGetAccounts).toHaveBeenCalledTimes(2);
  });
});

// ---------------------------------------------------------------------------
// Apply (edited amounts in integer cents, correlation pass-through)
// ---------------------------------------------------------------------------

describe('apply', () => {
  it('sends the confirmed rows with EDITED amounts as integer cents plus the new account', async () => {
    renderModal(readyProposal);

    fireEvent.change(screen.getByTestId('build-row-amount-cat:produce'), {
      target: { value: '$123.45' },
    });
    fireEvent.click(screen.getByTestId('modal-next'));
    const nameInput = await screen.findByTestId('build-account-name');
    fireEvent.change(nameInput, { target: { value: '  Everyday Checking  ' } });
    fireEvent.change(screen.getByTestId('build-account-balance'), {
      target: { value: '$25.00' },
    });
    fireEvent.click(screen.getByTestId('modal-save'));

    await waitFor(() => expect(mockApply).toHaveBeenCalledTimes(1));
    expect(mockApply).toHaveBeenCalledWith(
      'b-1',
      {
        selections: [
          { kind: 'category', dept: 'produce', amountCents: 12345 },
          { kind: 'category', dept: 'household', amountCents: 12000 },
        ],
        account: { kind: 'new', nm: 'Everyday Checking', balCents: 2500 },
      },
      { correlationId: 'corr-1' },
    );
    expect(mockRequestOrThrow).toHaveBeenCalledWith(expect.any(Function), {
      context: 'build the budget from receipts',
      awaitSSEConfirmation: true,
      showErrorToast: false,
    });
  });

  it('an existing-account pick applies with its id and no new-account payload', async () => {
    mockGetAccounts.mockResolvedValue([
      { id: 'a-1', nm: 'Checking', bal: 125000 },
    ]);
    const { onClose, onApplied } = renderModal(readyProposal);

    fireEvent.click(screen.getByTestId('modal-next'));
    await screen.findByTestId('build-account-a-1');
    fireEvent.click(screen.getByTestId('build-account-a-1'));
    fireEvent.click(screen.getByTestId('modal-save'));

    await waitFor(() => expect(mockApply).toHaveBeenCalledTimes(1));
    const request = mockApply.mock.calls[0][1];
    expect(request.account).toEqual({ kind: 'existing', id: 'a-1' });
    expect(onApplied).toHaveBeenCalledWith(
      expect.objectContaining({ accountCreated: true }),
    );
    expect(onClose).toHaveBeenCalled();
  });

  it('a failed apply REJECTS to the layout (which owns the toast) and never closes', async () => {
    mockApply.mockRejectedValue(new Error('Refresh and review.'));
    const { onClose, onApplied } = renderModal(readyProposal);

    fireEvent.click(screen.getByTestId('modal-next'));
    const nameInput = await screen.findByTestId('build-account-name');
    fireEvent.change(nameInput, { target: { value: 'Checking' } });

    // Drive the handler the layout receives: the rejection must propagate
    // (no local try/catch, per the modal rules) so the real layout toasts it.
    await expect(modalProps.current?.onSave?.()).rejects.toThrow(
      'Refresh and review.',
    );
    expect(onApplied).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Update mode (state built)
// ---------------------------------------------------------------------------

describe('update mode (state built)', () => {
  it('renders new-category and amount-update sections with the current amount disclosed', () => {
    renderModal(builtProposal);

    expect(screen.getByText('Update from Receipts')).toBeTruthy();
    const labels = screen
      .getAllByTestId('field-label')
      .map((l) => l.textContent);
    expect(labels).toContain('New Categories');
    expect(labels).toContain('Amount Updates');
    expect(screen.getByText('Currently $400.00 each month.')).toBeTruthy();

    const revisionAmount = screen.getByTestId(
      `build-row-amount-rev:${FLOW_ID}`,
    ) as HTMLInputElement;
    expect(revisionAmount.value).toBe('$450.00');
  });

  it('revisions only: no account step, Save applies directly without an account', async () => {
    renderModal(builtProposal);

    // Uncheck the new category; only the revision remains selected.
    fireEvent.click(screen.getByTestId('build-row-check-cat:pet'));
    expect(screen.queryByTestId('modal-next')).toBeNull();

    fireEvent.click(screen.getByTestId('modal-save'));
    await waitFor(() => expect(mockApply).toHaveBeenCalledTimes(1));
    expect(mockApply).toHaveBeenCalledWith(
      'b-1',
      {
        selections: [
          {
            kind: 'revision',
            flowId: FLOW_ID,
            scheduleId: SCHEDULE_ID,
            amountCents: 45000,
          },
        ],
      },
      { correlationId: 'corr-1' },
    );
    expect(mockRequestOrThrow).toHaveBeenCalledWith(expect.any(Function), {
      context: 'update the budget from receipts',
      awaitSSEConfirmation: true,
      showErrorToast: false,
    });
  });

  it('a selected new category brings the account step back', () => {
    renderModal(builtProposal);
    expect(screen.getByTestId('modal-next')).toBeTruthy();
    expect(screen.queryByTestId('modal-save')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Defensive states
// ---------------------------------------------------------------------------

describe('nothing to review', () => {
  it('a collecting payload renders the empty note with apply disabled', () => {
    renderModal(collectingProposal);
    expect(screen.getByTestId('build-review-empty')).toBeTruthy();
    expect(
      (screen.getByTestId('modal-save') as HTMLButtonElement).disabled,
    ).toBe(true);
  });
});

describe('close and reopen', () => {
  it('reopening re-initializes the review from the proposal (edits do not leak)', async () => {
    const { rerender } = renderModal(readyProposal);

    fireEvent.change(screen.getByTestId('build-row-amount-cat:produce'), {
      target: { value: '$999.00' },
    });
    fireEvent.click(screen.getByTestId('build-row-check-cat:household'));

    // Close, then reopen: state must reset to the payload's proposals.
    rerender(
      <BuildReviewModal
        isOpen={false}
        onClose={vi.fn()}
        budgetId="b-1"
        proposal={readyProposal}
      />,
    );
    expect(screen.queryByTestId('modal')).toBeNull();

    rerender(
      <BuildReviewModal
        isOpen
        onClose={vi.fn()}
        budgetId="b-1"
        proposal={readyProposal}
      />,
    );
    const amount = screen.getByTestId(
      'build-row-amount-cat:produce',
    ) as HTMLInputElement;
    expect(amount.value).toBe('$450.00');
    const household = screen.getByTestId(
      'build-row-check-cat:household',
    ) as HTMLInputElement;
    expect(household.checked).toBe(true);
    // Accounts are re-fetched for the fresh session.
    await waitFor(() => expect(mockGetAccounts).toHaveBeenCalledTimes(2));
  });
});
