/**
 * ForecastMonthsState - Manages planner forecast months state
 *
 * Responsibilities:
 * - Holds forecastMonths state
 * - Persists forecast months to storage
 * - Provides forecast months accessor
 *
 * This class is extracted from BudgetTrackerService to separate concerns.
 */

import { BehaviorSubject } from 'rxjs';
import { StorageUtils } from '@/core/utils/StorageUtils';

/**
 * Default forecast months (6 months for better performance)
 */
export const DEFAULT_FORECAST_MONTHS = 6;

/**
 * Available forecast options in months
 */
export const FORECAST_OPTIONS = [
  { months: 6, label: '6 Months' },
  { months: 12, label: '1 Year' },
  { months: 24, label: '2 Years' },
  { months: 36, label: '3 Years' },
  { months: 48, label: '4 Years' },
  { months: 60, label: '5 Years' },
] as const;

/**
 * State manager for planner forecast months
 */
export class ForecastMonthsState {
  private readonly forecastMonthsSubject = new BehaviorSubject<number>(
    DEFAULT_FORECAST_MONTHS,
  );
  public readonly forecastMonths$ = this.forecastMonthsSubject.asObservable();

  constructor() {
    this.loadFromStorage();
  }

  /**
   * Load forecast months from storage
   */
  private async loadFromStorage(): Promise<void> {
    const months = await StorageUtils.getForecastMonths();
    this.forecastMonthsSubject.next(months);
  }

  /**
   * Get current forecast months
   */
  getCurrentForecastMonths(): number {
    return this.forecastMonthsSubject.value ?? DEFAULT_FORECAST_MONTHS;
  }

  /**
   * Set forecast months and persist to storage
   * Returns true if the value changed
   */
  async setForecastMonths(months: number): Promise<boolean> {
    const currentMonths = this.forecastMonthsSubject.value;
    if (currentMonths !== months) {
      await StorageUtils.saveForecastMonths(months);
      this.forecastMonthsSubject.next(months);
      return true;
    }
    return false;
  }

  /**
   * Dispose
   */
  dispose(): void {
    this.forecastMonthsSubject.complete();
  }
}
