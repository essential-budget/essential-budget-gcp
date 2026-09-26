/**
 * FlowEventEditModal "Add Transaction" intent and the header-Save draft rule
 * (R003, D-115; plan locked decision L5).
 *
 * The resolve prompt's Add Transaction button opens this editor with
 * `initialAction="addTransaction"`. These tests mount the REAL modal with the
 * REAL InlineTransactionForm and the REAL CurrencyInput (only Ionic, the date
 * picker and the layout chrome are stubbed), and let useApiRequest execute the
 * wrapped service calls, so what reaches budgetTrackerService is what the app
 * would send.
 *
 * What must hold:
 * - the intent opens the form expanded and prefilled (absolute amount, event
 *   date, empty description), and opening makes no request;
 * - closing an untouched prefilled draft makes no request and asks nothing;
 * - the header Save with a valid draft open sends exactly one transaction,
 *   however the draft got committed (inline Save first, double Save);
 * - an invalid draft blocks the save, a blank one is ignored;
 * - every open without the intent starts collapsed and clean (no leak);
 * - a flowEvent re-emit while open keeps the user's draft edits;
 * - nothing here ever resolves the event;
 * - closing collapses the form and disarms its document-level Enter/Escape
 *   handler, in both hosts' close styles (planner and charts).
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  act,
  render,
  screen,
  fireEvent,
  waitFor,
  within,
} from '@testing-library/react';
import { DateUtils } from '@my-eb-app/shared';
import { FlowEventStatus } from '@my-eb-app/shared/types/budget-tracker';
import type { FlowEvent } from '@my-eb-app/shared/types/budget-tracker';

const { mockService, mockAskDiscard, perm } = vi.hoisted(() => ({
  mockAskDiscard: vi.fn(async () => true),
  perm: { isReadOnly: false },
  mockService: {
    saveFlowEventChange: vi.fn(async (..._args: unknown[]) => undefined),
    deleteChangeForFlowEvent: vi.fn(async (..._args: unknown[]) => undefined),
    deleteFlowEvent: vi.fn(async (..._args: unknown[]) => undefined),
    selectFlowEvent: vi.fn(),
    resolveFlowEvent: vi.fn(async (..._args: unknown[]) => undefined),
    getCurrentFlowEvents: vi.fn(() => [] as unknown[]),
  },
}));

vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({ budgetTrackerService: mockService, currency: 'USD' }),
}));
vi.mock('@/features/budget-tracker/hooks/useBudgetPermission', () => ({
  useBudgetPermission: () => ({ isReadOnly: perm.isReadOnly }),
}));
vi.mock('@/core/hooks/useAppToast', () => ({
  useAppToast: () => ({ presentApiError: vi.fn() }),
}));
vi.mock('@/core/contexts/DiscardDialogContext', () => ({
  useConfirmDiscard: () => mockAskDiscard,
}));
vi.mock('@/features/receipts/hooks/useOpenReceiptDetail', () => ({
  useOpenReceiptDetail: () => vi.fn(),
}));
// EXECUTE the wrapped service call so the real save pipeline runs.
vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({
    request: async (fn: (o: object) => Promise<unknown>, opts?: any) => {
      const result = await fn({});
      opts?.onSuccess?.();
      opts?.onSettled?.();
      return result;
    },
    requestOrThrow: async (fn: (o: object) => Promise<unknown>) => fn({}),
  }),
}));

// Layout chrome: a header Save wired to onSave (never disabled here, so the
// modal's own double-save guard is what is tested) and a Close that honors
// canDismiss the way IonModal does.
vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ children, isOpen, onSave, onClose, canDismiss }: any) =>
    isOpen ? (
      <div>
        {onSave && (
          <button data-testid="header-save" onClick={onSave}>
            Save
          </button>
        )}
        <button
          data-testid="header-close"
          onClick={async () => {
            if (!canDismiss || (await canDismiss())) onClose();
          }}
        >
          Close
        </button>
        {children}
      </div>
    ) : null,
}));

vi.mock('@/features/receipts/components/EventReceiptsStrip', () => ({
  default: () => null,
}));
vi.mock('@/core/components/DatePicker/DatePicker', () => ({
  default: ({ value, onChange }: any) => (
    <input
      data-testid="date-picker"
      value={value ?? ''}
      onChange={(e) => onChange?.(e.target.value)}
    />
  ),
}));
vi.mock('@/core/components/FieldLabel', () => ({
  default: ({ label }: any) => <span>{label}</span>,
}));
vi.mock('@/core/components/FormError', () => ({
  default: ({ message, show }: any) =>
    show ? <span role="alert">{message}</span> : null,
}));
vi.mock('@/core/components/ProgressBar', () => ({ default: () => <div /> }));
vi.mock('@/core/components/IconButton', () => ({
  IconButton: ({ ariaLabel, onClick, disabled }: any) => (
    <button aria-label={ariaLabel} disabled={disabled} onClick={onClick} />
  ),
}));
vi.mock('@/core/components/Icon', () => ({ Icon: () => <span /> }));
vi.mock('./FlowEventDeleteConfirmDialog', () => ({ default: () => null }));

vi.mock('@ionic/react', () => {
  const Pass = ({ children }: any) => <div>{children}</div>;
  // One stub serves IonInput (name, description) and the IonInput inside the
  // real CurrencyInput: onIonInput gets { detail.value }, onIonBlur gets a
  // target carrying the value, as Ionic delivers them.
  const Input = ({ onIonInput, onIonBlur, value, placeholder }: any) => (
    <input
      placeholder={placeholder}
      value={value ?? ''}
      onChange={(e) => onIonInput?.({ detail: { value: e.target.value } })}
      onBlur={(e) => onIonBlur?.({ target: { value: e.target.value } })}
    />
  );
  return {
    IonContent: Pass,
    IonList: Pass,
    IonItem: Pass,
    IonText: ({ children }: any) => <span>{children}</span>,
    IonInput: Input,
    IonTextarea: Input,
    IonSelect: ({ onIonChange, value, placeholder, children }: any) => (
      <select
        aria-label={placeholder}
        value={value ?? ''}
        onChange={(e) => onIonChange?.({ detail: { value: e.target.value } })}
      >
        <option value="" />
        {children}
      </select>
    ),
    IonSelectOption: ({ value, children }: any) => (
      <option value={value}>{children}</option>
    ),
    IonButton: ({ children, onClick }: any) => (
      <button onClick={onClick}>{children}</button>
    ),
  };
});

import FlowEventEditModal from './FlowEventEditModal';

const PAY_ON = '2026-03-10T12:00:00.000Z';

/**
 * The draft date the modal derives from a pay date: noon LOCAL time, through
 * the same helper the modal uses, so the expectation holds in every time zone.
 */
