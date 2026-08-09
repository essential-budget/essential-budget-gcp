/**
 * BuildReviewModal - the S7 Sync review flow (v2 AI Sync engine). Covers:
 * normalizing the proposal into the five row sections, the cadence /
 * placement / sources / basis / history disclosures per row, checkbox
 * semantics (nothing applies unconfirmed; removals opt-in), the explicit
 * paying-account step (needed only when a flow is created), the ONE apply
 * request (confirmed flows + their implied rules + checked routes/skips +
 * update-mode selections, all integer cents), and the accounts fetch error +
 * retry path.
 *
 * CurrencyInput and NumberUtils are REAL here on purpose: the
 * "edited amounts in cents" tests exercise the actual parse path
 * (text -> validateCurrency -> currencyToMinorUnits), not a mock of it.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type {
  ApplyReceiptSyncProposalRequest,
  ReceiptSyncProposal,
  SyncFlowBasis,
} from '@my-eb-app/shared/schemas/budget-tracker';

const {
  mockRequestOrThrow,
  mockApply,
  mockGetAccounts,
  mockGetCategories,
  mockGetFlows,
  modalProps,
} = vi.hoisted(() => ({
  mockRequestOrThrow: vi.fn(),
  mockApply: vi.fn(),
  mockGetAccounts: vi.fn(),
  mockGetCategories: vi.fn(),
  mockGetFlows: vi.fn(),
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
    budgetTrackerService: {
      getAccounts: mockGetAccounts,
      getCategories: mockGetCategories,
      getFlows: mockGetFlows,
    },
  }),
}));

vi.mock('../services/ReceiptApiService', () => ({
  receiptApiService: { applySyncProposal: mockApply },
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

// FieldLabel renders its label, records whether the info popover is populated
// (the UI conformance contract requires it on entry fields), and exposes the
// popover text so a section's promises can be asserted, not just counted.
vi.mock('@/core/components/FieldLabel', () => ({
  default: ({ label, info }: { label: string; info?: unknown }) => (
    <div
      data-testid="field-label"
      data-has-info={info ? 'yes' : 'no'}
      data-info={typeof info === 'string' ? info : ''}
    >
      {label}
    </div>
  ),
}));

vi.mock('@/core/components/DelayedSpinner', () => ({
  default: () => <div data-testid="delayed-spinner" />,
}));

// The shared HelpAccordion needs Ionic's accordion components, which this
// file's narrowed @ionic/react mock deliberately does not carry. The stub keeps
// its title and body assertable.
vi.mock('@/core/components/HelpAccordion', () => ({
  HelpAccordion: ({
    title,
    children,
  }: {
    title: string;
    children: React.ReactNode;
  }) => (
    <div data-testid="help-accordion" data-title={title}>
      {children}
    </div>
  ),
}));

vi.mock('@/core/components/Icon', () => ({
  Icon: () => <span data-testid="icon" />,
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
  rowsFromSyncProposal,
  describePlacement,
  describeSources,
  type BuildReviewRow,
} from './BuildReviewModal';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const FLOW_ID = '11111111-1111-4111-8111-111111111111';
const SCHEDULE_ID = '22222222-2222-4222-8222-222222222222';
const OBSOLETE_FLOW_ID = '33333333-3333-4333-8333-333333333333';
const OBSOLETE_SCHEDULE_ID = '44444444-4444-4444-8444-444444444444';

const basis = (overrides: Partial<SyncFlowBasis> = {}): SyncFlowBasis => ({
  receipts: 4,
  firstDate: '2026-05-05',
  lastDate: '2026-08-01',
  coveredPeriods: 2,
  periodTotalsCents: [5000, 2000],
  observedTotalCents: 10000,
  ...overrides,
});

/** Full build + update proposal: two flows (one in a NEW category with a
 * History preview, one in an existing category), a route to an existing
 * flow, a skip verdict, one revision, one removal. */
