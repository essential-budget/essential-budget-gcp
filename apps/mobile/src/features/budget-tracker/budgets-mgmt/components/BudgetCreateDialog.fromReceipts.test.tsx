/**
 * BudgetCreateDialog "From Receipts" source (receipt-first workflow, D5):
 *
 * - the third segment always appears (an intent choice, not a data source)
 *   and its panel carries the locked copy plus the name field prefilled with
 *   the shared default;
 * - Save creates the receipts-first container through the canonical mutation
 *   pipeline (optimistic, SSE-confirmed, select=true, `(opts)` passed) and
 *   lands on the new budget's Receipts tab;
 * - a failed create keeps the dialog open and never navigates;
 * - the already-collecting notice appears only for a receipts-first budget
 *   whose proposal is not yet 'built', links to it, and is fetched lazily
 *   (never before the user opens the panel);
 * - the manual path is unchanged and never carries the flag.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  render,
  screen,
  fireEvent,
  act,
  waitFor,
} from '@testing-library/react';
import {
  DEFAULT_RECEIPTS_FIRST_BUDGET_NAME,
  RECEIPT_QUOTA_FREE_LIFETIME,
} from '@my-eb-app/shared';

const {
  layoutProps,
  segmentHandlers,
  budgetsState,
  saveBudget,
  onSaveProp,
  onCloseProp,
  onOpenReceiptsBudget,
  requestOrThrowOptions,
  getSyncStatus,
} = vi.hoisted(() => ({
  layoutProps: {} as Record<string, any>,
  segmentHandlers: { onChange: (_v: string) => {} },
  budgetsState: { current: [] as Array<Record<string, unknown>> },
  saveBudget: vi.fn(),
  onSaveProp: vi.fn(async (_budget: unknown) => undefined),
  onCloseProp: vi.fn(),
  onOpenReceiptsBudget: vi.fn(),
  requestOrThrowOptions: { current: null as Record<string, unknown> | null },
  getSyncStatus: vi.fn(),
}));

vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({
    budgetTrackerService: {
      budgets$: {
        subscribe: (cb: (b: unknown) => void) => {
          cb(budgetsState.current);
          return { unsubscribe: vi.fn() };
        },
      },
      saveBudget,
    },
    setBudgetCreationSuccess: vi.fn(),
  }),
}));
vi.mock('@/core/contexts/ThemeContext', () => ({
  useTheme: () => ({
    applyCustomTheme: vi.fn(),
    clearCustomTheme: vi.fn(),
    customTheme: { themeId: null, themeData: null },
  }),
}));
vi.mock('@/services/api/entities/ThemeApiService', () => ({
  ThemeApiService: { getInstance: () => ({ get: vi.fn() }) },
}));
vi.mock('@/features/theming/components/ThemePickerModal', () => ({
  ThemePickerModal: () => null,
}));
vi.mock('@/features/theming/components/IconSetPickerModal', () => ({
  IconSetPickerModal: () => null,
}));
vi.mock('@/core/features/subscription/components/SubscriptionView', () => ({
  SubscriptionView: () => <div data-testid="subscription-view" />,
}));
const { isPremiumMock } = vi.hoisted(() => ({
  isPremiumMock: vi.fn(() => false),
}));
vi.mock('@/core/features/subscription/services/SubscriptionService', () => ({
  subscriptionService: {
    isPremium: isPremiumMock,
    getSubscriptionStatus: () => ({
      subscribe: () => ({ unsubscribe: vi.fn() }),
    }),
  },
}));
vi.mock('@/core/hooks/useFormValidationHighlight', () => ({
  useFormValidationHighlight: () => false,
}));
vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({
    requestOrThrow: (
      fn: (opts: Record<string, unknown>) => Promise<unknown>,
      options: Record<string, unknown>,
    ) => {
      requestOrThrowOptions.current = options;
      return fn({ correlationId: 'cid-1', optimistic: options.optimistic });
    },
  }),
}));
vi.mock('@/features/receipts/services/ReceiptApiService', () => ({
  receiptApiService: { getSyncStatus },
}));
vi.mock('@/features/ai/transaction-analysis/components/FileUploadArea', () => ({
  FileUploadArea: () => null,
}));
vi.mock(
  '@/features/ai/transaction-analysis/components/BudgetFormSection',
  () => ({
    BudgetFormSection: () => <div data-testid="budget-form-section" />,
  }),
);
vi.mock('@/features/ai/transaction-analysis/hooks/useFileHandling', () => ({
  useFileHandling: () => ({
    fileNames: [],
    fileSizes: {},
    fileContents: {},
    accountNames: {},
    transactionText: '',
    isDragging: false,
    error: '',
    setError: vi.fn(),
    setAccountNames: vi.fn(),
    handleFileSelect: vi.fn(),
    handleRemoveFile: vi.fn(),
    handleDragOver: vi.fn(),
    handleDragLeave: vi.fn(),
    handleDrop: vi.fn(),
    reset: vi.fn(),
  }),
}));
vi.mock('@/features/plaid', () => ({
  PlaidAccountSelector: () => null,
  usePlaidAccounts: () => ({
    items: [],
    loading: false,
    hasConnectedAccounts: false,
    refresh: vi.fn(),
  }),
  usePlaidLink: () => ({ openLink: vi.fn(), loading: false }),
  usePlaidAccess: () => ({ canUsePlaid: false }),
}));
vi.mock('@/core/components/Icon', () => ({ Icon: () => <span /> }));
vi.mock('@/core/components/FieldLabel', () => ({
  default: ({ label, info }: any) => (
    <span data-testid="field-label" data-has-info={String(!!info)}>
      {label}
    </span>
  ),
}));
vi.mock('@/core/components/FormError', () => ({
  default: ({ message, show }: any) =>
    show ? <div data-testid="form-error">{message}</div> : null,
}));
const { mockAskDiscard } = vi.hoisted(() => ({
  mockAskDiscard: vi.fn().mockResolvedValue(true),
}));
vi.mock('@/core/contexts/DiscardDialogContext', () => ({
  useConfirmDiscard: () => mockAskDiscard,
}));
vi.mock('@/core/components/StandardModalLayout', () => ({
  default: (props: any) => {
    Object.assign(layoutProps, props);
    return props.isOpen ? (
      <div data-testid="dialog">{props.children}</div>
    ) : null;
  },
}));
vi.mock('@ionic/react', () => ({
  useIonAlert: () => [vi.fn()],
  IonContent: ({ children }: any) => <div>{children}</div>,
  IonList: ({ children }: any) => <div>{children}</div>,
  IonItem: ({ children }: any) => <div>{children}</div>,
  IonLabel: ({ children }: any) => <span>{children}</span>,
  IonNote: ({ children }: any) => <span>{children}</span>,
  IonText: ({ children }: any) => <span>{children}</span>,
  IonSpinner: () => null,
  IonToast: () => null,
  IonIcon: () => null,
  IonButton: ({ children, onClick }: any) => (
    <button onClick={onClick}>{children}</button>
  ),
  IonSegment: ({ children, onIonChange }: any) => {
    segmentHandlers.onChange = (value: string) =>
      onIonChange?.({ detail: { value } });
    return <div data-testid="mode-segment">{children}</div>;
  },
  IonSegmentButton: ({ children, value, ...p }: any) => (
    <button
      data-testid={p['data-testid'] ?? `segment-${value}`}
      onClick={() => segmentHandlers.onChange(value)}
    >
      {children}
    </button>
  ),
  IonInput: ({ value, onIonInput, ...p }: any) => (
    <input
      data-testid={p['data-testid'] ?? 'ion-input'}
      value={value ?? ''}
      onChange={(e) =>
        onIonInput?.({
          detail: { value: (e.target as HTMLInputElement).value },
        })
      }
    />
  ),
}));

import { BudgetCreateDialog } from './BudgetCreateDialog';

const renderDialog = () =>
  render(
    <BudgetCreateDialog
      isOpen
      onClose={onCloseProp}
      onSave={onSaveProp}
      onOpenReceiptsBudget={onOpenReceiptsBudget}
    />,
  );

const openReceiptsMode = async () => {
  renderDialog();
  fireEvent.click(screen.getByTestId('mode-receipts'));
  await act(async () => {});
};

/** A sync status answer with the given structure presence (`built`). */
const syncStatus = (built: boolean | null) => ({
  state: 'idle' as const,
  phase: null,
  evidence: { receipts: 3, residueMerchants: 1, residueProducts: 0 },
  proposal: null,
  error: null,
  retryable: null,
  blocked: null,
  built,
});