const draftDate = (iso: string) =>
  DateUtils.toDateAtNoon(new Date(iso)).toISOString();

function makeFlowEvent(overrides?: Partial<FlowEvent>): FlowEvent {
  return {
    id: 'item-1-sch-1-2',
    pos: 2,
    nm: 'Groceries',
    des: '',
    amt: 12345,
    payOn: new Date(PAY_ON),
    dueOn: new Date(PAY_ON),
    sts: FlowEventStatus.Scheduled,
    schId: 'sch-1',
    schedule: { id: 'sch-1', amt: 12345 },
    item: {
      bgt: 'budget-1',
      id: 'item-1',
      nm: 'Groceries',
      act: 'act-1',
      cat: 'cat-1',
      des: '',
      trk: false,
      sort: 1,
      account: { id: 'act-1', nm: 'Checking' },
      category: { id: 'cat-1', typ: 'E', nm: 'Food' },
    },
    ...overrides,
  } as unknown as FlowEvent;
}

const accounts = [{ id: 'act-1', nm: 'Checking' }] as any;
const categories = [
  { id: 'cat-1', typ: 'E', nm: 'Food', sort: 0, par: null },
  { id: 'cat-t', typ: 'T', nm: 'Transfers', sort: 1, par: null },
] as any;

type Props = React.ComponentProps<typeof FlowEventEditModal>;