const fullProposal: ReceiptSyncProposal = {
  residueHash: 'hash-1',
  model: 'fake-pro',
  cur: 'USD',
  newCategories: [
    { ref: 1, name: 'Groceries', parentCategoryId: null, parentRef: null },
  ],
  flows: [
    {
      ref: 1,
      name: 'Fresh Mart',
      categoryId: null,
      newCategoryRef: 1,
      cadence: 'monthly',
      amountBasis: 'variable',
      amountCents: 3500,
      basis: basis(),
      history: { backdatedEvents: 2, resolvedPeriods: 2 },
    },
    {
      ref: 2,
      name: 'Water Bill',
      categoryId: 'cat-util',
      newCategoryRef: null,
      cadence: 'quarterly',
      amountBasis: 'fixed',
      amountCents: 9000,
      basis: basis({ receipts: 2, coveredPeriods: 1 }),
      history: { backdatedEvents: 0, resolvedPeriods: 0 },
    },
  ],
  rules: [
    {
      kind: 'merchant',
      key: 'FRESHMART',
      name: 'Fresh Mart',
      existingFlowId: null,
      newFlowRef: 1,
    },
    {
      kind: 'product',
      key: 'protein-bars',
      name: 'Protein Bars',
      existingFlowId: null,
      newFlowRef: 1,
    },
    {
      kind: 'merchant',
      key: 'WATERCO',
      name: 'Water Co',
      existingFlowId: null,
      newFlowRef: 2,
    },
    {
      kind: 'merchant',
      key: 'TARGET',
      name: 'Target',
      existingFlowId: 'flow-house',
      newFlowRef: null,
    },
    {
      kind: 'merchant',
      key: 'IKEA',
      name: 'IKEA',
      existingFlowId: null,
      newFlowRef: null,
    },
  ],
  update: {
    amountRevisions: [
      {
        flowId: FLOW_ID,
        flowName: 'Produce',
        categoryId: 'cat-prod',
        categoryName: 'Produce',
        scheduleId: SCHEDULE_ID,
        cadence: 'monthly',
        currentAmountCents: 40000,
        proposedAmountCents: 45000,
        basis: basis({ receipts: 9, coveredPeriods: 3 }),
      },
    ],
    obsoleteFlows: [
      {
        flowId: OBSOLETE_FLOW_ID,
        flowName: 'Bakery',
        categoryId: 'cat-bak',
        categoryName: 'Bakery',
        scheduleId: OBSOLETE_SCHEDULE_ID,
        cadence: 'monthly',
        currentAmountCents: 8000,
        lastReceiptDate: '2026-04-02',
        quietPeriods: 2,
      },
    ],
  },
};

/** Update-only proposal: nothing new to build (no account step needed). */
const updateOnlyProposal: ReceiptSyncProposal = {
  ...fullProposal,
  newCategories: [],
  flows: [],
  rules: [],
};

const emptyProposal: ReceiptSyncProposal = {
  ...fullProposal,
  newCategories: [],
  flows: [],
  rules: [],
  update: { amountRevisions: [], obsoleteFlows: [] },
};

function renderModal(
  proposal: ReceiptSyncProposal,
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

const appliedResult = () => ({
  accountId: 'a-new',
  accountCreated: true,
  createdCategories: 1,
  reusedCategories: 0,
  createdFlows: 2,
  adoptedFlows: 0,
  revisedFlows: 1,
  removedFlows: 0,
  rulesWritten: 5,
  skipped: [],
  backfill: {
    postedTransactions: 4,
    resolvedPeriods: 2,
    attachedReceipts: 4,
    droppedReceipts: 0,
  },
});

const lastApplyRequest = (): ApplyReceiptSyncProposalRequest =>
  mockApply.mock.calls[mockApply.mock.calls.length - 1][1];

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  mockGetAccounts.mockResolvedValue([]);
  mockGetCategories.mockResolvedValue([
    { id: 'cat-util', nm: 'Utilities' },
    { id: 'cat-prod', nm: 'Produce' },
  ]);
  mockGetFlows.mockResolvedValue([{ id: 'flow-house', nm: 'Household' }]);
  // The real orchestration seam: execute the API function with opts so the
  // correlationId pass-through is exercised, and return its result.
  mockRequestOrThrow.mockImplementation(
    async (fn: (opts: { correlationId: string }) => Promise<unknown>) =>
      fn({ correlationId: 'corr-1' }),
  );
  mockApply.mockResolvedValue(appliedResult());
});

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

