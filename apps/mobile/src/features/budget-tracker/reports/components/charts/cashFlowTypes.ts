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

/** A single segment in a stacked bar representing one event */
export interface StackSegment {
  eventId: string;
  stableKey: string; // Stable key for D3 data join (item.id + pos, never changes)
  amount: number; // Major units (dollars)
  yStart: number; // Cumulative start position
  yEnd: number; // Cumulative end position
  fromHistory: boolean; // For stripe pattern (resolved/deleted events)
  isDeleted: boolean; // True for deleted events (X pattern), false for resolved (stripe pattern)
  event: FlowEvent; // Reference to original event
}

export interface StackedChartDataPoint extends ChartDataPoint {
  incomeStack: StackSegment[];
  expenseStack: StackSegment[];
}
