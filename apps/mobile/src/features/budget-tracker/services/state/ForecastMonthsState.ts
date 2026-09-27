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
 * Default forecast years (1 year beyond current year)
 * Value represents number of full years after current year
 * e.g., 1 = through Dec 31 of next year
 */
export const DEFAULT_FORECAST_YEARS = 1;

/**
 * Available forecast options in years
 * Each option extends through Dec 31 of (current year + years)
 * e.g., "1 Year" in July 2026 = July 2026 through Dec 31, 2027
 *
 * `label` is the full period, used by the Forecast Period dialog and the
 * button's accessible name. `shortLabel` ("1 Y") is what the toolbar button
 * shows, so the control stays compact next to the report picker (R006).
 */
export const FORECAST_OPTIONS = [
  { years: 1, label: '1 Year', shortLabel: '1 Y' },
  { years: 2, label: '2 Years', shortLabel: '2 Y' },
  { years: 3, label: '3 Years', shortLabel: '3 Y' },
  { years: 4, label: '4 Years', shortLabel: '4 Y' },
  { years: 5, label: '5 Years', shortLabel: '5 Y' },
] as const;

/**
 * Calculate the forecast end date based on years setting
 * Always extends to Dec 31 of (current year + years)
 */
export function getForecastEndDate(years: number): Date {
  const now = new Date();
  const targetYear = now.getFullYear() + years;
  return new Date(targetYear, 11, 31); // Dec 31 of target year
}

/**
 * Calculate effective forecast months from now until end of forecast period
 */
export function getEffectiveForecastMonths(years: number): number {
  const now = new Date();
  const endDate = getForecastEndDate(years);
  const monthsDiff =
    (endDate.getFullYear() - now.getFullYear()) * 12 +
    (endDate.getMonth() - now.getMonth());
  return Math.max(1, monthsDiff);
}

/**
 * State manager for planner forecast years
 */
export class ForecastMonthsState {
  private readonly forecastYearsSubject = new BehaviorSubject<number>(
    DEFAULT_FORECAST_YEARS,
  );
  /** Observable for forecast years (1-5) */
  public readonly forecastYears$ = this.forecastYearsSubject.asObservable();

  /**
   * @deprecated Use forecastYears$ instead. This returns effective months for backwards compatibility.
   */
  public readonly forecastMonths$ = this.forecastYearsSubject.asObservable();

  constructor() {
    this.loadFromStorage();
  }

  /**
   * Load forecast years from storage
   */
  private async loadFromStorage(): Promise<void> {
    const years = await StorageUtils.getForecastYears();
    this.forecastYearsSubject.next(years);
  }

  /**
   * Get current forecast years
   */
  getCurrentForecastYears(): number {
    return this.forecastYearsSubject.value ?? DEFAULT_FORECAST_YEARS;
  }

  /**
   * Get effective forecast months (calculated from years)
   */
  getEffectiveForecastMonths(): number {
    return getEffectiveForecastMonths(this.getCurrentForecastYears());
  }

  /**
   * Set forecast years and persist to storage
   * Returns true if the value changed
   */
  async setForecastYears(years: number): Promise<boolean> {
    const currentYears = this.forecastYearsSubject.value;
    if (currentYears !== years) {
      await StorageUtils.saveForecastYears(years);
      this.forecastYearsSubject.next(years);
      return true;
    }
    return false;
  }

  /**
   * @deprecated Use setForecastYears instead
   */
  async setForecastMonths(months: number): Promise<boolean> {
    return this.setForecastYears(months);
  }

  /**
   * Dispose
   */
  dispose(): void {
    this.forecastYearsSubject.complete();
  }
}
