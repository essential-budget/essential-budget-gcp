import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { ComponentProps } from 'react';
import ScheduleForm from './ScheduleForm';
import type {
  FlowEventChange,
  ScheduleForFlowUpdate,
} from '@my-eb-app/shared/schemas';

type ScheduleFormProps = ComponentProps<typeof ScheduleForm>;

/**
 * `count` customizations at positions 1..count; `txCount` active
 * transactions, all on the first one.
 */
function changes(count: number, txCount = 0): FlowEventChange[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `chg-${i + 1}`,
    budgetId: 'budget-1',
    itemId: 'flow-1',
    schId: 'sch-1',
    pos: i + 1,
    upd: '2025-01-01T12:00:00.000Z',
    txs:
      i === 0
        ? Array.from({ length: txCount }, (_, t) => ({
            id: `tx-${t}`,
            amount: -1000,
            date: new Date('2025-01-15T12:00:00.000Z'),
          }))
        : [],
  }));
}

// Mock the AppContext
vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({
    currency: 'USD',
  }),
}));

// Mock CurrencyInput to simplify testing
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

// Mock DatePicker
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

// Mock FormError
vi.mock('@/core/components/FormError', () => ({
  default: () => null,
}));

// Mock Ionic components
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

describe('ScheduleForm - res/del preservation', () => {
  let onChange: Mock<ScheduleFormProps['onChange']>;
  let onValidationChange: Mock<ScheduleFormProps['onValidationChange']>;

  beforeEach(() => {
    onChange = vi.fn<ScheduleFormProps['onChange']>();
    onValidationChange = vi.fn<ScheduleFormProps['onValidationChange']>();
  });

  /**
   * Tests for the core bug fix:
   * When editing a schedule (changing amount, etc.), the res and del arrays
   * must be preserved from the original schedule.
   */
  describe('preserves res/del arrays when timing does not change', () => {
    it('should preserve res array when only amount changes', async () => {
      const originalSchedule: ScheduleForFlowUpdate = {
        id: 'schedule-123',
        amt: 10000,
        rep: true,
        weekly: false,
        evy: 1,
        dts: [15],
        beg: new Date('2025-01-15'),
        res: [1, 2, 3], // 3 resolved positions
        del: [4], // 1 deleted position
      };

      render(
        <ScheduleForm
          schedule={originalSchedule}
          originalSchedule={originalSchedule}
          onChange={onChange}
          onValidationChange={onValidationChange}
        />,
      );

      // Wait for initial render and useEffect
      await waitFor(() => {
        expect(onChange).toHaveBeenCalled();
      });

      // Get the last call to onChange
      const lastCall = onChange.mock.calls[onChange.mock.calls.length - 1][0];

      // Verify res and del are preserved
      expect(lastCall.res).toEqual([1, 2, 3]);
      expect(lastCall.del).toEqual([4]);
    });

    it('should preserve res array when schedule has resolved positions and amount is edited', async () => {
      const originalSchedule: ScheduleForFlowUpdate = {
        id: 'schedule-456',
        amt: 50000,
        rep: true,
        weekly: false,
        evy: 1,
        dts: [1],
        beg: new Date('2025-01-01'),
        res: [1, 2, 3, 4, 5], // 5 resolved positions
      };

      render(
        <ScheduleForm
          schedule={originalSchedule}
          originalSchedule={originalSchedule}
          onChange={onChange}
          onValidationChange={onValidationChange}
        />,
      );

      // Clear previous calls
      onChange.mockClear();

      // Simulate amount change by changing the currency input
      const currencyInput = screen.getByTestId('currency-input');
      fireEvent.change(currencyInput, { target: { value: '$600.00' } });

      await waitFor(() => {
        expect(onChange).toHaveBeenCalled();
      });

      // Get the last call to onChange
      const lastCall = onChange.mock.calls[onChange.mock.calls.length - 1][0];

      // res should still be preserved
      expect(lastCall.res).toEqual([1, 2, 3, 4, 5]);
    });

    it('should preserve del array when schedule has deleted positions', async () => {
      const originalSchedule: ScheduleForFlowUpdate = {
        id: 'schedule-789',
        amt: 25000,
        rep: true,
        weekly: true,
        evy: 2,
        dys: [2, 4], // Mon, Wed
        beg: new Date('2025-01-06'),
        del: [1, 3, 5, 7], // 4 deleted positions
      };

      render(
        <ScheduleForm
          schedule={originalSchedule}
          originalSchedule={originalSchedule}
          onChange={onChange}
          onValidationChange={onValidationChange}
        />,
      );

      await waitFor(() => {
        expect(onChange).toHaveBeenCalled();
      });

      const lastCall = onChange.mock.calls[onChange.mock.calls.length - 1][0];

      expect(lastCall.del).toEqual([1, 3, 5, 7]);
    });

    it('should preserve both res and del when both exist', async () => {
      const originalSchedule: ScheduleForFlowUpdate = {
        id: 'schedule-both',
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
          schedule={originalSchedule}
          originalSchedule={originalSchedule}
          onChange={onChange}
          onValidationChange={onValidationChange}
        />,
      );

      await waitFor(() => {
        expect(onChange).toHaveBeenCalled();
      });

      const lastCall = onChange.mock.calls[onChange.mock.calls.length - 1][0];

      expect(lastCall.res).toEqual([1, 2]);
      expect(lastCall.del).toEqual([3, 4]);
    });

    it('should preserve schedule id from original', async () => {
      const originalSchedule: ScheduleForFlowUpdate = {
        id: 'unique-schedule-id',
        amt: 10000,
        rep: true,
        weekly: false,
        evy: 1,
        dts: [15],
        beg: new Date('2025-01-15'),
        res: [1],
      };

      render(
        <ScheduleForm
          schedule={originalSchedule}
          originalSchedule={originalSchedule}
          onChange={onChange}
          onValidationChange={onValidationChange}
        />,
      );

      await waitFor(() => {
        expect(onChange).toHaveBeenCalled();
      });

      const lastCall = onChange.mock.calls[onChange.mock.calls.length - 1][0];

      expect(lastCall.id).toBe('unique-schedule-id');
    });
  });

  describe('clears res/del arrays when timing changes', () => {
    it('should clear res/del when schedule timing has changed', async () => {
      // Original schedule with resolved and deleted positions
      const originalSchedule: ScheduleForFlowUpdate = {
        id: 'schedule-123',
        amt: 10000,
        rep: true,
        weekly: false,
        evy: 1,
        dts: [15], // Monthly on 15th
        beg: new Date('2025-01-15'),
        res: [1, 2, 3],
        del: [4, 5],
      };

      // Modified schedule with different timing (different dates)
      const modifiedSchedule: ScheduleForFlowUpdate = {
        ...originalSchedule,
        dts: [1, 15], // Changed to 1st AND 15th - timing change!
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

      const lastCall = onChange.mock.calls[onChange.mock.calls.length - 1][0];

      // res and del should be cleared to empty arrays (not undefined)
      // because timing changed
      expect(lastCall.res).toEqual([]);
      expect(lastCall.del).toEqual([]);
    });

    it('should clear res/del when switching from monthly to weekly', async () => {
      const originalSchedule: ScheduleForFlowUpdate = {
        id: 'schedule-456',
        amt: 20000,
        rep: true,
        weekly: false, // Monthly
        evy: 1,
        dts: [10],
        beg: new Date('2025-01-10'),
        res: [1, 2],
        del: [3],
      };

      // Changed to weekly
      const modifiedSchedule: ScheduleForFlowUpdate = {
        ...originalSchedule,
        weekly: true,
        dys: [1], // Monday
        dts: undefined,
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

      const lastCall = onChange.mock.calls[onChange.mock.calls.length - 1][0];

      expect(lastCall.res).toEqual([]);
      expect(lastCall.del).toEqual([]);
    });

    it('should clear res/del when frequency interval changes', async () => {
      const originalSchedule: ScheduleForFlowUpdate = {
        id: 'schedule-789',
        amt: 15000,
        rep: true,
        weekly: false,
        evy: 1, // Every month
        dts: [5],
        beg: new Date('2025-01-05'),
        res: [1, 2, 3, 4],
      };

      // Changed to every 2 months
      const modifiedSchedule: ScheduleForFlowUpdate = {
        ...originalSchedule,
        evy: 2,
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

      const lastCall = onChange.mock.calls[onChange.mock.calls.length - 1][0];

      expect(lastCall.res).toEqual([]);
    });
  });

  describe('handles new schedules correctly', () => {
    it('should not fail when originalSchedule is undefined', async () => {
      const newSchedule: ScheduleForFlowUpdate = {
        amt: 10000,
        rep: true,
        weekly: false,
        evy: 1,
      };

      render(
        <ScheduleForm
          schedule={newSchedule}
          originalSchedule={undefined}
          onChange={onChange}
          onValidationChange={onValidationChange}
        />,
      );

      await waitFor(() => {
        expect(onChange).toHaveBeenCalled();
      });

      // Should not throw and should work normally
      const lastCall = onChange.mock.calls[onChange.mock.calls.length - 1][0];
      expect(lastCall.amt).toBe(10000);
      expect(lastCall.res).toBeUndefined();
      expect(lastCall.del).toBeUndefined();
    });

    it('should not add res/del to new schedule without originalSchedule', async () => {
      const newSchedule: ScheduleForFlowUpdate = {
        amt: 5000,
        rep: false,
        on: new Date('2025-06-15'),
      };

      render(
        <ScheduleForm
          schedule={newSchedule}
          originalSchedule={undefined}
          onChange={onChange}
          onValidationChange={onValidationChange}
        />,
      );

      await waitFor(() => {
        expect(onChange).toHaveBeenCalled();
      });

      const lastCall = onChange.mock.calls[onChange.mock.calls.length - 1][0];

      // New schedules should not have res or del
      expect(lastCall.res).toBeUndefined();
      expect(lastCall.del).toBeUndefined();
    });
  });

  describe('customization warning display', () => {
    // R015: an end date clears only the events it excludes.
    const monthly28 = (
      over: Partial<ScheduleForFlowUpdate> = {},
    ): ScheduleForFlowUpdate => ({
      id: 'sch-28',
      amt: 10000,
      rep: true,
      weekly: false,
      evy: 1,
      dts: [28],
      beg: new Date('2026-09-28T12:00:00.000Z'),
      startPos: 1,
      ...over,
    });

    const lastEmitted = () =>
      onChange.mock.calls[
        onChange.mock.calls.length - 1
      ][0] as ScheduleForFlowUpdate;

    it('the bug report: adding an end after a resolved event shows no warning and keeps res [1]', async () => {
      const original = monthly28({ res: [1], del: [] });
      render(
        <ScheduleForm
          schedule={{
            ...original,
            hasEnd: true,
            end: new Date('2027-05-28T12:00:00.000Z'),
          }}
          originalSchedule={original}
          onChange={onChange}
          onValidationChange={onValidationChange}
          scheduleChanges={[]}
        />,
      );

      await waitFor(() => expect(onChange).toHaveBeenCalled());
      expect(screen.queryByText(/will be cleared/)).not.toBeInTheDocument();
      expect(lastEmitted().res).toEqual([1]);
      expect(lastEmitted().del).toEqual([]);
    });

    it('shortening an end names only the excluded records and sends the kept positions', async () => {
      const original = monthly28({
        hasEnd: true,
        end: new Date('2027-05-28T12:00:00.000Z'),
        res: [1, 2, 3, 4, 5],
        del: [6],
      });
      const onPositions: FlowEventChange[] = changes(5, 0).slice(3);
      onPositions[1] = {
        ...onPositions[1],
        txs: [
          {
            id: 'tx-late',
            amount: -2500,
            date: new Date('2027-01-28T12:00:00.000Z'),
          },
        ],
      };
      render(
        <ScheduleForm
          schedule={{ ...original, end: new Date('2026-12-28T12:00:00.000Z') }}
          originalSchedule={original}
          onChange={onChange}
          onValidationChange={onValidationChange}
          scheduleChanges={onPositions}
        />,
      );

      await waitFor(() => expect(onChange).toHaveBeenCalled());
      // Positions 1-4 fall on or before 2026-12-28; 5 and 6 are excluded.
      // (The IonNote mock drops data-testid, so match the note's own text.)
      expect(
        screen.getByText(
          /^End date excludes later events\. 1 customization, 1 resolved and 1 deleted events after .+ will be cleared \(history is preserved\)\.$/,
        ),
      ).toBeInTheDocument();
      expect(
        screen.queryByText(/Schedule timing changed/),
      ).not.toBeInTheDocument();
      expect(
        screen.getByText(/1 active transaction will be removed/i),
      ).toBeInTheDocument();
      expect(lastEmitted().res).toEqual([1, 2, 3, 4]);
      expect(lastEmitted().del).toEqual([]);
    });

    it('a dts change still clears every position', async () => {
      const original = monthly28({ res: [1], del: [2] });
      render(
        <ScheduleForm
          schedule={{ ...original, dts: [1] }}
          originalSchedule={original}
          onChange={onChange}
          onValidationChange={onValidationChange}
          scheduleChanges={changes(1)}
        />,
      );

      await waitFor(() => expect(onChange).toHaveBeenCalled());
      expect(
        screen.getByText(
          /^Schedule timing changed\. 1 event customization, 1 resolved and 1 deleted events will be cleared/,
        ),
      ).toBeInTheDocument();
      expect(lastEmitted().res).toEqual([]);
      expect(lastEmitted().del).toEqual([]);
    });

    it('should display event changes count in status when no timing change', async () => {
      const originalSchedule: ScheduleForFlowUpdate = {
        id: 'schedule-with-changes',
        amt: 10000,
        rep: true,
        weekly: false,
        evy: 1,
        dts: [15],
        beg: new Date('2025-01-15'),
        res: [1, 2],
        del: [3],
      };

      render(
        <ScheduleForm
          schedule={originalSchedule}
          originalSchedule={originalSchedule}
          onChange={onChange}
          onValidationChange={onValidationChange}
          scheduleChanges={changes(5)}
        />,
      );

      await waitFor(() => {
        expect(onChange).toHaveBeenCalled();
      });

      // Should show customization count along with res/del
      expect(screen.getByText(/5 customizations/i)).toBeInTheDocument();
      expect(screen.getByText(/2 resolved/i)).toBeInTheDocument();
      expect(screen.getByText(/1 deleted/i)).toBeInTheDocument();
    });

    it('should display only event changes count when no res/del', async () => {
      const originalSchedule: ScheduleForFlowUpdate = {
        id: 'schedule-only-changes',
        amt: 10000,
        rep: true,
        weekly: false,
        evy: 1,
        dts: [15],
        beg: new Date('2025-01-15'),
        res: [],
        del: [],
      };

      render(
        <ScheduleForm
          schedule={originalSchedule}
          originalSchedule={originalSchedule}
          onChange={onChange}
          onValidationChange={onValidationChange}
          scheduleChanges={changes(3)}
        />,
      );

      await waitFor(() => {
        expect(onChange).toHaveBeenCalled();
      });

      // Should show only customization count (no res/del to show)
      expect(screen.getByText(/3 customizations/i)).toBeInTheDocument();
    });

    it('should show warning with event changes count when timing changes', async () => {
      const originalSchedule: ScheduleForFlowUpdate = {
        id: 'schedule-timing-change',
        amt: 10000,
        rep: true,
        weekly: false,
        evy: 1,
        dts: [15],
        beg: new Date('2025-01-15'),
        res: [],
        del: [],
      };

      // Modified schedule with different timing
      const modifiedSchedule: ScheduleForFlowUpdate = {
        ...originalSchedule,
        dts: [1, 15], // Changed timing
      };

      render(
        <ScheduleForm
          schedule={modifiedSchedule}
          originalSchedule={originalSchedule}
          onChange={onChange}
          onValidationChange={onValidationChange}
          scheduleChanges={changes(7)}
        />,
      );

      await waitFor(() => {
        expect(onChange).toHaveBeenCalled();
      });

      // Should show warning about timing change with event changes count
      expect(screen.getByText(/Schedule timing changed/i)).toBeInTheDocument();
      expect(screen.getByText(/7 event customizations/i)).toBeInTheDocument();
      expect(screen.getByText(/will be cleared/i)).toBeInTheDocument();
    });

    it('should show warning with both event changes and res/del when timing changes', async () => {
      const originalSchedule: ScheduleForFlowUpdate = {
        id: 'schedule-full-warning',
        amt: 10000,
        rep: true,
        weekly: false,
        evy: 1,
        dts: [15],
        beg: new Date('2025-01-15'),
        res: [1, 2, 3],
        del: [4, 5],
      };

      // Modified schedule with different timing
      const modifiedSchedule: ScheduleForFlowUpdate = {
        ...originalSchedule,
        evy: 2, // Changed frequency
      };

      render(
        <ScheduleForm
          schedule={modifiedSchedule}
          originalSchedule={originalSchedule}
          onChange={onChange}
          onValidationChange={onValidationChange}
          scheduleChanges={changes(10)}
        />,
      );

      await waitFor(() => {
        expect(onChange).toHaveBeenCalled();
      });

      // Should show warning about timing change with all counts
      expect(screen.getByText(/Schedule timing changed/i)).toBeInTheDocument();
      expect(screen.getByText(/10 event customizations/i)).toBeInTheDocument();
      expect(screen.getByText(/3 resolved/i)).toBeInTheDocument();
      expect(screen.getByText(/2 deleted/i)).toBeInTheDocument();
    });

    it('should show singular form for single customization', async () => {
      const originalSchedule: ScheduleForFlowUpdate = {
        id: 'schedule-singular',
        amt: 10000,
        rep: true,
        weekly: false,
        evy: 1,
        dts: [15],
        beg: new Date('2025-01-15'),
      };

      render(
        <ScheduleForm
          schedule={originalSchedule}
          originalSchedule={originalSchedule}
          onChange={onChange}
          onValidationChange={onValidationChange}
          scheduleChanges={changes(1)}
        />,
      );

      await waitFor(() => {
        expect(onChange).toHaveBeenCalled();
      });

      // Should show singular form (no 's' suffix)
      // The text "1 customization" is rendered as a span - find elements containing it
      const elements = screen.getAllByText((content, element) => {
        // Only match span elements to be specific
        if (element?.tagName !== 'SPAN') return false;
        const text = element?.textContent || '';
        return (
          text.includes('1') &&
          text.includes('customization') &&
          !text.includes('customizations')
        );
      });
      expect(elements.length).toBeGreaterThan(0);
    });

    it('shows the manual-balance-fixup tail when timing changes and active transactions exist', async () => {
      const originalSchedule: ScheduleForFlowUpdate = {
        id: 'schedule-with-txs',
        amt: 10000,
        rep: true,
        weekly: false,
        evy: 1,
        dts: [15],
        beg: new Date('2025-01-15'),
        res: [],
        del: [],
      };

      const modifiedSchedule: ScheduleForFlowUpdate = {
        ...originalSchedule,
        dts: [1, 15], // Timing change
      };

      render(
        <ScheduleForm
          schedule={modifiedSchedule}
          originalSchedule={originalSchedule}
          onChange={onChange}
          onValidationChange={onValidationChange}
          scheduleChanges={changes(2, 3)}
        />,
      );

      await waitFor(() => {
        expect(onChange).toHaveBeenCalled();
      });

      // The base warning still fires
      expect(screen.getByText(/Schedule timing changed/i)).toBeInTheDocument();
      // Plus the new tx-tail (singular vs plural verified by the next test)
      expect(
        screen.getByTestId('schedule-timing-change-tx-warning'),
      ).toBeInTheDocument();
      expect(
        screen.getByText(/3 active transactions will be removed/i),
      ).toBeInTheDocument();
      expect(
        screen.getByText(
          /balance change they already made.*will stay in place/i,
        ),
      ).toBeInTheDocument();
      expect(
        screen.getByText(/Update your account balance manually after saving/i),
      ).toBeInTheDocument();
    });

    it('omits the manual-balance-fixup tail when there are no active transactions', async () => {
      const originalSchedule: ScheduleForFlowUpdate = {
        id: 'schedule-no-txs',
        amt: 10000,
        rep: true,
        weekly: false,
        evy: 1,
        dts: [15],
        beg: new Date('2025-01-15'),
        res: [],
        del: [],
      };

      const modifiedSchedule: ScheduleForFlowUpdate = {
        ...originalSchedule,
        dts: [1, 15],
      };

      render(
        <ScheduleForm
          schedule={modifiedSchedule}
          originalSchedule={originalSchedule}
          onChange={onChange}
          onValidationChange={onValidationChange}
          scheduleChanges={changes(2, 0)}
        />,
      );

      await waitFor(() => {
        expect(onChange).toHaveBeenCalled();
      });

      // Base warning still shows
      expect(screen.getByText(/Schedule timing changed/i)).toBeInTheDocument();
      // But no tx-tail
      expect(
        screen.queryByTestId('schedule-timing-change-tx-warning'),
      ).toBeNull();
    });

    it('omits the manual-balance-fixup tail when timing has not changed', async () => {
      const originalSchedule: ScheduleForFlowUpdate = {
        id: 'schedule-no-timing-change',
        amt: 10000,
        rep: true,
        weekly: false,
        evy: 1,
        dts: [15],
        beg: new Date('2025-01-15'),
        res: [],
        del: [],
      };

      render(
        <ScheduleForm
          schedule={originalSchedule}
          originalSchedule={originalSchedule}
          onChange={onChange}
          onValidationChange={onValidationChange}
          scheduleChanges={changes(2, 5)}
        />,
      );

      await waitFor(() => {
        expect(onChange).toHaveBeenCalled();
      });

      // No timing change → no warning, no tx tail
      expect(
        screen.queryByText(/Schedule timing changed/i),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByTestId('schedule-timing-change-tx-warning'),
      ).toBeNull();
    });

    it('should not show warning section when there are no customizations and no res/del', async () => {
      const originalSchedule: ScheduleForFlowUpdate = {
        id: 'schedule-no-warning',
        amt: 10000,
        rep: true,
        weekly: false,
        evy: 1,
        dts: [15],
        beg: new Date('2025-01-15'),
        res: [],
        del: [],
      };

      render(
        <ScheduleForm
          schedule={originalSchedule}
          originalSchedule={originalSchedule}
          onChange={onChange}
          onValidationChange={onValidationChange}
          scheduleChanges={changes(0)}
        />,
      );

      await waitFor(() => {
        expect(onChange).toHaveBeenCalled();
      });

      // Should not show any customization or timing warning
      expect(screen.queryByText(/customization/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/resolved/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/deleted/i)).not.toBeInTheDocument();
    });
  });

  describe('preserves empty arrays correctly', () => {
    it('should preserve empty res array (not convert to undefined)', async () => {
      const originalSchedule: ScheduleForFlowUpdate = {
        id: 'schedule-empty-res',
        amt: 10000,
        rep: true,
        weekly: false,
        evy: 1,
        dts: [15],
        beg: new Date('2025-01-15'),
        res: [], // Explicitly empty
        del: [1, 2],
      };

      render(
        <ScheduleForm
          schedule={originalSchedule}
          originalSchedule={originalSchedule}
          onChange={onChange}
          onValidationChange={onValidationChange}
        />,
      );

      await waitFor(() => {
        expect(onChange).toHaveBeenCalled();
      });

      const lastCall = onChange.mock.calls[onChange.mock.calls.length - 1][0];

      // Empty array should be preserved, not converted to undefined
      expect(lastCall.res).toEqual([]);
      expect(lastCall.del).toEqual([1, 2]);
    });
  });
});

describe('ScheduleForm - Due Over a Date Range leaves the schedule alone', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('keeps every selected date when the range setting turns on', async () => {
    const onChange = vi.fn();
    const onValidationChange = vi.fn();
    const schedule: ScheduleForFlowUpdate = {
      amt: 20000,
      rep: true,
      weekly: false,
      evy: 1,
      dts: [1, 15],
      beg: new Date('2026-05-01'),
    };

    const { rerender } = render(
      <ScheduleForm
        schedule={schedule}
        onChange={onChange}
        onValidationChange={onValidationChange}
        isTracking={false}
      />,
    );

    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(onChange.mock.calls[onChange.mock.calls.length - 1][0].dts).toEqual([
      1, 15,
    ]);

    onChange.mockClear();
    rerender(
      <ScheduleForm
        schedule={schedule}
        onChange={onChange}
        onValidationChange={onValidationChange}
        isTracking={true}
      />,
    );

    // The range is derived per event; the schedule itself is untouched.
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(onChange.mock.calls[onChange.mock.calls.length - 1][0].dts).toEqual([
      1, 15,
    ]);
  });

  it('keeps every selected weekday when the range setting turns on', async () => {
    const onChange = vi.fn();
    const onValidationChange = vi.fn();
    const schedule: ScheduleForFlowUpdate = {
      amt: 5000,
      rep: true,
      weekly: true,
      evy: 1,
      dys: [2, 5],
      beg: new Date('2026-05-04'),
    };

    const { rerender } = render(
      <ScheduleForm
        schedule={schedule}
        onChange={onChange}
        onValidationChange={onValidationChange}
        isTracking={false}
      />,
    );

    await waitFor(() => expect(onChange).toHaveBeenCalled());

    onChange.mockClear();
    rerender(
      <ScheduleForm
        schedule={schedule}
        onChange={onChange}
        onValidationChange={onValidationChange}
        isTracking={true}
      />,
    );

    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(onChange.mock.calls[onChange.mock.calls.length - 1][0].dys).toEqual([
      2, 5,
    ]);
  });

  it('keeps the date picker multi-select while the range setting is on', async () => {
    const onChange = vi.fn();
    const schedule: ScheduleForFlowUpdate = {
      amt: 20000,
      rep: true,
      weekly: false,
      evy: 1,
      dts: [1, 15],
      beg: new Date('2026-05-01'),
    };

    render(
      <ScheduleForm
        schedule={schedule}
        onChange={onChange}
        onValidationChange={vi.fn()}
        isTracking={true}
      />,
    );

    // Plural label, and a picker that still accepts more than one date.
    expect(screen.getByText('On the dates')).toBeTruthy();
    const multiSelects = screen
      .getAllByTestId('ion-select')
      .filter((el) => (el as HTMLSelectElement).multiple);
    expect(multiSelects.length).toBe(1);
  });
});