beforeEach(() => {
  vi.clearAllMocks();
  isPremiumMock.mockReturnValue(false);
  for (const key of Object.keys(layoutProps)) delete layoutProps[key];
  requestOrThrowOptions.current = null;
  budgetsState.current = [
    { id: 'b1', nm: 'Main', cur: 'USD', upd: 'x', sort: 100 },
  ];
  saveBudget.mockResolvedValue({
    id: 'new-1',
    nm: 'My Budget',
    cur: 'USD',
    upd: 'x',
    receiptsFirst: true,
  });
  getSyncStatus.mockResolvedValue(syncStatus(true));
});

describe('the From Receipts source (D5)', () => {
  it('always offers the third segment and shows the panel with the locked copy', async () => {
    await openReceiptsMode();

    const panel = screen.getByTestId('from-receipts-panel');
    expect(panel.textContent).toContain(
      'Start by capturing receipts into this budget. The sync button on the Receipts tab builds your budget from them whenever you want.',
    );
    // Name prefilled with the shared D1 default, label carries an info popover.
    expect(
      (screen.getByTestId('receipts-budget-name') as HTMLInputElement).value,
    ).toBe(DEFAULT_RECEIPTS_FIRST_BUDGET_NAME);
    expect(
      screen.getByTestId('field-label').getAttribute('data-has-info'),
    ).toBe('true');
    expect(layoutProps.saveDisabled).toBe(false);
  });

  it('requires a name and rejects a duplicate one', async () => {
    await openReceiptsMode();
    const input = screen.getByTestId('receipts-budget-name');

    fireEvent.change(input, { target: { value: '   ' } });
    expect(screen.getByTestId('form-error').textContent).toBe('Required');
    expect(layoutProps.saveDisabled).toBe(true);

    fireEvent.change(input, { target: { value: 'main' } });
    expect(screen.getByTestId('form-error').textContent).toBe(
      'A budget named "main" already exists',
    );
    expect(layoutProps.saveDisabled).toBe(true);

    fireEvent.change(input, { target: { value: 'Groceries' } });
    expect(screen.queryByTestId('form-error')).toBeNull();
    expect(layoutProps.saveDisabled).toBe(false);
  });

  it('creates the receipts-first container through the canonical pipeline and lands on Receipts', async () => {
    await openReceiptsMode();
    fireEvent.change(screen.getByTestId('receipts-budget-name'), {
      target: { value: '  Household receipts  ' },
    });

    await act(async () => {
      await layoutProps.onSave();
    });

    // select=true and the (opts) pass-through so the correlationId reaches
    // the backend for SSE confirmation.
    expect(saveBudget).toHaveBeenCalledTimes(1);
    const [container, select, opts] = saveBudget.mock.calls[0];
    expect(container).toMatchObject({
      id: '',
      nm: 'Household receipts',
      cur: 'USD',
      receiptsFirst: true,
    });
    expect(container.sort).toBe(101);
    expect(select).toBe(true);
    expect(opts).toMatchObject({ correlationId: 'cid-1', optimistic: true });
    expect(requestOrThrowOptions.current).toMatchObject({
      context: 'create receipts-first budget',
      awaitSSEConfirmation: true,
      optimistic: true,
      showErrorToast: false,
    });

    expect(onCloseProp).toHaveBeenCalled();
    expect(onOpenReceiptsBudget).toHaveBeenCalledWith('new-1');
    // The manual/AI save paths are not involved.
    expect(onSaveProp).not.toHaveBeenCalled();
  });

  it('a failed create keeps the dialog open and never navigates', async () => {
    saveBudget.mockRejectedValue(new Error('offline'));
    await openReceiptsMode();

    await expect(layoutProps.onSave()).rejects.toThrow('offline');
    expect(onCloseProp).not.toHaveBeenCalled();
    expect(onOpenReceiptsBudget).not.toHaveBeenCalled();
  });

  it('does not save while the name is invalid', async () => {
    await openReceiptsMode();
    fireEvent.change(screen.getByTestId('receipts-budget-name'), {
      target: { value: '' },
    });

    await act(async () => {
      await layoutProps.onSave();
    });
    expect(saveBudget).not.toHaveBeenCalled();
  });
});

