/**
 * CashFlowSegmentInfoBar (R014, D-125): an aggregate block describes its
 * period, an event segment describes its event. The chart-level interaction
 * tests live in D3CashFlowChart.test.tsx; these pin the strip's own content
 * and placement rules.
 */

import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import {
  FlowEvent,
  FlowEventStatus,
} from '@my-eb-app/shared/types/budget-tracker';

vi.mock('@/core/components/Icon', () => ({
  Icon: () => <span data-testid="paid-icon" />,
}));

import CashFlowSegmentInfoBar, {
  CashFlowSegmentHover,
} from './CashFlowSegmentInfoBar';
import { buildAggregateStack, buildEventStack } from './cashFlowSegments';

function eventInfo(
  overrides: Partial<FlowEvent> = {},
  info: Partial<CashFlowSegmentHover> = {},
): CashFlowSegmentHover {
  const event = {
    id: 'e1',
    pos: 0,
    sts: FlowEventStatus.Scheduled,
    item: { id: 'i1', nm: 'Rent' },
    ...overrides,
  } as unknown as FlowEvent;
  const [segment] = buildEventStack([event], [250], [1], 10);
  return {
    segment,
    barType: 'expense',
    barTotal: 1000,
    periodLabel: 'Jun',
    eventDate: new Date('2026-06-15T12:00:00'),
    barCenterX: 400,
    ...info,
  };
}

function renderBar(
  info: CashFlowSegmentHover,
  props: { isMobile?: boolean; containerWidth?: number } = {},
) {
  render(
    <CashFlowSegmentInfoBar
      info={info}
      containerWidth={props.containerWidth ?? 800}
      isMobile={props.isMobile ?? false}
      fontSizePx={12}
      dateFormat="medium"
      currency="USD"
      colors={{ income: 'rgb(0, 128, 0)', expense: 'rgb(255, 0, 0)' }}
    />,
  );
  return screen.getByTestId('cash-flow-segment-info');
}

describe('CashFlowSegmentInfoBar', () => {
  describe('aggregate block', () => {
    it('reads "Income, {period}", the total and the event count', () => {
      const [segment] = buildAggregateStack('income', 0, 1500, 10, 2);
      const bar = renderBar({
        ...eventInfo(),
        segment,
        barType: 'income',
        periodLabel: 'Jan',
      });

      expect(bar).toHaveAttribute('data-segment-kind', 'aggregate');
      expect(bar).toHaveTextContent('Income, Jan');
      expect(bar).toHaveTextContent('$1,500.00');
      expect(bar).toHaveTextContent('2 events');
      expect(bar.textContent).not.toMatch(/%|Rent/);
      expect(screen.getByText('$1,500.00')).toHaveStyle({
        color: 'rgb(0, 128, 0)',
      });
    });

    it('reads "Expenses" and a singular count for one event', () => {
      const [segment] = buildAggregateStack('expense', 0, 40, 10, 1);
      const bar = renderBar({
        ...eventInfo(),
        segment,
        barType: 'expense',
        periodLabel: 'Jun 1',
      });

      expect(bar).toHaveTextContent('Expenses, Jun 1');
      expect(bar).toHaveTextContent('1 event');
      expect(bar).not.toHaveTextContent('1 events');
    });
  });

  describe('event segment', () => {
    it('shows the event name, date, amount and share of the bar', () => {
      const bar = renderBar(eventInfo());

      expect(bar).toHaveAttribute('data-segment-kind', 'event');
      expect(bar).toHaveTextContent('Rent');
      expect(bar).toHaveTextContent('Jun 15, 2026');
      expect(bar).toHaveTextContent('$250.00');
      expect(bar).toHaveTextContent('25.0%');
      expect(screen.getByText('$250.00')).toHaveStyle({
        color: 'rgb(255, 0, 0)',
      });
    });

    it('falls back to "Unknown", no date and 0% for an empty bar', () => {
      const bar = renderBar(
        eventInfo({ item: undefined }, { barTotal: 0, eventDate: null }),
      );

      expect(bar).toHaveTextContent('Unknown');
      expect(bar).toHaveTextContent('0%');
    });

    it.each([
      [FlowEventStatus.Paid, 'paid-icon'],
      [FlowEventStatus.Resolved, 'resolved'],
      [FlowEventStatus.Deleted, 'deleted'],
      [FlowEventStatus.Scheduled, 'none'],
    ] as const)('marks status %s with %s', (sts, mark) => {
      renderBar(eventInfo({ sts }));

      expect(!!screen.queryByTestId('paid-icon')).toBe(mark === 'paid-icon');
      expect(!!screen.queryByAltText('Resolved')).toBe(mark === 'resolved');
      expect(!!screen.queryByText('✗')).toBe(mark === 'deleted');
    });
  });

  describe('placement', () => {
    it('centers above the bar when it fits', () => {
      const bar = renderBar(eventInfo({}, { barCenterX: 400 }), {
        containerWidth: 1200,
      });
      expect(bar.style.left).toBe('400px');
      expect(bar.style.transform).toBe('translateX(-50%)');
    });

    it('pins to the left edge near the left', () => {
      const bar = renderBar(eventInfo({}, { barCenterX: 50 }));
      expect(bar.style.left).toBe('8px');
      expect(bar.style.transform).toBe('');
    });

    it('pins to the right edge near the right', () => {
      const bar = renderBar(eventInfo({}, { barCenterX: 1100 }), {
        containerWidth: 1200,
      });
      expect(bar.style.left).toBe('auto');
      expect(bar.style.right).toBe('8px');
    });

    it('centers on the container when the bar position is unknown', () => {
      const bar = renderBar(eventInfo({}, { barCenterX: null }), {
        containerWidth: 1200,
      });
      expect(bar.style.left).toBe('600px');
    });

    it('always centers on a phone, stacked in a column', () => {
      const bar = renderBar(eventInfo({}, { barCenterX: 50 }), {
        isMobile: true,
      });
      expect(bar.style.left).toBe('50%');
      expect(bar.style.transform).toBe('translateX(-50%)');
      expect(bar.style.flexDirection).toBe('column');
    });
  });
});
