import {
  ItemEvent,
  Account,
  Category,
  Item,
} from '@my-eb-app/shared/types/budget-tracker';

/** Selection type for Sankey nodes */
export type SankeySelectionType = 'account' | 'category' | 'item' | 'itemEvent';

export interface SankeySelection {
  type: SankeySelectionType;
  id: string;
  nodeId: string;
  legendId?: string; // ID that matches TreeLegend item format
  entity: Account | Category | Item | ItemEvent;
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
  incomeEvents: ItemEvent[];
  expenseEvents: ItemEvent[];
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
  event: ItemEvent; // Reference to original event
}

export interface StackedChartDataPoint extends ChartDataPoint {
  incomeStack: StackSegment[];
  expenseStack: StackSegment[];
}