describe('the already-collecting notice (D5)', () => {
  // The notice reads the sync status route (`built` = structure presence),
  // which is premium-gated server side (v2 pricing D5): only premium users
  // fetch it at all.
  beforeEach(() => {
    isPremiumMock.mockReturnValue(true);
  });

  it('appears for a receipts-first budget still before its build and links to it', async () => {
    budgetsState.current = [
      { id: 'b1', nm: 'Main', cur: 'USD', upd: 'x', sort: 100 },
      {
        id: 'rf1',
        nm: 'My Budget',
        cur: 'USD',
        upd: 'x',
        sort: 101,
        receiptsFirst: true,
      },
    ];
    getSyncStatus.mockResolvedValue(syncStatus(false));

    await openReceiptsMode();

    const notice = await screen.findByTestId('collecting-notice');
    expect(getSyncStatus).toHaveBeenCalledWith('rf1');
    expect(notice.textContent).toContain(
      "You're already collecting receipts in My Budget",
    );

    fireEvent.click(notice);
    expect(onCloseProp).toHaveBeenCalled();
    expect(onOpenReceiptsBudget).toHaveBeenCalledWith('rf1');
  });

  it('never appears for a built budget, a running job (built unknown), or a failed read', async () => {
    budgetsState.current = [
      {
        id: 'rf1',
        nm: 'My Budget',
        cur: 'USD',
        upd: 'x',
        sort: 100,
        receiptsFirst: true,
      },
    ];
    await openReceiptsMode();
    await act(async () => {});
    expect(screen.queryByTestId('collecting-notice')).toBeNull();

    // A running job answers `built: null` (unknown): the courtesy notice
    // stays quiet rather than guessing.
    getSyncStatus.mockResolvedValue({
      ...syncStatus(null),
      state: 'running',
      phase: 'model',
      evidence: null,
    });
    fireEvent.click(screen.getByTestId('segment-manual'));
    fireEvent.click(screen.getByTestId('mode-receipts'));
    await act(async () => {});
    expect(screen.queryByTestId('collecting-notice')).toBeNull();

    getSyncStatus.mockRejectedValue(new Error('offline'));
    fireEvent.click(screen.getByTestId('segment-manual'));
    fireEvent.click(screen.getByTestId('mode-receipts'));
    await act(async () => {});
    expect(screen.queryByTestId('collecting-notice')).toBeNull();
  });

  it('is fetched lazily: no proposal read before the panel opens', async () => {
    budgetsState.current = [
      {
        id: 'rf1',
        nm: 'My Budget',
        cur: 'USD',
        upd: 'x',
        sort: 100,
        receiptsFirst: true,
      },
    ];
    renderDialog();
    await act(async () => {});
    expect(getSyncStatus).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('mode-receipts'));
    await waitFor(() => expect(getSyncStatus).toHaveBeenCalledTimes(1));
  });

  it('a free user never fetches it: the read is premium-gated and would only 403', async () => {
    isPremiumMock.mockReturnValue(false);
    budgetsState.current = [
      {
        id: 'rf1',
        nm: 'My Budget',
        cur: 'USD',
        upd: 'x',
        sort: 100,
        receiptsFirst: true,
      },
    ];
    await openReceiptsMode();
    expect(getSyncStatus).not.toHaveBeenCalled();
    expect(screen.queryByTestId('collecting-notice')).toBeNull();
  });
});

