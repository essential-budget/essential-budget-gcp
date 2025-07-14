import type { 
  Item, 
  Schedule, 
  ItemEvent, 
  ItemEventChange, 
  HistoryItem 
} from '../../types';
import type {
  ScheduleChangeStrategy,
  ScheduleChangeValidationResult,
  ScheduleChangePreview,
  ScheduleChangeResult,
  ItemStateAnalysis
} from '../types/ScheduleChangeTypes';

/**
 * Fresh Start Strategy
 * 
 * The simplest and safest strategy for schedule changes. Always works regardless
 * of item state. Preserves financial history while providing a clean slate for
 * future events.
 */
export class FreshStartStrategy implements ScheduleChangeStrategy {
  readonly name = 'freshStart';
  readonly displayName = 'Fresh Start';
  readonly description = 'Clear future payments and start fresh with the new schedule. Past payments stay in your account history.';
  readonly alwaysAvailable = true;

  /**
   * Fresh Start always validates successfully
   */
  validate(item: Item, newSchedule: Schedule): ScheduleChangeValidationResult {
    // Validate the new schedule itself
    const scheduleValidation = this.validateSchedule(newSchedule);
    if (!scheduleValidation.valid) {
      return scheduleValidation;
    }

    // Fresh Start always works
    return {
      valid: true,
      warnings: this.getWarnings(item)
    };
  }

  /**
   * Generate preview of what Fresh Start will do
   */
  getPreview(item: Item, newSchedule: Schedule): ScheduleChangePreview {
    const analysis = this.analyzeItemState(item);
    
    const preserves: string[] = [];
    const removes: string[] = [];
    const warnings: string[] = [];

    // What gets preserved
    if (analysis.resolvedPositions.length > 0) {
      preserves.push(`${analysis.resolvedPositions.length} completed payment${analysis.resolvedPositions.length > 1 ? 's' : ''}`);
      preserves.push('Account balance history');
    }
    preserves.push('Payment audit trail');

    // What gets removed
    const unresolvedCount = this.countUnresolvedEvents(item);
    if (unresolvedCount > 0) {
      removes.push(`${unresolvedCount} unresolved payment${unresolvedCount > 1 ? 's' : ''}`);
    }

    if (analysis.hasCustomizations) {
      const customCount = analysis.customizations.length;
      removes.push(`${customCount} custom amount${customCount > 1 ? 's' : ''} or date${customCount > 1 ? 's' : ''}`);
      warnings.push('Your custom amounts and payment dates will be reset');
    }

    if (analysis.deletedPositions.length > 0) {
      removes.push(`${analysis.deletedPositions.length} deleted payment record${analysis.deletedPositions.length > 1 ? 's' : ''}`);
    }

    // If nothing significant is being removed
    if (removes.length === 0) {
      removes.push('None - clean slate for new schedule');
    }

    return {
      title: 'Fresh Start (Recommended)',
      description: this.description,
      preserves,
      removes,
      warnings,
      impact: this.getImpactSummary(analysis, unresolvedCount),
      recommended: true
    };
  }

  /**
   * Execute the Fresh Start strategy
   */
  async execute(item: Item, newSchedule: Schedule): Promise<ScheduleChangeResult> {
    const analysis = this.analyzeItemState(item);
    
    // 1. Preserve history records (this is conceptual - actual history preservation 
    //    would be handled by the service layer)
    const preservedHistory = this.collectHistoryRecords(item);

    // 2. Collect customizations that will be removed
    const removedCustomizations = [...analysis.customizations];

    // 3. Create updated item with fresh state
    const updatedItem: Item = {
      ...item,
      sch: [newSchedule], // Replace with new schedule
      res: [], // Clear resolved positions
      del: []  // Clear deleted positions
    };

    // 4. Generate new events from position 1
    const newEvents = await this.generateFreshEvents(updatedItem);

    return {
      preservedHistory,
      preservedCustomizations: [], // Fresh Start preserves nothing
      removedCustomizations,
      newEvents,
      updatedItem,
      summary: this.createSummary(analysis, newEvents.length)
    };
  }

