import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import type { ScheduleForItemUpdate } from '@my-eb-app/shared/schemas';

vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({ currency: 'USD' }),
}));

vi.mock('@/core/components/CurrencyInput', () => ({
  default: ({ value, onIonChange, onIonBlur }: any) => (
    <input
      data-testid="currency-input"
      value={value ?? ''}
      onChange={(e) => onIonChange?.({ detail: { value: e.target.value } })}
      onBlur={() => onIonBlur?.()}
    />
  ),
}));

vi.mock('@/core/components/DatePicker', () => ({
  default: ({ value, onChange }: any) => (
    <input
      data-testid="date-picker"
      type="date"
      value={value ? new Date(value).toISOString().split('T')[0] : ''}
      onChange={(e) =>
        onChange?.(new Date(e.target.value).toISOString())
      }
    />
  ),
}));

// Render the real FormError so we can observe error visibility (no mock to null).
vi.mock('@ionic/react', () => ({
  IonList: ({ children, className }: any) => (
    <div className={className}>{children}</div>
  ),
  IonItem: ({ children }: any) => <div>{children}</div>,
  IonLabel: ({ children }: any) => <label>{children}</label>,
  IonInput: ({ value, onIonInput, type, min }: any) => (
    <input
      data-testid={type === 'number' ? 'number-input' : 'text-input'}
      type={type}
      min={min}
      value={value ?? ''}
      onChange={(e) =>
        onIonInput?.({ detail: { value: e.target.value } })
      }
    />
  ),
  IonSelect: ({ children, value, onIonChange, multiple }: any) => (
    <select
      data-testid="ion-select"
      value={multiple ? value : value}
      multiple={multiple}
      onChange={(e) => {
        const selectedOptions = Array.from(e.target.selectedOptions).map(
          (o: any) => (isNaN(Number(o.value)) ? o.value : Number(o.value)),
        );
        onIonChange?.({
          detail: { value: multiple ? selectedOptions : selectedOptions[0] },
        });
      }}
    >
      {children}
    </select>
  ),
  IonSelectOption: ({ children, value }: any) => (
    <option value={value}>{children}</option>
  ),
  IonSegment: ({ children, value }: any) => (
    <div data-testid="ion-segment" data-value={value}>
      {children}
    </div>
  ),
  IonSegmentButton: ({ children, value }: any) => (
    <button data-testid={`segment-${value}`} data-value={value}>
      {children}
    </button>
  ),
  IonText: ({ children }: any) => <span>{children}</span>,
  IonNote: ({ children, className }: any) => (
    <span className={className}>{children}</span>
  ),
}));

import ScheduleForm from './ScheduleForm';

/**
 * Closes the loop on issue #2 (schedule validation visibility).
 * ItemEditModal.scheduleErrors.test.tsx already covers that the modal
 * passes `validateOnMount=true` to ScheduleForm when a schedule has
 * errors and that the danger icon renders. This test confirms the
 * downstream effect: the inline FormError message is visible inside
 * the form when ScheduleForm is rendered with validateOnMount=true.
 */
describe('ScheduleForm — validateOnMount surfaces inline errors immediately', () => {
  it('renders the "Start date must match a selected date" error text on mount when the start date does not match the selected day-of-month', async () => {
    // Monthly on the 1st but beg=Apr 30 — guaranteed mismatch.
    const schedule: ScheduleForItemUpdate = {
      id: 'sch-1',
      amt: 1605,
      rep: true,
      weekly: false,
      evy: 1,
      dts: [1],
      beg: new Date('2026-04-30T12:00:00Z'),
    };

    render(
      <ScheduleForm
        schedule={schedule}
        originalSchedule={schedule}
        onChange={vi.fn()}
        onValidationChange={vi.fn()}
        validateOnMount
      />,
    );

    await waitFor(() => {
      expect(
        screen.getByText(/Start date must match a selected date:\s*1st/),
      ).toBeInTheDocument();
    });
  });

  it('does NOT render the start-date error on mount when validateOnMount is false (default)', async () => {
    const schedule: ScheduleForItemUpdate = {
      id: 'sch-1',
      amt: 1605,
      rep: true,
      weekly: false,
      evy: 1,
      dts: [1],
      beg: new Date('2026-04-30T12:00:00Z'),
    };

    render(
      <ScheduleForm
        schedule={schedule}
        originalSchedule={schedule}
        onChange={vi.fn()}
        onValidationChange={vi.fn()}
      />,
    );

    // Give the form a tick to settle; the error must still be hidden.
    await new Promise((r) => setTimeout(r, 50));
    expect(
      screen.queryByText(/Start date must match a selected date/),
    ).toBeNull();
  });
});