describe('plan captions (D12)', () => {
  it('only From Receipts carries a caption for free users: the scan dial', async () => {
    renderDialog();
    // Manual is the free default and says nothing about the plan; the AI
    // Generated segment shows the upgrade panel itself, so it needs no caption.
    expect(screen.queryByTestId('plan-caption')).toBeNull();
    fireEvent.click(screen.getByText('AI Generated'));
    await act(async () => {});
    expect(screen.queryByTestId('plan-caption')).toBeNull();
    fireEvent.click(screen.getByTestId('mode-receipts'));
    await act(async () => {});
    // v2 pricing D1 + D5: the scan dial named at the option.
    const receiptsCaption = screen.getByTestId('plan-caption');
    expect(receiptsCaption).toHaveTextContent(
      `The free plan includes ${RECEIPT_QUOTA_FREE_LIFETIME} receipt scans.`,
    );
    expect(receiptsCaption.textContent).not.toContain('Free on every plan');
    expect(receiptsCaption.textContent).not.toContain('Premium feature');
  });

  it('premium users see no free-plan noise on any source', async () => {
    isPremiumMock.mockReturnValue(true);
    renderDialog();
    expect(screen.queryByTestId('plan-caption')).toBeNull();
    fireEvent.click(screen.getByTestId('mode-receipts'));
    await act(async () => {});
    expect(screen.queryByTestId('plan-caption')).toBeNull();
  });
});