  /**
   * Analyze the current state of the item
   */
  private analyzeItemState(item: Item): ItemStateAnalysis {
    const resolvedPositions = item.res || [];
    const deletedPositions = item.del || [];
    const maxUsedPosition = Math.max(...resolvedPositions, ...deletedPositions, 0);
    
    // For Fresh Start, we don't need to analyze gaps since we're starting fresh
    const gapPositions: number[] = [];
    
    // Customizations would be loaded from the repository in real implementation
    const customizations: ItemEventChange[] = [];
    
    return {
      resolvedPositions,
      deletedPositions,
      maxUsedPosition,
      gapPositions,
      customizations,
      hasHistory: resolvedPositions.length > 0,
      hasGaps: false, // Not relevant for Fresh Start
      hasCustomizations: customizations.length > 0
    };
  }

  /**
   * Validate the new schedule
   */
  private validateSchedule(schedule: Schedule): ScheduleChangeValidationResult {
    const errors: string[] = [];

    // Amount validation
    if (!schedule.amt || schedule.amt <= 0) {
      errors.push('Amount must be greater than zero');
    }

    // Recurring schedule validation
    if (schedule.rep) {
      // Weekly validation
      if (schedule.weekly) {
        if (!schedule.dys || schedule.dys.length === 0) {
          errors.push('Weekly schedules must specify at least one day');
        }
        if (!schedule.evy || schedule.evy < 1) {
          errors.push('Weekly interval must be at least 1');
        }
      } 
      // Monthly validation
      else {
        if (!schedule.dts || schedule.dts.length === 0) {
          errors.push('Monthly schedules must specify at least one date');
        }
        if (!schedule.evy || schedule.evy < 1) {
          errors.push('Monthly interval must be at least 1');
        }
      }
    } 
    // One-time schedule validation
    else {
      if (!schedule.on) {
        errors.push('One-time schedules must specify a date');
      }
    }

    return {
      valid: errors.length === 0,
      reason: errors.length > 0 ? errors.join('; ') : undefined
    };
  }

  /**
   * Get warnings for the user
   */
  private getWarnings(item: Item): string[] {
    const warnings: string[] = [];
    
    // Check for customizations that will be lost
    const unresolvedCount = this.countUnresolvedEvents(item);
    if (unresolvedCount > 0) {
      warnings.push(`${unresolvedCount} future payments will be regenerated`);
    }

    return warnings;
  }

  /**
   * Count unresolved events (for preview purposes)
   */
  private countUnresolvedEvents(item: Item): number {
    // This would be calculated by generating current events and counting unresolved ones
    // For now, return a placeholder - real implementation would use ItemEventCalculator
    return 0;
  }

  /**
   * Collect history records that represent resolved events
   */
  private collectHistoryRecords(item: Item): HistoryItem[] {
    // In real implementation, this would query the history repository
    // for records matching the resolved positions
    return [];
  }

  /**
   * Generate fresh events from the new schedule
   */
  private async generateFreshEvents(item: Item): Promise<ItemEvent[]> {
    // Fresh Start strategy relies on the existing event calculation pipeline
    // The actual events will be generated by BudgetTrackerService.recalculateItemEvents()
    // after the item is saved with its new schedule
    return [];
  }

  /**
   * Create impact summary for the preview
   */
  private getImpactSummary(analysis: ItemStateAnalysis, unresolvedCount: number): string {
    if (!analysis.hasHistory && unresolvedCount === 0) {
      return 'Clean setup - no existing payments will be affected';
    }

    const parts: string[] = [];
    
    if (analysis.hasHistory) {
      parts.push(`${analysis.resolvedPositions.length} completed payments preserved`);
    }
    
    if (unresolvedCount > 0) {
      parts.push(`${unresolvedCount} future payments will be regenerated`);
    }

    return parts.join(', ');
  }

  /**
   * Create result summary
   */
  private createSummary(analysis: ItemStateAnalysis, newEventsCount: number): string {
    const parts: string[] = [];
    
    if (analysis.hasHistory) {
      parts.push(`Preserved ${analysis.resolvedPositions.length} completed payments in history`);
    }
    
    parts.push(`Generated ${newEventsCount} new future payments`);
    
    if (analysis.hasCustomizations) {
      parts.push(`Removed ${analysis.customizations.length} customizations`);
    }

    return `${parts.join('. ')}.`;
  }
}