function renderModal(props: Partial<Props> = {}) {
  const onClose = vi.fn();
  const base: Props = {
    isOpen: true,
    onClose,
    flowEvent: makeFlowEvent(),
    accounts,
    categories,
    initialAction: 'addTransaction',
    ...props,
  };
  const utils = render(<FlowEventEditModal {...base} />);
  const rerender = (next: Partial<Props>) =>
    utils.rerender(<FlowEventEditModal {...base} {...next} />);
  return { ...utils, rerender, onClose };
}

/** The open inline transaction form, located by its Save transaction button. */
function draftForm(): HTMLElement {
  const save = screen.getByRole('button', { name: 'Save transaction' });
  const form = save.parentElement?.parentElement;
  if (!form) throw new Error('inline transaction form not found');
  return form;
}

function draftFields() {
  const form = within(draftForm());
  return {
    amount: form.getByPlaceholderText('$0.00') as HTMLInputElement,
    date: form.getByTestId('date-picker') as HTMLInputElement,
    description: form.getByPlaceholderText(
      'e.g., SuperMart grocery purchase',
    ) as HTMLInputElement,
  };
}

function expectNoServiceCall() {
  expect(mockService.saveFlowEventChange).not.toHaveBeenCalled();
  expect(mockService.deleteChangeForFlowEvent).not.toHaveBeenCalled();
  expect(mockService.resolveFlowEvent).not.toHaveBeenCalled();
  expect(mockService.deleteFlowEvent).not.toHaveBeenCalled();
}

/** The transactions of the one saved change (asserts exactly one save). */
async function savedTransactions(): Promise<any[]> {
  await waitFor(() =>
    expect(mockService.saveFlowEventChange).toHaveBeenCalledTimes(1),
  );
  const [, change] = mockService.saveFlowEventChange.mock.calls[0] as [
    unknown,
    { txs?: any[]; sts?: string },
  ];
  // Saving a transaction never resolves the event (L5).
  expect(change.sts).toBeUndefined();
  expect(mockService.resolveFlowEvent).not.toHaveBeenCalled();
  return change.txs ?? [];
}

beforeEach(() => {
  vi.clearAllMocks();
  perm.isReadOnly = false;
  mockAskDiscard.mockResolvedValue(true);
  mockService.saveFlowEventChange.mockImplementation(async () => undefined);
});

