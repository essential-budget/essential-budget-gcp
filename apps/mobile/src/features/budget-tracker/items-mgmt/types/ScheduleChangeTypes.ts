/**
 * Type definitions for the Schedule Change system
 * 
 * Provides comprehensive typing for schedule change operations including:
 * - Strategy interfaces and implementations
 * - Validation and error handling
 * - Preview and result types
 * - User preference management
 */

import type { Item, Schedule, ItemEvent, ItemEventChange, HistoryItem } from '../../types';

/**
 * Available schedule change strategies
 */
export type StrategyName = 'freshStart' | 'preserveCustomizations' | 'sequentialCleanup';

/**
 * Error codes for schedule change operations
 */
export enum ScheduleChangeErrorCode {
  STRATEGY_NOT_AVAILABLE = 'STRATEGY_NOT_AVAILABLE',
  VALIDATION_FAILED = 'VALIDATION_FAILED',
  EXECUTION_FAILED = 'EXECUTION_FAILED',
  DATA_INTEGRITY_ERROR = 'DATA_INTEGRITY_ERROR'
}

/**
 * Custom error class for schedule change operations
 */
export class ScheduleChangeError extends Error {
  constructor(
    message: string,
    public code: ScheduleChangeErrorCode,
    public details?: any
  ) {
    super(message);
    this.name = 'ScheduleChangeError';
  }
}

/**
 * Result of strategy validation
 */
export interface ScheduleChangeValidationResult {
  valid: boolean;
  reason?: string;
  warnings?: string[];
}

/**
 * Preview of what a strategy will do
 */
export interface ScheduleChangePreview {
  title: string;
  description: string;
  preserves: string[];
  removes: string[];
  warnings: string[];
  impact: string;
  recommended?: boolean;
}

/**
 * Analysis of current item state
 */
export interface ItemStateAnalysis {
  resolvedPositions: number[];
  deletedPositions: number[];
  maxUsedPosition: number;
  gapPositions: number[];
  customizations: ItemEventChange[];
  hasHistory: boolean;
  hasGaps: boolean;
  hasCustomizations: boolean;
}

/**
 * Result of executing a schedule change strategy
 */
export interface ScheduleChangeResult {
  preservedHistory: HistoryItem[];
  preservedCustomizations: ItemEventChange[];
  removedCustomizations: ItemEventChange[];
  newEvents: ItemEvent[];
  updatedItem: Item;
  summary: string;
}

/**
 * Strategy recommendations for a given item and schedule change
 */
export interface StrategyRecommendations {
  recommended: StrategyName;
  alternatives: StrategyName[];
}

/**
 * Base interface for all schedule change strategies
 */
export interface ScheduleChangeStrategy {
  /**
   * Unique identifier for the strategy
   */
  readonly name: string;

  /**
   * Human-readable name for the strategy
   */
  readonly displayName: string;

  /**
   * Description of what the strategy does
   */
  readonly description: string;

  /**
   * Whether this strategy is always available regardless of item state
   */
  readonly alwaysAvailable: boolean;

  /**
   * Validate if the strategy can be applied to the given item and schedule
   */
  validate(item: Item, newSchedule: Schedule): ScheduleChangeValidationResult;

  /**
   * Generate a preview of what the strategy will do without executing it
   */
  getPreview(item: Item, newSchedule: Schedule): ScheduleChangePreview;

  /**
   * Execute the strategy and return the results
   */
  execute(item: Item, newSchedule: Schedule): Promise<ScheduleChangeResult>;
}