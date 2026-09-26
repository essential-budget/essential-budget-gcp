/**
 * DatePicker commit and dismiss rules (R008, D-119, locked decision L8).
 *
 * The report: scrolling the month or year wheel of the Start Date calendar
 * closed the calendar before a day could be picked. With no Done/Cancel
 * buttons, Ionic confirms on every wheel change, so each scroll emits
 * `ionChange`, and the picker used to commit and dismiss on every one.
 *
 * This file pins the component's side of the fix with Ionic's web components
 * stubbed (jsdom cannot run them):
 *   - an `ionChange` while the element carries `month-year-picker-open` is
 *     browsing: no `onChange`, no dismiss;
 *   - an `ionChange` without it is a day tap: exactly one `onChange` and one
 *     dismiss, as before;
 *   - a dismiss without a commit puts the element back on the form's value
 *     (`value` and `reset`), and a dismiss after a commit leaves it alone.
 *
 * Whether Ionic still sets that class and still emits on wheel changes is
 * pinned against the installed source by `DatePicker.ionicPin.test.ts`, and
 * the real component is driven in a browser by
 * `e2e/tests/user-flows/date-picker.spec.ts`.
 */
import React, { useState } from 'react';
import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest';
import { act, render, screen } from '@testing-library/react';

type ResetFn = (startDate?: string) => Promise<void>;
type DatetimeNode = HTMLDivElement & {
  value?: string | null;
  reset: Mock<ResetFn>;
};

const { stub } = vi.hoisted(() => ({
  stub: {
    dismiss: vi.fn(async () => true),
    onDidDismiss: undefined as (() => Promise<void> | void) | undefined,
    datetime: null as DatetimeNode | null,
  },
}));

vi.mock('@ionic/react', async () => {
  const ReactActual = await import('react');
  const IonModal = ReactActual.forwardRef(
    (
      {
        children,
        onDidDismiss,
      }: { children?: React.ReactNode; onDidDismiss?: () => void },
      ref: React.Ref<{ dismiss: () => Promise<boolean> }>,
    ) => {
      stub.onDidDismiss = onDidDismiss;
      ReactActual.useImperativeHandle(ref, () => ({
        dismiss: stub.dismiss,
      }));
      return <div data-testid="modal">{children}</div>;
    },
  );
  IonModal.displayName = 'IonModalStub';

  const IonDatetime = ReactActual.forwardRef(
    (
      {
        value,
        onIonChange,
      }: { value?: string; onIonChange?: (e: CustomEvent) => void },
      ref: React.ForwardedRef<DatetimeNode>,
    ) => {
      const nodeRef = ReactActual.useRef<DatetimeNode | null>(null);
      // Like @ionic/react, the element receives `value` as a property, and
      // `onIonChange` listens to the element's own `ionChange` event.
      ReactActual.useEffect(() => {
        if (nodeRef.current) nodeRef.current.value = value;
      }, [value]);
      ReactActual.useEffect(() => {
        const node = nodeRef.current;
        if (!node) return undefined;
        // Every ionChange this file dispatches is a CustomEvent.
        const listener = (e: Event) => onIonChange?.(e as CustomEvent);
        node.addEventListener('ionChange', listener);
        return () => node.removeEventListener('ionChange', listener);
      }, [onIonChange]);
      return (
        <div
          data-testid="datetime"
          ref={(node) => {
            if (node && !('reset' in node)) {
              Object.assign(node, {
                reset: vi.fn<ResetFn>(async () => undefined),
              });
            }
            // Safe: `reset`, the one member DatetimeNode adds, is attached
            // just above; `value` is optional.
            const el = node as DatetimeNode | null;
            nodeRef.current = el;
            stub.datetime = el;
            if (typeof ref === 'function') {
              ref(el);
            } else if (ref) {
              ref.current = el;
            }
          }}
        />
      );
    },
  );
  IonDatetime.displayName = 'IonDatetimeStub';

  return {
    IonDatetimeButton: ({ children }: { children?: React.ReactNode }) => (
      <div data-testid="datetime-button">{children}</div>
    ),
    IonModal,
    IonDatetime,
  };
});

vi.mock('@/core/components/Icon', () => ({
  Icon: () => <span />,
}));

import DatePicker, {
  isMonthYearNavigation,
  MONTH_YEAR_PICKER_OPEN_CLASS,
} from './DatePicker';

const ORIGINAL = '2026-05-01';

function datetime(): DatetimeNode {
  if (!stub.datetime) throw new Error('datetime not rendered');
  return stub.datetime;
}

/** What Ionic does when the month or year wheel settles on a value. */
function scrollWheel(value: string) {
  const el = datetime();
  el.classList.add(MONTH_YEAR_PICKER_OPEN_CLASS);
  // Ionic's confirm() writes the element's value before emitting.
  el.value = value;
  act(() => {
    el.dispatchEvent(new CustomEvent('ionChange', { detail: { value } }));
  });
}

/** Closing the wheels: Ionic removes the class on re-render. */
function closeWheels() {
  datetime().classList.remove(MONTH_YEAR_PICKER_OPEN_CLASS);
}