describe('the AI Generated segment is Premium', () => {
  it('shows a free user the upgrade panel, no form, and no Save', async () => {
    renderDialog();
    fireEvent.click(screen.getByText('AI Generated'));
    await act(async () => {});
    expect(screen.getByTestId('subscription-view')).toBeInTheDocument();
    expect(screen.queryByTestId('budget-form-section')).toBeNull();
    expect(layoutProps.hideSave).toBe(true);
    // No mode toggle, no prompt or paste step: one AI path.
    expect(screen.queryByText(/Bring Your Own AI/)).toBeNull();
    expect(screen.queryByText(/Copy AI Prompt/)).toBeNull();
    expect(layoutProps.onNext).toBeUndefined();
    expect(layoutProps.onBack).toBeUndefined();
  });

  it('gives a premium user the form directly, with Save available', async () => {
    isPremiumMock.mockReturnValue(true);
    renderDialog();
    // Premium lands on AI Generated already.
    await act(async () => {});
    expect(screen.getByTestId('budget-form-section')).toBeInTheDocument();
    expect(screen.queryByTestId('subscription-view')).toBeNull();
    expect(layoutProps.hideSave).toBe(false);
  });
});

describe('the classic paths are untouched', () => {
  it('the manual save never carries receiptsFirst', async () => {
    renderDialog();
    // Manual is the default mode for a non-premium user.
    fireEvent.change(screen.getByTestId('ion-input'), {
      target: { value: 'Classic' },
    });

    await act(async () => {
      await layoutProps.onSave();
      // handleManualSave defers the save callback by 50ms.
      await new Promise((resolve) => setTimeout(resolve, 80));
    });

    expect(onSaveProp).toHaveBeenCalledTimes(1);
    const saved = onSaveProp.mock.calls[0][0] as Record<string, unknown>;
    expect(saved.nm).toBe('Classic');
    expect('receiptsFirst' in saved).toBe(false);
    expect(saveBudget).not.toHaveBeenCalled();
  });
});

describe('BudgetCreateDialog: discard guard', () => {
  it('asks before discarding a typed name, and not an untouched form', async () => {
    mockAskDiscard.mockClear();
    renderDialog();
    await act(async () => {});
    fireEvent.click(screen.getByTestId('segment-manual'));
    // Untouched: no question.
    await expect(layoutProps.canDismiss()).resolves.toBe(true);
    expect(mockAskDiscard).not.toHaveBeenCalled();
    // A typed manual name is unsaved work: the shared dialog is asked.
    // The harness's IonInput stub drops placeholders; the manual form's only
    // input is the name.
    fireEvent.change(screen.getAllByTestId('ion-input')[0], {
      target: { value: 'Groceries' },
    });
    // "Keep editing" comes back as false, so the modal stays open and asks again.
    mockAskDiscard.mockResolvedValueOnce(false);
    await expect(layoutProps.canDismiss()).resolves.toBe(false);
    expect(mockAskDiscard).toHaveBeenCalledTimes(1);
    await expect(layoutProps.canDismiss()).resolves.toBe(true);
    expect(mockAskDiscard).toHaveBeenCalledTimes(2);
  });
});
