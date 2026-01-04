/**
 * State Modules - Barrel Export
 *
 * These state managers handle specific concerns extracted from BudgetTrackerService:
 * - ItemEventState: Item event calculation and selection
 * - BudgetPermissionState: Budget permission loading and checking
 * - HeaderTypeState: Planner header type persistence
 * - ForecastMonthsState: Planner forecast months persistence
 */

export { ItemEventState } from './ItemEventState';
export type { ItemEventStateDependencies } from './ItemEventState';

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
