import { describe, it, expect, vi } from 'vitest';
import {
  render,
  screen,
  fireEvent,
  waitFor,
  act,
} from '@testing-library/react';
import ScheduleForm from './ScheduleForm';
import type { ScheduleForFlowUpdate } from '@my-eb-app/shared/schemas';

/**
 * Integration tests for ScheduleForm res/del preservation
 *
 * These tests use the REAL ScheduleForm component (not mocked) to verify
 * that res/del arrays are correctly preserved when non-timing fields change.
 *
 * This is an integration test because it tests the actual component behavior
 * with real React state management, not just the logic in isolation.
 */

// Mock dependencies that ScheduleForm needs
vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({
    currency: 'USD',
  }),
}));

vi.mock('@/core/components/CurrencyInput', () => ({
  default: ({ value, onIonChange, onIonBlur }: any) => (
    <input
      data-testid="currency-input"
      value={value}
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
      onChange={(e) => onChange?.(new Date(e.target.value).toISOString())}
    />
  ),
}));

vi.mock('@/core/components/FormError', () => ({
  default: () => null,
}));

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
      value={value}
      onChange={(e) => onIonInput?.({ detail: { value: e.target.value } })}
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
  IonSegment: ({ children, value, onIonChange: _onIonChange }: any) => (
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
  IonNote: ({ children }: any) => <span>{children}</span>,
}));

