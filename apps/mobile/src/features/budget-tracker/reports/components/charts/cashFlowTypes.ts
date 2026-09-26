// coverage-ignore-file: type-only module (interfaces/type aliases, no runtime code).
import {
  FlowEvent,
  Account,
  Category,
  Flow,
} from '@my-eb-app/shared/types/budget-tracker';

/** Selection type for Sankey nodes */
export type SankeySelectionType = 'account' | 'category' | 'item' | 'itemEvent';

export interface SankeySelection {
  type: SankeySelectionType;
  id: string;
  nodeId: string;
  legendId?: string; // ID that matches TreeLegend item format
  entity: Account | Category | Flow | FlowEvent;
}

/** Handle for imperative actions on the chart */
export interface D3CashFlowChartHandle {
  /** Clear the current selection */
  deselect: () => void;
}

export interface ChartDataPoint {
  label: string;
  date: Date;
  income: number;
  expense: number;
  net: number;
  incomeEvents: FlowEvent[];
  expenseEvents: FlowEvent[];
}

/** Which bar of a period pair a segment belongs to. */
export type CashFlowBarType = 'income' | 'expense';

interface StackSegmentBase {
  stableKey: string; // Stable key for D3 data join (never changes for one bar slot)
  amount: number; // Major units (dollars)
  yStart: number; // Cumulative start position
  yEnd: number; // Cumulative end position
}

/** One event's slice of a stacked bar (the detailed periods). */
export interface EventStackSegment extends StackSegmentBase {
  kind: 'event';
  eventId: string;
  fromHistory: boolean; // For stripe pattern (resolved/deleted events)
  isDeleted: boolean; // True for deleted events (X pattern), false for resolved (stripe pattern)
  event: FlowEvent; // Reference to original event
}

/**
 * The single solid block a Yearly or Quarterly bar draws for a whole period
 * (R014, D-125). It stands for every event in the bar, so it deliberately
 * carries no event: nothing downstream can describe, select or open one
 * constituent event as though it were the whole bar.
 */
export interface AggregateStackSegment extends StackSegmentBase {
  kind: 'aggregate';
  barType: CashFlowBarType;
  eventCount: number;
}

/** A segment in a stacked bar: one event, or a whole aggregated period. */
export type StackSegment = EventStackSegment | AggregateStackSegment;

export interface StackedChartDataPoint extends ChartDataPoint {
  incomeStack: EventStackSegment[];
  expenseStack: EventStackSegment[];
  /** Sqrt-transformed and capped income total for bar visual height */
  scaledIncomeTotal: number;
  /** Sqrt-transformed and capped expense total for bar visual height */
  scaledExpenseTotal: number;
  /** Sqrt-transformed net value capped using netCap (based on period nets, not transactions) */
  scaledNet: number;
  /** Raw sqrt-transformed income total (uncapped) for Y-axis domain */
  rawScaledIncomeTotal: number;
  /** Raw sqrt-transformed expense total (uncapped) for Y-axis domain */
  rawScaledExpenseTotal: number;
  /** Raw sqrt-transformed net (uncapped) for Y-axis domain */
  rawScaledNet: number;
  /** True if income bar was capped to prevent outlier dominance */
  isIncomeCapped: boolean;
  /** True if expense bar was capped to prevent outlier dominance */
  isExpenseCapped: boolean;
  /** True if net value was capped */
  isNetCapped: boolean;
}
