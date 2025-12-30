/**
 * HeaderTypeState - Manages planner header type state
 *
 * Responsibilities:
 * - Holds headerType state
 * - Persists header type to storage
 * - Provides header type accessor
 *
 * This class is extracted from BudgetTrackerService to separate concerns.
 */

import { BehaviorSubject } from 'rxjs';
import { PlannerHeaderType } from '@my-eb-app/shared/types/budget-tracker';
import { StorageUtils } from '@/core/utils/StorageUtils';

/**
 * State manager for planner header type
 */
export class HeaderTypeState {
  private readonly headerTypeSubject = new BehaviorSubject<PlannerHeaderType>(
    PlannerHeaderType.PayPeriod,
  );
  public readonly headerType$ = this.headerTypeSubject.asObservable();

  constructor() {
    this.loadFromStorage();
  }

  /**
   * Load header type from storage
   */
  private async loadFromStorage(): Promise<void> {
    const headerType = await StorageUtils.getHeaderType();
    this.headerTypeSubject.next(headerType ?? PlannerHeaderType.PayPeriod);
  }

  /**
   * Get current header type
   */
  getCurrentHeaderType(): PlannerHeaderType {
    return this.headerTypeSubject.value ?? PlannerHeaderType.PayPeriod;
  }

  /**
   * Set header type and persist to storage
   * Returns true if the value changed
   */
  async setHeaderType(headerType: PlannerHeaderType): Promise<boolean> {
    const currentHeaderType = this.headerTypeSubject.value;
    if (currentHeaderType !== headerType) {
      await StorageUtils.saveHeaderType(headerType);
      this.headerTypeSubject.next(headerType);
      return true;
    }
    return false;
  }

  /**
   * Dispose
   */
  dispose(): void {
    this.headerTypeSubject.complete();
  }
}
