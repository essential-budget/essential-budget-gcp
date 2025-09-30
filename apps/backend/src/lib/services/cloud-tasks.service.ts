/**
 * Cloud Tasks Service
 *
 * Enqueues background tasks for asynchronous processing.
 * Tasks are executed by calling back into this service's internal endpoints.
 */

import { CloudTasksClient } from '@google-cloud/tasks';

interface TaskConfig {
  projectId: string;
  location: string;
  queue: string;
  serviceUrl: string;
}

export class CloudTasksService {
  private client: CloudTasksClient;
  private config: TaskConfig;

  constructor() {
    this.client = new CloudTasksClient();

    this.config = {
      projectId: process.env.GCP_PROJECT_ID || '',
      location: process.env.GCP_TASKS_LOCATION || 'us-central1',
      queue: process.env.GCP_TASKS_QUEUE || 'market-intelligence-collection',
      serviceUrl: process.env.ADMIN_CLOUD_RUN_SERVICE_URL || 'http://localhost:3000',
    };

    // Validate configuration in production
    if (process.env.NODE_ENV === 'production') {
      if (!this.config.projectId) {
        throw new Error('GCP_PROJECT_ID is required for Cloud Tasks in production');
      }
      if (!this.config.serviceUrl) {
        throw new Error('ADMIN_CLOUD_RUN_SERVICE_URL is required for Cloud Tasks in production');
      }
    }
  }

  /**
   * Enqueue a market intelligence collection task
   */
  async enqueueCollectionTask(runId: string, adminEmail: string): Promise<string> {
    const queuePath = this.client.queuePath(
      this.config.projectId,
      this.config.location,
      this.config.queue
    );

    const url = `${this.config.serviceUrl}/internal/tasks/market-intelligence-collect`;

    const task = {
      httpRequest: {
        httpMethod: 'POST' as const,
        url,
        headers: {
          'Content-Type': 'application/json',
        },
        body: Buffer.from(JSON.stringify({
          runId,
          adminEmail,
        })).toString('base64'),
        // Use OIDC authentication for Cloud Run in production
        ...(process.env.NODE_ENV === 'production' && {
          oidcToken: {
            serviceAccountEmail: process.env.ADMIN_SCHEDULER_SERVICE_ACCOUNT_EMAIL,
          },
        }),
      },
    };

    // In development, skip Cloud Tasks and call endpoint directly
    if (process.env.NODE_ENV === 'development') {
      console.log(`[DEV] Skipping Cloud Tasks, calling ${url} directly`);

      // Fire-and-forget local execution
      // eslint-disable-next-line no-undef -- fetch is a Bun global, not in ESLint config
      fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Development-Mode': 'true',
        },
        body: JSON.stringify({ runId, adminEmail }),
      }).catch((error) => {
        console.error('[DEV] Background task failed:', error);
      });

      return `dev-task-${runId}`;
    }

    // Production: Enqueue to Cloud Tasks
    const [response] = await this.client.createTask({
      parent: queuePath,
      task,
    });

    console.log(`Enqueued task: ${response.name}`);
    return response.name || '';
  }

  /**
   * Enqueue a source-specific collection task
   */
  async enqueueSourceCollectionTask(
    runId: string,
    sourceId: string,
    adminEmail: string
  ): Promise<string> {
    const queuePath = this.client.queuePath(
      this.config.projectId,
      this.config.location,
      this.config.queue
    );

    const url = `${this.config.serviceUrl}/internal/tasks/market-intelligence-collect-source`;

    const task = {
      httpRequest: {
        httpMethod: 'POST' as const,
        url,
        headers: {
          'Content-Type': 'application/json',
        },
        body: Buffer.from(JSON.stringify({
          runId,
          sourceId,
          adminEmail,
        })).toString('base64'),
        ...(process.env.NODE_ENV === 'production' && {
          oidcToken: {
            serviceAccountEmail: process.env.ADMIN_SCHEDULER_SERVICE_ACCOUNT_EMAIL,
          },
        }),
      },
    };

    // In development, call directly
    if (process.env.NODE_ENV === 'development') {
      console.log(`[DEV] Skipping Cloud Tasks, calling ${url} directly`);

      // Fire-and-forget local execution
      // eslint-disable-next-line no-undef -- fetch is a Bun global, not in ESLint config
      fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Development-Mode': 'true',
        },
        body: JSON.stringify({ runId, sourceId, adminEmail }),
      }).catch((error) => {
        console.error('[DEV] Background task failed:', error);
      });

      return `dev-task-${runId}`;
    }

    // Production: Enqueue to Cloud Tasks
    const [response] = await this.client.createTask({
      parent: queuePath,
      task,
    });

    console.log(`Enqueued source collection task: ${response.name}`);
    return response.name || '';
  }
}

// Singleton instance
export const cloudTasksService = new CloudTasksService();