describe('rowsFromSyncProposal', () => {
  it('normalizes flows, routes, skips, revisions, removals - in that order', () => {
    const rows = rowsFromSyncProposal(fullProposal);
    expect(rows.map((row) => row.kind)).toEqual([
      'flow',
      'flow',
      'route',
      'skip',
      'revision',
      'removal',
    ]);
    expect(rows.map((row) => row.key)).toEqual([
      'flow:1',
      'flow:2',
      'route:merchant:TARGET',
      'skip:merchant:IKEA',
      `rev:${FLOW_ID}`,
      `del:${OBSOLETE_FLOW_ID}`,
    ]);
  });

  it('aggregates each flow row sources from the rules feeding it', () => {
    const rows = rowsFromSyncProposal(fullProposal);
    const flow1 = rows[0] as Extract<BuildReviewRow, { kind: 'flow' }>;
    const flow2 = rows[1] as Extract<BuildReviewRow, { kind: 'flow' }>;
    expect(flow1.sources).toEqual(['Fresh Mart', 'Protein Bars']);
    expect(flow2.sources).toEqual(['Water Co']);
  });
});

describe('describePlacement', () => {
  const flowRow = (
    overrides: Partial<Extract<BuildReviewRow, { kind: 'flow' }>>,
  ) =>
    ({
      ...rowsFromSyncProposal(fullProposal)[0],
      ...overrides,
    }) as Extract<BuildReviewRow, { kind: 'flow' }>;
  const names = new Map([
    ['cat-util', 'Utilities'],
    ['cat-top', 'Housing'],
  ]);

  it('resolves an existing category by name, with a graceful fallback', () => {
    expect(
      describePlacement(
        flowRow({ categoryId: 'cat-util', newCategoryRef: null }),
        fullProposal,
        names,
      ),
    ).toBe('In your Utilities category.');
    expect(
      describePlacement(
        flowRow({ categoryId: 'cat-unknown', newCategoryRef: null }),
        fullProposal,
        names,
      ),
    ).toBe('In an existing category.');
  });

  it('names an appended category, including its parent when it has one', () => {
    expect(describePlacement(flowRow({}), fullProposal, names)).toBe(
      'New category: Groceries.',
    );
    const withParent: ReceiptSyncProposal = {
      ...fullProposal,
      newCategories: [
        {
          ref: 1,
          name: 'Electric',
          parentCategoryId: 'cat-top',
          parentRef: null,
        },
      ],
    };
    expect(describePlacement(flowRow({}), withParent, names)).toBe(
      'New category: Housing > Electric.',
    );
    const withNewParent: ReceiptSyncProposal = {
      ...fullProposal,
      newCategories: [
        { ref: 1, name: 'Electric', parentCategoryId: null, parentRef: 2 },
        { ref: 2, name: 'Utilities', parentCategoryId: null, parentRef: null },
      ],
    };
    expect(describePlacement(flowRow({}), withNewParent, names)).toBe(
      'New category: Utilities > Electric.',
    );
  });
});

describe('describeSources', () => {
  it('reads naturally at every count', () => {
    expect(describeSources([])).toBeNull();
    expect(describeSources(['Walmart'])).toBe('From Walmart.');
    expect(describeSources(['Walmart', 'Target'])).toBe(
      'From Walmart and Target.',
    );
    expect(describeSources(['Walmart', 'Target', 'Costco', 'Aldi'])).toBe(
      'From Walmart, Target, and 2 more.',
    );
  });
});

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

