/**
 * FlowEventEditModal -> receipt detail navigation (slice 5d-2).
 *
 * The attached-receipts strip no longer opens a nested review modal; it raises
 * an open intent that this host turns into dismiss-then-navigate to the
 * full-page receipt detail (so the page never renders behind the modal).
 *
 * This host owns an unsaved-changes guard (`canDismissModal` -> StandardModalLayout
 * `canDismiss`), so opening a receipt must run that guard FIRST and navigate only
 * when the dismissal is confirmed. These tests mount the modal far enough to
 * mount the strip, fire its open intent, and assert:
 *  - no unsaved edits: closes the host and deep-links to the receipt;
 *  - unsaved edits + "Stay": stays put, never navigates (no isOpen desync);
 *  - unsaved edits + "Discard": closes and navigates.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import { FlowEventStatus } from '@my-eb-app/shared/types/budget-tracker';
import type { FlowEvent } from '@my-eb-app/shared/types/budget-tracker';

const { mockNavigate, mockPresentAlert } = vi.hoisted(() => ({
  mockNavigate: vi.fn(),
  mockPresentAlert: vi.fn(),
}));

vi.mock('@/core/hooks/useNavigation', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));
vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({ budgetTrackerService: {}, currency: 'USD' }),
}));
vi.mock('@/features/budget-tracker/hooks/useBudgetPermission', () => ({
  useBudgetPermission: () => ({ isReadOnly: false }),
}));
vi.mock('@/core/hooks/useAppToast', () => ({
  useAppToast: () => ({ presentApiError: vi.fn() }),
}));
vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({ request: vi.fn(), requestOrThrow: vi.fn() }),
}));

// StandardModalLayout: render its body so the strip mounts.
vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ children, isOpen }: any) =>
    isOpen ? <div>{children}</div> : null,
}));

// The strip is exercised in its own test; here it only needs to surface the
// host-supplied open intent so we can fire it.
vi.mock('@/features/receipts/components/EventReceiptsStrip', () => ({
  default: (props: any) => (
    <button
      data-testid="open-receipt"
      onClick={() => props.onOpenReceipt('rc-1')}
    >
      strip
    </button>
  ),
}));

// Light stubs for the form children so the body renders without their internals.
vi.mock('@/core/components/CurrencyInput', () => ({ default: () => <div /> }));
vi.mock('@/core/components/DatePicker/DatePicker', () => ({
  default: () => <div />,
}));
vi.mock('@/core/components/FieldLabel', () => ({ default: () => <div /> }));
vi.mock('@/core/components/FormError', () => ({ default: () => <div /> }));
vi.mock('@/core/components/ProgressBar', () => ({ default: () => <div /> }));
vi.mock('@/core/components/IconButton', () => ({
  IconButton: () => <button />,
}));
vi.mock('@/core/components/Icon', () => ({ Icon: () => <span /> }));
vi.mock('./InlineTransactionForm', () => ({ default: () => <div /> }));
vi.mock('./FlowEventDeleteConfirmDialog', () => ({ default: () => null }));

vi.mock('@ionic/react', () => {
  const Pass = ({ children }: any) => <div>{children}</div>;
  return {
    IonContent: Pass,
    IonList: Pass,
    IonItem: Pass,
    IonText: ({ children }: any) => <span>{children}</span>,
    // Forward onIonInput so a test can produce a real unsaved-changes edit.
    IonInput: ({ onIonInput, value, placeholder }: any) => (
      <input
        placeholder={placeholder}
        value={value ?? ''}
        onChange={(e) => onIonInput?.({ detail: { value: e.target.value } })}
      />
    ),
    IonTextarea: () => <textarea />,
    IonSelect: Pass,
    IonSelectOption: Pass,
    IonButton: ({ children, onClick }: any) => (
      <button onClick={onClick}>{children}</button>
    ),
    useIonAlert: () => [mockPresentAlert],
  };
});

import FlowEventEditModal from './FlowEventEditModal';

function makeFlowEvent(): FlowEvent {
  return {
    pos: 2,
    nm: 'Electric Bill',
    amt: 100,
    payOn: new Date('2026-01-15T12:00:00.000Z'),
    sts: FlowEventStatus.Scheduled,
    schId: 'sch-1',
    item: {
      bgt: 'budget-1',
      id: 'item-1',
      act: 'act-1',
      cat: 'cat-1',
      des: '',
      trk: false,
      category: { typ: 'E' },
    },
  } as unknown as FlowEvent;
}

const accounts = [{ id: 'act-1', nm: 'Checking' }] as any;
const categories = [
  { id: 'cat-1', typ: 'E', nm: 'Food', sort: 0, par: null },
] as any;

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Drives canDismissModal's alert: invokes the button with the given role. */
function answerDiscardPrompt(role: 'cancel' | 'destructive') {
  mockPresentAlert.mockImplementation((opts: any) => {
    const button = opts.buttons.find((b: any) => b.role === role);
    button.handler();
  });
}

beforeEach(() => {
  mockNavigate.mockReset();
  mockPresentAlert.mockReset();
});

describe('FlowEventEditModal receipt-strip navigation', () => {
  it('with no unsaved edits, dismisses the modal then deep-links to the receipt detail page', async () => {
    const onClose = vi.fn();
    const { getByTestId } = render(
      <FlowEventEditModal
        isOpen
        onClose={onClose}
        flowEvent={makeFlowEvent()}
        accounts={accounts}
        categories={categories}
      />,
    );

    fireEvent.click(getByTestId('open-receipt'));
    await flush();

    // No unsaved changes -> no discard prompt, straight through.
    expect(mockPresentAlert).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mockNavigate).toHaveBeenCalledWith(
      '/tracker/budget/budget-1/receipts/rc-1',
    );
  });

  it('with unsaved edits, "Stay" keeps the modal open and does NOT navigate', async () => {
    const onClose = vi.fn();
    const { getByTestId, getByPlaceholderText } = render(
      <FlowEventEditModal
        isOpen
        onClose={onClose}
        flowEvent={makeFlowEvent()}
        accounts={accounts}
        categories={categories}
      />,
    );

    // Produce an unsaved edit so the guard prompts.
    fireEvent.change(getByPlaceholderText('Enter name'), {
      target: { value: 'Edited name' },
    });
    answerDiscardPrompt('cancel');

    fireEvent.click(getByTestId('open-receipt'));
    await flush();

    // The discard prompt fired and the user chose to stay: no close, no navigate.
    expect(mockPresentAlert).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('with unsaved edits, "Discard" closes the modal and navigates', async () => {
    const onClose = vi.fn();
    const { getByTestId, getByPlaceholderText } = render(
      <FlowEventEditModal
        isOpen
        onClose={onClose}
        flowEvent={makeFlowEvent()}
        accounts={accounts}
        categories={categories}
      />,
    );

    fireEvent.change(getByPlaceholderText('Enter name'), {
      target: { value: 'Edited name' },
    });
    answerDiscardPrompt('destructive');

    fireEvent.click(getByTestId('open-receipt'));
    await flush();

    expect(mockPresentAlert).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mockNavigate).toHaveBeenCalledWith(
      '/tracker/budget/budget-1/receipts/rc-1',
    );
  });
});