describe('FlowEventEditModal add-transaction intent', () => {
  it('opens with the form expanded, the event amount and date prefilled, and makes no request', () => {
    renderModal();

    const { amount, date, description } = draftFields();
    expect(amount.value).toBe('$123.45');
    expect(date.value).toBe(draftDate(PAY_ON));
    expect(description.value).toBe('');
    // One form only, and the + button is unavailable while it is open.
    expect(
      screen.getAllByRole('button', { name: 'Save transaction' }),
    ).toHaveLength(1);
    expect(
      screen.getByRole('button', { name: 'Add transaction' }),
    ).toHaveProperty('disabled', true);
    expectNoServiceCall();
  });

  it('prefills the absolute amount for an event stored as a negative amount', () => {
    renderModal({
      flowEvent: makeFlowEvent({ amt: -4050 } as Partial<FlowEvent>),
    });

    expect(draftFields().amount.value).toBe('$40.50');
  });

  it('closing an untouched prefilled draft makes no request and asks nothing', async () => {
    const { onClose } = renderModal();

    fireEvent.click(screen.getByTestId('header-close'));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(mockAskDiscard).not.toHaveBeenCalled();
    expectNoServiceCall();
  });

  it('closing after editing the draft asks before discarding it', async () => {
    mockAskDiscard.mockResolvedValue(false);
    const { onClose } = renderModal();

    fireEvent.change(draftFields().description, {
      target: { value: 'Farmers market' },
    });
    fireEvent.click(screen.getByTestId('header-close'));

    await waitFor(() => expect(mockAskDiscard).toHaveBeenCalledTimes(1));
    expect(onClose).not.toHaveBeenCalled();
    expectNoServiceCall();
  });

  it('header Save with the draft open sends exactly one transaction', async () => {
    const { onClose } = renderModal();

    fireEvent.click(screen.getByTestId('header-save'));

    const txs = await savedTransactions();
    expect(txs).toHaveLength(1);
    expect(txs[0]).toMatchObject({ amount: 12345 });
    expect(txs[0].id).toMatch(/^tx_/);
    expect(new Date(txs[0].date).toISOString()).toBe(draftDate(PAY_ON));
    expect(txs[0]).not.toHaveProperty('description');
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('inline Save then header Save still sends exactly one transaction', async () => {
    renderModal();

    fireEvent.change(draftFields().description, {
      target: { value: 'Weekly shop' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save transaction' }));
    // The form collapsed into one list row.
    expect(
      screen.queryByRole('button', { name: 'Save transaction' }),
    ).toBeNull();
    expect(screen.getByText('Weekly shop')).toBeTruthy();
    expectNoServiceCall();

    fireEvent.click(screen.getByTestId('header-save'));

    const txs = await savedTransactions();
    expect(txs).toHaveLength(1);
    expect(txs[0]).toMatchObject({ amount: 12345, description: 'Weekly shop' });
  });

  it('committing the same draft twice in one tick adds one transaction', async () => {
    renderModal();

    // Two Enter presses land before React re-renders the collapsed form.
    act(() => {
      for (let i = 0; i < 2; i++) {
        document.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
        );
      }
    });
    expect(
      screen.getAllByRole('button', { name: 'Edit transaction' }),
    ).toHaveLength(1);

    fireEvent.click(screen.getByTestId('header-save'));
    expect(await savedTransactions()).toHaveLength(1);
  });

  it('a double header Save sends one request carrying one transaction', async () => {
    let finish: () => void = () => {};
    mockService.saveFlowEventChange.mockImplementation(
      () =>
        new Promise<undefined>((resolve) => {
          finish = () => resolve(undefined);
        }),
    );
    renderModal();

    fireEvent.click(screen.getByTestId('header-save'));
    fireEvent.click(screen.getByTestId('header-save'));
    finish();

    const txs = await savedTransactions();
    expect(txs).toHaveLength(1);
  });

  it('a retried header Save after a failure reuses the same transaction id', async () => {
    mockService.saveFlowEventChange.mockRejectedValueOnce(new Error('offline'));
    const { onClose } = renderModal();

    fireEvent.click(screen.getByTestId('header-save'));
    await waitFor(() =>
      expect(mockService.saveFlowEventChange).toHaveBeenCalledTimes(1),
    );
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('header-save'));
    await waitFor(() =>
      expect(mockService.saveFlowEventChange).toHaveBeenCalledTimes(2),
    );
    const first = (mockService.saveFlowEventChange.mock.calls[0][1] as any).txs;
    const second = (mockService.saveFlowEventChange.mock.calls[1][1] as any)
      .txs;
    expect(second).toHaveLength(1);
    expect(second[0].id).toBe(first[0].id);
  });

  it('a second activation while open keeps one form and makes no request', () => {
    const { rerender } = renderModal();

    fireEvent.change(draftFields().description, {
      target: { value: 'Typed once' },
    });
    // The prompt's button fired again: same event, same intent, still open.
    rerender({ isOpen: true, initialAction: 'addTransaction' });

    expect(
      screen.getAllByRole('button', { name: 'Save transaction' }),
    ).toHaveLength(1);
    expect(draftFields().description.value).toBe('Typed once');
    expectNoServiceCall();
  });

  it('reopening without the intent starts collapsed with a cleared draft', () => {
    const { rerender } = renderModal();
    fireEvent.change(draftFields().description, {
      target: { value: 'Left open' },
    });

    rerender({ isOpen: false });
    rerender({ isOpen: true, initialAction: undefined });

    expect(
      screen.queryByRole('button', { name: 'Save transaction' }),
    ).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Add transaction' }));
    const { amount, description } = draftFields();
    expect(amount.value).toBe('');
    expect(description.value).toBe('');
    expectNoServiceCall();
  });

  it('reopening with the intent on another event prefills from that event', () => {
    const { rerender } = renderModal();

    rerender({ isOpen: false });
    rerender({
      isOpen: true,
      initialAction: 'addTransaction',
      flowEvent: makeFlowEvent({
        id: 'item-1-sch-1-3',
        pos: 3,
        amt: 7000,
        payOn: new Date('2026-04-10T12:00:00.000Z'),
      } as Partial<FlowEvent>),
    });

    const { amount, date } = draftFields();
    expect(amount.value).toBe('$70.00');
    expect(date.value).toBe(draftDate('2026-04-10T12:00:00.000Z'));
  });

  it('a flowEvent re-emit while open keeps the draft edits', () => {
    const { rerender } = renderModal();
    fireEvent.change(draftFields().amount, { target: { value: '$99.00' } });
    fireEvent.change(draftFields().description, {
      target: { value: 'Edited' },
    });

    // SSE re-emits the same event as a new object while the modal is open.
    rerender({ isOpen: true, flowEvent: makeFlowEvent() });

    expect(draftFields().amount.value).toBe('$99.00');
    expect(draftFields().description.value).toBe('Edited');
  });

  it('is ignored for read-only access', () => {
    perm.isReadOnly = true;
    renderModal();

    expect(
      screen.queryByRole('button', { name: 'Save transaction' }),
    ).toBeNull();
    expectNoServiceCall();
  });

  it('is ignored for a transfer event, which has no transaction form', () => {
    const flowEvent = makeFlowEvent();
    Object.assign(flowEvent.item, {
      cat: 'cat-t',
      xfr: 'act-2',
      category: { id: 'cat-t', typ: 'T', nm: 'Transfers' },
    });
    renderModal({ flowEvent });

    expect(
      screen.queryByRole('button', { name: 'Save transaction' }),
    ).toBeNull();
  });
});

describe('FlowEventEditModal header Save with an open transaction form (L5)', () => {
  it('commits a valid draft opened with + (not only from the prompt)', async () => {
    renderModal({ initialAction: undefined });

    fireEvent.click(screen.getByRole('button', { name: 'Add transaction' }));
    fireEvent.change(draftFields().amount, { target: { value: '25' } });
    fireEvent.click(screen.getByTestId('header-save'));

    const txs = await savedTransactions();
    expect(txs).toHaveLength(1);
    expect(txs[0]).toMatchObject({ amount: 2500 });
  });

  it('the inline Save keeps an invalid draft open with its error and adds nothing', () => {
    renderModal();

    fireEvent.change(draftFields().amount, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save transaction' }));

    expect(within(draftForm()).getByRole('alert')).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: 'Edit transaction' }),
    ).toBeNull();
    expectNoServiceCall();
  });

  it('blocks on an invalid draft and shows its error', async () => {
    const { onClose } = renderModal();

    fireEvent.change(draftFields().amount, { target: { value: '' } });
    fireEvent.change(draftFields().description, {
      target: { value: 'No amount yet' },
    });
    fireEvent.click(screen.getByTestId('header-save'));

    expect(await within(draftForm()).findByRole('alert')).toBeTruthy();
    expectNoServiceCall();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('ignores a blank draft and saves the rest of the dialog', async () => {
    renderModal({ initialAction: undefined });

    fireEvent.click(screen.getByRole('button', { name: 'Add transaction' }));
    fireEvent.change(screen.getByPlaceholderText('Enter name'), {
      target: { value: 'Groceries and more' },
    });
    fireEvent.click(screen.getByTestId('header-save'));

    await waitFor(() =>
      expect(mockService.saveFlowEventChange).toHaveBeenCalledTimes(1),
    );
    const [, change] = mockService.saveFlowEventChange.mock.calls[0] as [
      unknown,
      { txs?: unknown[]; nm?: string },
    ];
    expect(change.nm).toBe('Groceries and more');
    expect(change.txs).toBeUndefined();
  });

  it('commits an open edit of an existing transaction instead of adding one', async () => {
    const existing = {
      id: 'tx-existing',
      amount: 1000,
      date: new Date(PAY_ON),
    };
    renderModal({
      initialAction: undefined,
      flowEvent: makeFlowEvent({
        change: { id: 'chg-1', txs: [existing] },
      } as Partial<FlowEvent>),
    });

    fireEvent.click(screen.getByRole('button', { name: 'Edit transaction' }));
    fireEvent.change(draftFields().amount, { target: { value: '12' } });
    fireEvent.click(screen.getByTestId('header-save'));

    const txs = await savedTransactions();
    expect(txs).toEqual([
      expect.objectContaining({ id: 'tx-existing', amount: 1200 }),
    ]);
  });
});

/**
 * The expanded transaction form arms a document-level, capture-phase
 * Enter/Escape handler. Both hosts keep this modal mounted after close (the
 * planner keeps its flowEvent; the charts clear it), so the handler must be
 * disarmed on close or it swallows those keys everywhere else in the app.
 */
describe('FlowEventEditModal keyboard handler after close', () => {
  /** An input elsewhere in the app, outside this dialog. */
  function otherInput() {
    const input = document.createElement('input');
    document.body.appendChild(input);
    const reached = vi.fn();
    input.addEventListener('keydown', reached);
    return { input, reached };
  }

  function press(target: HTMLElement, key: 'Enter' | 'Escape') {
    const event = new KeyboardEvent('keydown', {
      key,
      bubbles: true,
      cancelable: true,
    });
    target.dispatchEvent(event);
    return event;
  }

  function expectKeysReachOtherInputs() {
    const { input, reached } = otherInput();
    for (const key of ['Escape', 'Enter'] as const) {
      expect(press(input, key).defaultPrevented).toBe(false);
    }
    expect(reached).toHaveBeenCalledTimes(2);
    input.remove();
  }

  it('captures Enter and Escape while open with the form expanded (control)', () => {
    renderModal();
    const { input, reached } = otherInput();

    expect(press(input, 'Escape').defaultPrevented).toBe(true);
    expect(reached).not.toHaveBeenCalled();
    input.remove();
  });

  it.each([
    ['planner (flowEvent kept)', { isOpen: false }],
    ['charts (flowEvent cleared)', { isOpen: false, flowEvent: undefined }],
  ] as const)(
    'Close from the intent releases Enter and Escape: %s',
    async (_host, closed) => {
      const { onClose, rerender } = renderModal();

      fireEvent.click(screen.getByTestId('header-close'));
      await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
      rerender(closed);

      expectKeysReachOtherInputs();
      expectNoServiceCall();
    },
  );

  it.each([
    ['planner (flowEvent kept)', { isOpen: false }],
    ['charts (flowEvent cleared)', { isOpen: false, flowEvent: undefined }],
  ] as const)(
    'closing with an existing transaction open for edit releases the keys: %s',
    (_host, closed) => {
      const { rerender } = renderModal({
        initialAction: undefined,
        flowEvent: makeFlowEvent({
          change: {
            id: 'chg-1',
            txs: [{ id: 'tx-1', amount: 1000, date: new Date(PAY_ON) }],
          },
        } as Partial<FlowEvent>),
      });
      fireEvent.click(screen.getByRole('button', { name: 'Edit transaction' }));

      rerender(closed);

      expectKeysReachOtherInputs();
      expectNoServiceCall();
    },
  );

  it('reopening without the intent after a close stays collapsed and unarmed', () => {
    const { rerender } = renderModal();

    rerender({ isOpen: false });
    rerender({ isOpen: true, initialAction: undefined });

    expect(
      screen.queryByRole('button', { name: 'Save transaction' }),
    ).toBeNull();
    expectKeysReachOtherInputs();
  });
});