/** What Ionic does when a day is tapped in the calendar grid. */
function tapDay(value: string) {
  const el = datetime();
  el.value = value;
  act(() => {
    el.dispatchEvent(new CustomEvent('ionChange', { detail: { value } }));
  });
}

async function dismissModal() {
  await act(async () => {
    await stub.onDidDismiss?.();
  });
}

/** A host form that keeps the picked value, like ScheduleForm's Start date. */
function Host({
  initial,
  onChangeSpy,
}: {
  initial?: string;
  onChangeSpy: (v: string | undefined) => void;
}) {
  const [date, setDate] = useState<string | undefined>(initial);
  return (
    <>
      <output data-testid="form-value">{date ?? 'none'}</output>
      <DatePicker
        value={date}
        onChange={(v) => {
          onChangeSpy(v);
          setDate(v);
        }}
      />
    </>
  );
}

describe('DatePicker (R008)', () => {
  beforeEach(() => {
    stub.dismiss.mockClear();
    stub.onDidDismiss = undefined;
    stub.datetime = null;
  });

  it('ignores month and year wheel changes: no onChange and no dismiss', () => {
    const onChange = vi.fn();
    render(<Host initial={ORIGINAL} onChangeSpy={onChange} />);

    scrollWheel('2026-08-01');
    scrollWheel('2028-08-01');

    expect(onChange).not.toHaveBeenCalled();
    expect(stub.dismiss).not.toHaveBeenCalled();
    expect(screen.getByTestId('form-value')).toHaveTextContent(ORIGINAL);
  });

  it('commits a day tap with exactly one onChange and one dismiss', () => {
    const onChange = vi.fn();
    render(<Host initial={ORIGINAL} onChangeSpy={onChange} />);

    tapDay('2026-05-14');

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('2026-05-14');
    expect(stub.dismiss).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('form-value')).toHaveTextContent('2026-05-14');
  });

  it('commits the day tapped after browsing, and only that day', async () => {
    const onChange = vi.fn();
    render(<Host initial={ORIGINAL} onChangeSpy={onChange} />);

    scrollWheel('2027-05-01');
    scrollWheel('2027-11-01');
    closeWheels();
    tapDay('2027-11-20');

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('2027-11-20');
    expect(stub.dismiss).toHaveBeenCalledTimes(1);

    // The dismiss that follows a commit does not undo it.
    await dismissModal();
    expect(datetime().reset).not.toHaveBeenCalled();
    expect(datetime().value).toBe('2027-11-20');
    expect(screen.getByTestId('form-value')).toHaveTextContent('2027-11-20');
  });

  it('restores the original value when dismissed without a day tap', async () => {
    const onChange = vi.fn();
    render(<Host initial={ORIGINAL} onChangeSpy={onChange} />);

    scrollWheel('2029-02-01');
    expect(datetime().value).toBe('2029-02-01');

    await dismissModal();

    expect(onChange).not.toHaveBeenCalled();
    expect(datetime().value).toBe(ORIGINAL);
    expect(datetime().reset).toHaveBeenCalledTimes(1);
    expect(datetime().reset).toHaveBeenCalledWith(ORIGINAL);
    expect(screen.getByTestId('form-value')).toHaveTextContent(ORIGINAL);
  });

  it('restores an empty field to empty', async () => {
    const onChange = vi.fn();
    render(<Host onChangeSpy={onChange} />);

    scrollWheel('2027-03-01');
    await dismissModal();

    expect(onChange).not.toHaveBeenCalled();
    expect(datetime().value).toBeUndefined();
    expect(datetime().reset).toHaveBeenCalledWith(undefined);
  });

  it('restores to the latest committed value, not the one it first opened with', async () => {
    const onChange = vi.fn();
    render(<Host initial={ORIGINAL} onChangeSpy={onChange} />);

    // First open: a day is picked, which closes the calendar.
    tapDay('2026-06-10');
    await dismissModal();

    // Second open: browse, then close without picking.
    scrollWheel('2030-01-01');
    await dismissModal();

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(datetime().value).toBe('2026-06-10');
    expect(datetime().reset).toHaveBeenCalledTimes(1);
    expect(datetime().reset).toHaveBeenCalledWith('2026-06-10');
  });

  it('treats only an element carrying the class as browsing', () => {
    const el = document.createElement('div');
    const seen: boolean[] = [];
    el.addEventListener('ionChange', (e) => {
      seen.push(isMonthYearNavigation(e));
    });

    el.dispatchEvent(new CustomEvent('ionChange'));
    el.classList.add(MONTH_YEAR_PICKER_OPEN_CLASS);
    el.dispatchEvent(new CustomEvent('ionChange'));
    el.classList.remove(MONTH_YEAR_PICKER_OPEN_CLASS);
    el.dispatchEvent(new CustomEvent('ionChange'));

    expect(seen).toEqual([false, true, false]);

    // An event that never reached an element (no target) is not browsing.
    expect(isMonthYearNavigation(new CustomEvent('ionChange'))).toBe(false);
  });
});
