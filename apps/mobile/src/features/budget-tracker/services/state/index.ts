/**
 * State Modules - Barrel Export
 *
 * These state managers handle specific concerns extracted from BudgetTrackerService:
 * - FlowEventState: Flow event calculation and selection
 * - BudgetPermissionState: Budget permission loading and checking
 * - HeaderTypeState: Planner header type persistence
 * - ForecastMonthsState: Planner forecast months persistence
 */

export { FlowEventState } from './FlowEventState';
export type { FlowEventStateDependencies } from './FlowEventState';

export { BudgetPermissionState } from './BudgetPermissionState';
export type {
  BudgetPermissionStateDependencies,
  PermissionLevel,
} from './BudgetPermissionState';

export { HeaderTypeState } from './HeaderTypeState';

export {
  ForecastMonthsState,
  DEFAULT_FORECAST_YEARS,
  FORECAST_OPTIONS,
  getForecastEndDate,
  getEffectiveForecastMonths,
} from './ForecastMonthsState';
