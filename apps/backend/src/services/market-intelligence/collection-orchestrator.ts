/**
 * Collection Orchestrator Service
 *
 * Centralized service for triggering market intelligence collection.
 * Handles collection run creation and Cloud Tasks enqueueing.
 * Used by both admin manual triggers and scheduled automation.
 */

import { MarketIntelligenceRepository } from '../../repositories/admin-market-intelligence.repository';
import { cloudTasksService } from '../../lib/services/cloud-tasks.service';

export interface CollectionTriggerResult {
  success: boolean;
  message: string;
  runId: string;
  taskName?: string;
  error?: string;
  details?: string;
}

export class CollectionOrchestrator {
  private repository: MarketIntelligenceRepository;

  constructor() {
    this.repository = new MarketIntelligenceRepository();
  }

  /**
   * Trigger collection from all sources
   * Fire-and-forget: Enqueues task and returns immediately
   */
  async triggerFullCollection(triggeredBy: string): Promise<CollectionTriggerResult> {
    // Create collection run record
    const run = await this.repository.startCollectionRun('manual', triggeredBy);
    const runId = run.id;

    try {
      // Enqueue Cloud Task for background processing
      const taskName = await cloudTasksService.enqueueCollectionTask(runId, triggeredBy);

      console.log(`[Manual] Collection task enqueued for run ${runId}:`, taskName);

      return {
        success: true,
        message: 'Collection started - work is running in background',
        runId,
        taskName,
      };
    } catch (error) {
      console.error('[Manual] Failed to enqueue collection task:', error);

      // Update run with error
      await this.repository.updateCollectionRunError(
        runId,
        `Failed to enqueue task: ${error instanceof Error ? error.message : String(error)}`
      );

      return {
        success: false,
        message: 'Failed to start collection',
        runId,
        error: 'Failed to enqueue task',
        details: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }

  /**
   * Trigger collection from a specific source
   * Fire-and-forget: Enqueues task and returns immediately
   */
  async triggerSourceCollection(
    sourceId: string,
    triggeredBy: string
  ): Promise<CollectionTriggerResult> {
    // Verify source exists
    const sources = await this.repository.getSources();
    const source = sources.find(s => s.id === sourceId);

    if (!source) {
      return {
        success: false,
        message: 'Source not found',
        runId: '',
        error: 'Source not found',
        details: `No source found with ID: ${sourceId}`,
      };
    }

    // Create collection run record
    const run = await this.repository.startCollectionRun('manual', triggeredBy);
    const runId = run.id;

    try {
      // Enqueue Cloud Task for background processing
      const taskName = await cloudTasksService.enqueueSourceCollectionTask(
        runId,
        sourceId,
        triggeredBy
      );

      console.log(
        `[Manual] Source collection task enqueued for run ${runId}, source ${sourceId}:`,
        taskName
      );

      return {
        success: true,
        message: `Collection started for source '${source.sourceName}' - work is running in background`,
        runId,
        taskName,
      };
    } catch (error) {
      console.error('[Manual] Failed to enqueue source collection task:', error);

      // Update run with error
      await this.repository.updateCollectionRunError(
        runId,
        `Failed to enqueue task: ${error instanceof Error ? error.message : String(error)}`
      );

      return {
        success: false,
        message: 'Failed to start source collection',
        runId,
        error: 'Failed to enqueue task',
        details: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }
}

// Singleton instance
export const collectionOrchestrator = new CollectionOrchestrator();
