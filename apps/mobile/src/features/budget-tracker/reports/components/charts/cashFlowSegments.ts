import {
  FlowEvent,
  FlowEventStatus,
} from '@my-eb-app/shared/types/budget-tracker';
import type {
  AggregateStackSegment,
  CashFlowBarType,
  EventStackSegment,
  StackSegment,
} from './cashFlowTypes';

/**
 * Builds one bar's event segments, bottom to top, in the order given.
 * `amounts[i]` is event i's major-unit amount and `weights[i]` its share of
 * the bar's visual height (`scaledTotal`); income and expense bars use the
 * same builder so the two stacks can never drift apart.
 */
export function buildEventStack(
  events: FlowEvent[],
  amounts: number[],
  weights: number[],
  scaledTotal: number,
): EventStackSegment[] {
  let yAccumulator = 0;
  return events.map((event, i) => {
    const visualHeight = weights[i] * scaledTotal;
    const segment: EventStackSegment = {
      kind: 'event',
      eventId: event.id,
      stableKey: `${event.item?.id ?? ''}_${event.pos ?? 0}`,
      amount: amounts[i],
      yStart: yAccumulator,
      yEnd: yAccumulator + visualHeight,
      fromHistory: event.fromHistory ?? false,
      isDeleted: event.sts === FlowEventStatus.Deleted,
      event,
    };
    yAccumulator += visualHeight;
    return segment;
  });
}

/**
 * The one solid block a Yearly or Quarterly bar draws for a whole period.
 * `total` is the bar's major-unit total (unchanged from the aggregate data,
 * never re-summed here), `eventCount` how many events it stands for. An empty
 * bar (nothing to draw) gives no segment.
 */
export function buildAggregateStack(
  barType: CashFlowBarType,
  periodIndex: number,
  total: number,
  scaledTotal: number,
  eventCount: number,
): AggregateStackSegment[] {
  if (scaledTotal <= 0) return [];
  return [
    {
      kind: 'aggregate',
      barType,
      stableKey: `${barType}-total-${periodIndex}`,
      amount: total,
      yStart: 0,
      yEnd: scaledTotal,
      eventCount,
    },
  ];
}

/**
 * The event id a segment highlights and selects, or null for an aggregate,
 * which stands for many events and so never highlights or selects one.
 */
export function segmentEventId(segment: StackSegment): string | null {
  return segment.kind === 'event' ? segment.eventId : null;
}

/** Narrows to an event segment (used to filter a mixed stack for D3). */
export function isEventSegment(
  segment: StackSegment,
): segment is EventStackSegment {
  return segment.kind === 'event';
}