describe('ScheduleForm Integration - res/del preservation with real component', () => {
  /**
   * These tests use the REAL ScheduleForm component to verify end-to-end behavior.
   * They confirm that when a schedule has res/del arrays:
   * 1. The component correctly initializes from originalSchedule
   * 2. Non-timing changes (amount) preserve res/del
   * 3. The onChange callback receives the complete schedule with res/del
   */

  it('should preserve res array through multiple onChange calls', async () => {
    const onChange = vi.fn();
    const onValidationChange = vi.fn();

    const scheduleWithRes: ScheduleForFlowUpdate = {
      id: 'schedule-123',
      amt: 10000,
      rep: true,
      weekly: false,
      evy: 1,
      dts: [15],
      beg: new Date('2025-01-15'),
      res: [1, 2, 3],
      del: [],
    };

    render(
      <ScheduleForm
        schedule={scheduleWithRes}
        originalSchedule={scheduleWithRes}
        onChange={onChange}
        onValidationChange={onValidationChange}
      />,
    );

    // Wait for initial render to complete
    await waitFor(() => {
      expect(onChange).toHaveBeenCalled();
    });

    // Get the most recent call
    const calls = onChange.mock.calls;
    const lastSchedule = calls[calls.length - 1][0] as ScheduleForFlowUpdate;

    // res should be preserved from originalSchedule
    expect(lastSchedule.res).toEqual([1, 2, 3]);
    expect(lastSchedule.id).toBe('schedule-123');
  });

  it('should preserve del array through multiple onChange calls', async () => {
    const onChange = vi.fn();
    const onValidationChange = vi.fn();

    const scheduleWithDel: ScheduleForFlowUpdate = {
      id: 'schedule-456',
      amt: 20000,
      rep: true,
      weekly: false,
      evy: 1,
      dts: [1],
      beg: new Date('2025-01-01'),
      res: [],
      del: [4, 5, 6, 7],
    };

    render(
      <ScheduleForm
        schedule={scheduleWithDel}
        originalSchedule={scheduleWithDel}
        onChange={onChange}
        onValidationChange={onValidationChange}
      />,
    );

    await waitFor(() => {
      expect(onChange).toHaveBeenCalled();
    });

    const calls = onChange.mock.calls;
    const lastSchedule = calls[calls.length - 1][0] as ScheduleForFlowUpdate;

    expect(lastSchedule.del).toEqual([4, 5, 6, 7]);
    expect(lastSchedule.id).toBe('schedule-456');
  });

  it('should preserve both res and del when editing amount', async () => {
    const onChange = vi.fn();
    const onValidationChange = vi.fn();

    const scheduleWithBoth: ScheduleForFlowUpdate = {
      id: 'schedule-789',
      amt: 15000,
      rep: true,
      weekly: false,
      evy: 1,
      dts: [10, 25],
      beg: new Date('2025-01-10'),
      res: [1, 2],
      del: [3, 4],
    };

    render(
      <ScheduleForm
        schedule={scheduleWithBoth}
        originalSchedule={scheduleWithBoth}
        onChange={onChange}
        onValidationChange={onValidationChange}
      />,
    );

    // Wait for initial render
    await waitFor(() => {
      expect(onChange).toHaveBeenCalled();
    });

    // Clear mock to track new calls
    onChange.mockClear();

    // Change the amount
    const currencyInput = screen.getByTestId('currency-input');
    await act(async () => {
      fireEvent.change(currencyInput, { target: { value: '$250.00' } });
    });

    // Wait for onChange to be called with new amount
    await waitFor(() => {
      expect(onChange).toHaveBeenCalled();
    });

    const calls = onChange.mock.calls;
    const lastSchedule = calls[calls.length - 1][0] as ScheduleForFlowUpdate;

    // Both res and del should be preserved after amount change
    expect(lastSchedule.res).toEqual([1, 2]);
    expect(lastSchedule.del).toEqual([3, 4]);
    expect(lastSchedule.id).toBe('schedule-789');
  });

  it('should preserve startPos along with res/del', async () => {
    const onChange = vi.fn();
    const onValidationChange = vi.fn();

    const scheduleWithStartPos: ScheduleForFlowUpdate = {
      id: 'schedule-start',
      amt: 10000,
      rep: true,
      weekly: false,
      evy: 1,
      dts: [5],
      beg: new Date('2025-01-05'),
      startPos: 10,
      res: [10, 11, 12],
      del: [13],
    };

    render(
      <ScheduleForm
        schedule={scheduleWithStartPos}
        originalSchedule={scheduleWithStartPos}
        onChange={onChange}
        onValidationChange={onValidationChange}
      />,
    );

    await waitFor(() => {
      expect(onChange).toHaveBeenCalled();
    });

    const calls = onChange.mock.calls;
    const lastSchedule = calls[calls.length - 1][0] as ScheduleForFlowUpdate;

    expect(lastSchedule.startPos).toBe(10);
    expect(lastSchedule.res).toEqual([10, 11, 12]);
    expect(lastSchedule.del).toEqual([13]);
  });

  it('should handle weekly schedule with res/del', async () => {
    const onChange = vi.fn();
    const onValidationChange = vi.fn();

    const weeklySchedule: ScheduleForFlowUpdate = {
      id: 'weekly-schedule',
      amt: 5000,
      rep: true,
      weekly: true,
      evy: 1,
      dys: [2, 4, 6], // Mon, Wed, Fri
      beg: new Date('2025-01-06'),
      res: [1, 3, 5, 7],
      del: [2, 4],
    };

    render(
      <ScheduleForm
        schedule={weeklySchedule}
        originalSchedule={weeklySchedule}
        onChange={onChange}
        onValidationChange={onValidationChange}
      />,
    );

    await waitFor(() => {
      expect(onChange).toHaveBeenCalled();
    });

    const calls = onChange.mock.calls;
    const lastSchedule = calls[calls.length - 1][0] as ScheduleForFlowUpdate;

    expect(lastSchedule.weekly).toBe(true);
    expect(lastSchedule.dys).toEqual([2, 4, 6]);
    expect(lastSchedule.res).toEqual([1, 3, 5, 7]);
    expect(lastSchedule.del).toEqual([2, 4]);
  });

  describe('Flow-level changes preserve schedule res/del', () => {
    it('should preserve res/del when schedule is not directly edited (simulating flow name change)', async () => {
      const onChange = vi.fn();
      const onValidationChange = vi.fn();

      // Schedule with res/del - user will NOT interact with this, only change flow name
      const scheduleWithPositions: ScheduleForFlowUpdate = {
        id: 'untouched-schedule',
        amt: 10000,
        rep: true,
        weekly: false,
        evy: 1,
        dts: [15],
        beg: new Date('2025-01-15'),
        res: [1, 2, 3, 4, 5],
        del: [6, 7],
      };

      render(
        <ScheduleForm
          schedule={scheduleWithPositions}
          originalSchedule={scheduleWithPositions}
          onChange={onChange}
          onValidationChange={onValidationChange}
        />,
      );

      // Wait for ScheduleForm's useEffect to call onChange
      // This simulates what happens when the modal opens - ScheduleForm mounts and calls onChange
      await waitFor(() => {
        expect(onChange).toHaveBeenCalled();
      });

      // The schedule sent to onChange should have res/del preserved
      // even though the user didn't interact with the schedule form
      const calls = onChange.mock.calls;
      const lastSchedule = calls[calls.length - 1][0] as ScheduleForFlowUpdate;

      expect(lastSchedule.id).toBe('untouched-schedule');
      expect(lastSchedule.res).toEqual([1, 2, 3, 4, 5]);
      expect(lastSchedule.del).toEqual([6, 7]);
    });
  });

  describe('End date keeps res/del on or before it (R015)', () => {
    it('sends only the positions the new end date keeps', async () => {
      const onChange = vi.fn();
      const originalSchedule: ScheduleForFlowUpdate = {
        id: 'schedule-end',
        amt: 10000,
        rep: true,
        weekly: false,
        evy: 1,
        dts: [28],
        beg: new Date('2026-09-28T12:00:00.000Z'),
        res: [1, 10],
        del: [11],
      };

      render(
        <ScheduleForm
          schedule={{
            ...originalSchedule,
            hasEnd: true,
            // Position 9 is 2027-05-28; 10 and 11 fall after it.
            end: new Date('2027-05-28T12:00:00.000Z'),
          }}
          originalSchedule={originalSchedule}
          onChange={onChange}
          onValidationChange={vi.fn()}
        />,
      );

      await waitFor(() => expect(onChange).toHaveBeenCalled());
      const last = onChange.mock.calls[onChange.mock.calls.length - 1][0];
      expect(last.res).toEqual([1]);
      expect(last.del).toEqual([]);
    });
  });

  describe('Timing change clears res/del', () => {
    it('should clear res/del when schedule prop has different timing than originalSchedule', async () => {
      const onChange = vi.fn();
      const onValidationChange = vi.fn();

      // Original schedule with res/del
      const originalSchedule: ScheduleForFlowUpdate = {
        id: 'schedule-timing',
        amt: 10000,
        rep: true,
        weekly: false,
        evy: 1,
        dts: [15],
        beg: new Date('2025-01-15'),
        res: [1, 2, 3],
        del: [4, 5],
      };

      // Modified schedule with different timing (different dts)
      const modifiedSchedule: ScheduleForFlowUpdate = {
        ...originalSchedule,
        dts: [1, 15], // Added another date - timing changed!
      };

      render(
        <ScheduleForm
          schedule={modifiedSchedule}
          originalSchedule={originalSchedule}
          onChange={onChange}
          onValidationChange={onValidationChange}
        />,
      );

      await waitFor(() => {
        expect(onChange).toHaveBeenCalled();
      });

      const calls = onChange.mock.calls;
      const lastSchedule = calls[calls.length - 1][0] as ScheduleForFlowUpdate;

      // res and del should be cleared because timing changed
      expect(lastSchedule.res).toEqual([]);
      expect(lastSchedule.del).toEqual([]);
    });
  });
});