describe('review rendering', () => {
  it('renders the five sections with checked rows (removals excepted)', async () => {
    renderModal(fullProposal);
    const labels = screen
      .getAllByTestId('field-label')
      .map((el) => el.textContent);
    expect(labels).toEqual([
      'New Budget Lines',
      'Adding to Existing Lines',
      'Not Budgeted',
      'Amount Updates',
      'No Longer in Your Receipts',
    ]);
    // Every section label carries a populated info popover (UI contract).
    for (const el of screen.getAllByTestId('field-label')) {
      expect(el.getAttribute('data-has-info')).toBe('yes');
    }
    expect(
      (screen.getByTestId('build-row-check-flow:1') as HTMLInputElement)
        .checked,
    ).toBe(true);
    expect(
      (
        screen.getByTestId(
          'build-row-check-route:merchant:TARGET',
        ) as HTMLInputElement
      ).checked,
    ).toBe(true);
    expect(
      (
        screen.getByTestId(
          'build-row-check-skip:merchant:IKEA',
        ) as HTMLInputElement
      ).checked,
    ).toBe(true);
    // Removals are the one destructive suggestion: opt-in, never pre-checked.
    expect(
      (
        screen.getByTestId(
          `build-row-check-del:${OBSOLETE_FLOW_ID}`,
        ) as HTMLInputElement
      ).checked,
    ).toBe(false);
  });

  // The removal path is the canonical `flowRepo.delete`, which preserves the
  // category and the history rows but CASCADES the transactions filed with
  // those past events (fk_tx_active_item) and ends undo on them. The info
  // popover once promised the transactions stayed, which would have talked a
  // user into deleting the very detail the History backfill filed for them.
  it('the removals popover does not promise the filed transactions survive', async () => {
    renderModal(fullProposal);
    const removals = screen
      .getAllByTestId('field-label')
      .find((el) => el.textContent === 'No Longer in Your Receipts');
    const info = removals?.getAttribute('data-info') ?? '';
    expect(info).toContain('deletes the budget line itself');
    expect(info).toContain('The category stays');
    expect(info).toContain(
      'the transactions filed with those past events go with the line',
    );
    expect(info).toContain('can no longer be undone');
    // The retired reassurance, in any spacing.
    expect(info.replace(/\s+/g, ' ')).not.toContain(
      'its transactions, and its history stay',
    );
  });

  it('a flow row shows cadence, placement, sources, basis, and the History preview', async () => {
    renderModal(fullProposal);
    expect(screen.getByTestId('build-row-cadence-flow:1').textContent).toBe(
      'each month',
    );
    expect(
      screen.getByText('2 past months of receipts will be added to History.'),
    ).toBeTruthy();
    expect(screen.getByText('From Fresh Mart and Protein Bars.')).toBeTruthy();
    expect(screen.getByText('New category: Groceries.')).toBeTruthy();
    expect(
      screen.getByText(
        'From 4 receipts. The amount is the average of the last 2 full months.',
      ),
    ).toBeTruthy();
    // The second flow: existing category resolved by name, fixed basis, a
    // quarterly rhythm, and NO history line (nothing to backfill).
    await waitFor(() =>
      expect(screen.getByText('In your Utilities category.')).toBeTruthy(),
    );
    expect(screen.getByTestId('build-row-cadence-flow:2').textContent).toBe(
      'every 3 months',
    );
    expect(screen.queryByTestId('build-row-history-flow:2')).toBeNull();
  });

  it('a route row names the existing flow it feeds once names load', async () => {
    renderModal(fullProposal);
    await waitFor(() =>
      expect(
        screen.getByText('Adds its receipts to your Household line.'),
      ).toBeTruthy(),
    );
  });

  it('a revision row shows the current amount in its own cadence', () => {
    renderModal(fullProposal);
    expect(screen.getByText('Currently $400.00 each month.')).toBeTruthy();
  });

  it('a removal row shows the cadence-aware quiet line and the leaving amount', () => {
    renderModal(fullProposal);
    expect(
      screen.getByText(
        'No receipts in its last 2 months (last one 2026-04-02).',
      ),
    ).toBeTruthy();
    expect(
      screen.getByTestId(`build-row-amount-del:${OBSOLETE_FLOW_ID}`)
        .textContent,
    ).toContain('$80.00');
  });

  it('the explainer is honest about the AI, the amounts, and the credits', () => {
    renderModal(fullProposal);
    const accordion = screen.getByTestId('help-accordion');
    expect(accordion.getAttribute('data-title')).toBe(
      'How does syncing from receipts work?',
    );
    expect(accordion.textContent).toContain('artificial intelligence');
    expect(accordion.textContent).toContain(
      'The amounts are never from the model',
    );
    expect(accordion.textContent).toContain('uses up to 15 AI credits');
    expect(accordion.textContent).toContain(
      'syncing again with nothing new is free',
    );
  });

  it('an empty proposal renders the up-to-date state, not an empty form', () => {
    renderModal(emptyProposal);
    expect(screen.getByTestId('build-review-empty')).toBeTruthy();
    expect(modalProps.current?.saveDisabled).toBe(true);
  });

  it('failed name loads fall back to generic copy and never block the review', async () => {
    mockGetCategories.mockRejectedValue(new Error('offline'));
    mockGetFlows.mockRejectedValue(new Error('offline'));
    renderModal(fullProposal);
    // flow:2 places in an existing category; without names, generic copy.
    await waitFor(() =>
      expect(screen.getByText('In an existing category.')).toBeTruthy(),
    );
    expect(
      screen.getByText('Adds its receipts to an existing budget line.'),
    ).toBeTruthy();
    // The review still works end to end: the rows are all present.
    expect(screen.getByTestId('build-row-check-flow:1')).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// Flow control: account step
// ---------------------------------------------------------------------------

describe('paying-account step', () => {
  it('confirmed flows need the account step: Next shown, Save hidden', () => {
    renderModal(fullProposal);
    expect(screen.getByTestId('modal-next')).toBeTruthy();
    expect(screen.queryByTestId('modal-save')).toBeNull();
  });

  it('unchecking every flow removes the account step (routes/updates apply directly)', async () => {
    renderModal(fullProposal);
    fireEvent.click(screen.getByTestId('build-row-check-flow:1'));
    fireEvent.click(screen.getByTestId('build-row-check-flow:2'));
    await waitFor(() => expect(screen.queryByTestId('modal-next')).toBeNull());
    expect(screen.getByTestId('modal-save')).toBeTruthy();
  });

  it('update-only proposals skip the account step entirely', () => {
    renderModal(updateOnlyProposal);
    expect(screen.queryByTestId('modal-next')).toBeNull();
    expect(screen.getByTestId('modal-save')).toBeTruthy();
  });

  it('with no accounts: the new-account form, and apply stays disabled until named', async () => {
    renderModal(fullProposal);
    fireEvent.click(screen.getByTestId('modal-next'));
    await waitFor(() =>
      expect(screen.getByTestId('build-account-name')).toBeTruthy(),
    );
    expect(modalProps.current?.saveDisabled).toBe(true);
    fireEvent.change(screen.getByTestId('build-account-name'), {
      target: { value: 'Everyday Checking' },
    });
    await waitFor(() => expect(modalProps.current?.saveDisabled).toBe(false));
  });

  it('with existing accounts: nothing preselected; apply enables on an explicit pick', async () => {
    mockGetAccounts.mockResolvedValue([
      { id: 'acc-1', nm: 'Checking', bal: 120000 },
    ]);
    renderModal(fullProposal);
    fireEvent.click(screen.getByTestId('modal-next'));
    await waitFor(() =>
      expect(screen.getByTestId('build-account-acc-1')).toBeTruthy(),
    );
    expect(modalProps.current?.saveDisabled).toBe(true);
    fireEvent.click(screen.getByTestId('build-account-acc-1'));
    await waitFor(() => expect(modalProps.current?.saveDisabled).toBe(false));
  });

  it('a failed accounts load shows the recoverable error, and retry heals it', async () => {
    mockGetAccounts.mockRejectedValueOnce(new Error('offline'));
    mockGetAccounts.mockResolvedValueOnce([
      { id: 'acc-1', nm: 'Checking', bal: 120000 },
    ]);
    renderModal(fullProposal);
    fireEvent.click(screen.getByTestId('modal-next'));
    await waitFor(() =>
      expect(screen.getByTestId('build-accounts-error')).toBeTruthy(),
    );
    fireEvent.click(screen.getByTestId('build-accounts-retry'));
    await waitFor(() =>
      expect(screen.getByTestId('build-account-acc-1')).toBeTruthy(),
    );
  });
});

// ---------------------------------------------------------------------------
// Apply
// ---------------------------------------------------------------------------

describe('apply', () => {
  async function applyFull() {
    renderModal(fullProposal);
    // Opt in to the removal too.
    fireEvent.click(
      screen.getByTestId(`build-row-check-del:${OBSOLETE_FLOW_ID}`),
    );
    fireEvent.click(screen.getByTestId('modal-next'));
    await waitFor(() =>
      expect(screen.getByTestId('build-account-name')).toBeTruthy(),
    );
    fireEvent.change(screen.getByTestId('build-account-name'), {
      target: { value: 'Everyday Checking' },
    });
    await waitFor(() => expect(modalProps.current?.saveDisabled).toBe(false));
    fireEvent.click(screen.getByTestId('modal-save'));
    await waitFor(() => expect(mockApply).toHaveBeenCalledTimes(1));
  }

  it('sends ONE request: flows, implied + checked rules, revisions, removals, account', async () => {
    await applyFull();
    const request = lastApplyRequest();
    expect(request.residueHash).toBe('hash-1');
    expect(request.flows).toEqual([
      { ref: 1, amountCents: 3500 },
      { ref: 2, amountCents: 9000 },
    ]);
    // Confirmed flows imply their rules; the route and skip rows were
    // checked; order follows the proposal's rule order.
    expect(request.rules).toEqual([
      { kind: 'merchant', key: 'FRESHMART' },
      { kind: 'product', key: 'protein-bars' },
      { kind: 'merchant', key: 'WATERCO' },
      { kind: 'merchant', key: 'TARGET' },
      { kind: 'merchant', key: 'IKEA' },
    ]);
    expect(request.revisions).toEqual([
      { flowId: FLOW_ID, scheduleId: SCHEDULE_ID, amountCents: 45000 },
    ]);
    expect(request.removals).toEqual([
      { flowId: OBSOLETE_FLOW_ID, scheduleId: OBSOLETE_SCHEDULE_ID },
    ]);
    expect(request.account).toEqual({
      kind: 'new',
      nm: 'Everyday Checking',
      balCents: 0,
    });
  });

  it('an edited amount reaches the request as integer cents', async () => {
    renderModal(fullProposal);
    fireEvent.change(screen.getByTestId('build-row-amount-flow:1'), {
      target: { value: '$42.50' },
    });
    fireEvent.click(screen.getByTestId('modal-next'));
    await waitFor(() =>
      expect(screen.getByTestId('build-account-name')).toBeTruthy(),
    );
    fireEvent.change(screen.getByTestId('build-account-name'), {
      target: { value: 'Wallet' },
    });
    await waitFor(() => expect(modalProps.current?.saveDisabled).toBe(false));
    fireEvent.click(screen.getByTestId('modal-save'));
    await waitFor(() => expect(mockApply).toHaveBeenCalledTimes(1));
    expect(lastApplyRequest().flows).toContainEqual({
      ref: 1,
      amountCents: 4250,
    });
  });

  it('unchecking a flow drops it AND the rules that feed it (they re-enter later)', async () => {
    renderModal(fullProposal);
    fireEvent.click(screen.getByTestId('build-row-check-flow:1'));
    fireEvent.click(screen.getByTestId('modal-next'));
    await waitFor(() =>
      expect(screen.getByTestId('build-account-name')).toBeTruthy(),
    );
    fireEvent.change(screen.getByTestId('build-account-name'), {
      target: { value: 'Wallet' },
    });
    await waitFor(() => expect(modalProps.current?.saveDisabled).toBe(false));
    fireEvent.click(screen.getByTestId('modal-save'));
    await waitFor(() => expect(mockApply).toHaveBeenCalledTimes(1));
    const request = lastApplyRequest();
    expect(request.flows).toEqual([{ ref: 2, amountCents: 9000 }]);
    expect(request.rules).toEqual([
      { kind: 'merchant', key: 'WATERCO' },
      { kind: 'merchant', key: 'TARGET' },
      { kind: 'merchant', key: 'IKEA' },
    ]);
  });

  it('unchecked route and skip rows are NOT sent (nothing applies unconfirmed)', async () => {
    renderModal(updateOnlyProposalWithRules());
    fireEvent.click(
      screen.getByTestId('build-row-check-route:merchant:TARGET'),
    );
    fireEvent.click(screen.getByTestId('build-row-check-skip:merchant:IKEA'));
    fireEvent.click(screen.getByTestId('modal-save'));
    await waitFor(() => expect(mockApply).toHaveBeenCalledTimes(1));
    const request = lastApplyRequest();
    expect(request.rules).toEqual([]);
    expect(request.revisions).toHaveLength(1);
    expect(request.account).toBeUndefined();
  });

  it('an update-only apply sends revisions without an account', async () => {
    renderModal(updateOnlyProposal);
    fireEvent.change(screen.getByTestId(`build-row-amount-rev:${FLOW_ID}`), {
      target: { value: '$444.00' },
    });
    fireEvent.click(screen.getByTestId('modal-save'));
    await waitFor(() => expect(mockApply).toHaveBeenCalledTimes(1));
    const request = lastApplyRequest();
    expect(request.flows).toEqual([]);
    expect(request.revisions).toEqual([
      { flowId: FLOW_ID, scheduleId: SCHEDULE_ID, amountCents: 44400 },
    ]);
    expect(request.account).toBeUndefined();
    expect(request.removals).toEqual([]);
  });

  it('a zero or invalid amount on a selected row blocks the way forward', async () => {
    renderModal(fullProposal);
    fireEvent.change(screen.getByTestId('build-row-amount-flow:1'), {
      target: { value: '0' },
    });
    await waitFor(() =>
      expect(
        (screen.getByTestId('modal-next') as HTMLButtonElement).disabled,
      ).toBe(true),
    );
    fireEvent.change(screen.getByTestId('build-row-amount-flow:1'), {
      target: { value: '$12.00' },
    });
    await waitFor(() =>
      expect(
        (screen.getByTestId('modal-next') as HTMLButtonElement).disabled,
      ).toBe(false),
    );
  });

  it('applies through requestOrThrow with SSE confirmation and no local toast', async () => {
    await applyFull();
    const [, options] = mockRequestOrThrow.mock.calls[0];
    expect(options).toMatchObject({
      awaitSSEConfirmation: true,
      showErrorToast: false,
    });
    // The (opts) pass-through: the correlationId reached the service call.
    expect(mockApply.mock.calls[0][2]).toEqual({ correlationId: 'corr-1' });
  });

  it('reports the result and closes on success', async () => {
    const onApplied = vi.fn();
    const onClose = vi.fn();
    renderModal(updateOnlyProposal, { onApplied, onClose });
    fireEvent.click(screen.getByTestId('modal-save'));
    await waitFor(() => expect(onApplied).toHaveBeenCalledTimes(1));
    expect(onApplied.mock.calls[0][0]).toMatchObject({ revisedFlows: 1 });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('a failed apply REJECTS to the layout (which owns the toast) and never closes', async () => {
    mockApply.mockRejectedValue(new Error('boom'));
    const onClose = vi.fn();
    renderModal(updateOnlyProposal, { onClose });
    fireEvent.click(screen.getByTestId('modal-save'));
    await waitFor(() => expect(mockApply).toHaveBeenCalledTimes(1));
    expect(onClose).not.toHaveBeenCalled();
  });
});

/** The update-only payload plus route/skip rules (no flows), for the
 * unconfirmed-rules test. */
function updateOnlyProposalWithRules(): ReceiptSyncProposal {
  return {
    ...updateOnlyProposal,
    rules: fullProposal.rules.filter((rule) => rule.newFlowRef === null),
  };
}

// ---------------------------------------------------------------------------
// Close and reopen
// ---------------------------------------------------------------------------

describe('close and reopen', () => {
  it('reopening re-initializes the review from the proposal (edits do not leak)', async () => {
    const { rerender } = render(
      <BuildReviewModal
        isOpen
        onClose={vi.fn()}
        budgetId="b-1"
        proposal={fullProposal}
      />,
    );
    fireEvent.change(screen.getByTestId('build-row-amount-flow:1'), {
      target: { value: '$999.00' },
    });
    rerender(
      <BuildReviewModal
        isOpen={false}
        onClose={vi.fn()}
        budgetId="b-1"
        proposal={fullProposal}
      />,
    );
    rerender(
      <BuildReviewModal
        isOpen
        onClose={vi.fn()}
        budgetId="b-1"
        proposal={fullProposal}
      />,
    );
    await waitFor(() =>
      expect(
        (screen.getByTestId('build-row-amount-flow:1') as HTMLInputElement)
          .value,
      ).toBe('$35.00'),
    );
  });
});
