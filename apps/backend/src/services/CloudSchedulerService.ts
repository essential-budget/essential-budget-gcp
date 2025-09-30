/**
 * Cloud Scheduler Service
 *
 * Manages Google Cloud Scheduler jobs programmatically for the Market Intelligence feature.
 * This service provides methods to create, update, and delete scheduler jobs.
 *
 * Note: In production, these jobs should be created using gcloud CLI or Terraform.
 * This service is primarily for documentation and testing purposes.
 */
/* global fetch */

import { logger } from '../utils/logger';

export interface SchedulerJobConfig {
  name: string;
  description: string;
  schedule: string; // Cron format
  timeZone: string;
  httpTarget: {
    uri: string;
    httpMethod: 'GET' | 'POST' | 'PUT' | 'DELETE';
    headers?: Record<string, string>;
    body?: string;
    oidcToken?: {
      serviceAccountEmail: string;
      audience: string;
    };
  };
  retryConfig?: {
    retryCount?: number;
    maxRetryDuration?: string;
    minBackoffDuration?: string;
    maxBackoffDuration?: string;
    maxDoublings?: number;
  };
}

export class CloudSchedulerService {
  private readonly projectId: string;
  private readonly location: string;
  private readonly serviceUrl: string;
  private readonly serviceAccountEmail: string;

  constructor() {
    this.projectId = process.env.GOOGLE_CLOUD_PROJECT || '';
    this.location = process.env.ADMIN_SCHEDULER_LOCATION || 'us-central1';
    this.serviceUrl =
      process.env.ADMIN_CLOUD_RUN_SERVICE_URL ||
      process.env.ADMIN_BACKEND_URL ||
      '';
    this.serviceAccountEmail =
      process.env.ADMIN_SCHEDULER_SERVICE_ACCOUNT_EMAIL || '';

    if (!this.projectId || !this.serviceUrl || !this.serviceAccountEmail) {
      logger.warn(
        'Cloud Scheduler Service: Missing required environment variables',
        {
          hasProjectId: !!this.projectId,
          hasServiceUrl: !!this.serviceUrl,
          hasServiceAccount: !!this.serviceAccountEmail,
        },
      );
    }
  }

  /**
   * Get the configuration for all Market Intelligence scheduler jobs
   */
  getMarketIntelligenceJobs(): SchedulerJobConfig[] {
    return [
      {
        name: 'market-intelligence-collect',
        description:
          'Daily collection of content from Reddit, YouTube, and App Stores',
        schedule: '0 8 * * *', // 8 AM UTC daily
        timeZone: 'UTC',
        httpTarget: {
          uri: `${this.serviceUrl}/api/scheduled/market-intelligence/collect`,
          httpMethod: 'POST',
          oidcToken: {
            serviceAccountEmail: this.serviceAccountEmail,
            audience: this.serviceUrl,
          },
        },
        retryConfig: {
          retryCount: 3,
          minBackoffDuration: '5s',
          maxBackoffDuration: '1h',
          maxDoublings: 3,
        },
      },
      {
        name: 'market-intelligence-process',
        description: 'Process unprocessed content with Gemini AI',
        schedule: '0 9 * * *', // 9 AM UTC daily (1 hour after collection)
        timeZone: 'UTC',
        httpTarget: {
          uri: `${this.serviceUrl}/api/scheduled/market-intelligence/process`,
          httpMethod: 'POST',
          oidcToken: {
            serviceAccountEmail: this.serviceAccountEmail,
            audience: this.serviceUrl,
          },
        },
        retryConfig: {
          retryCount: 2,
          minBackoffDuration: '10s',
          maxBackoffDuration: '30m',
          maxDoublings: 2,
        },
      },
      {
        name: 'market-intelligence-weekly-report',
        description: 'Generate weekly intelligence summary report',
        schedule: '0 10 * * 1', // 10 AM UTC on Mondays
        timeZone: 'UTC',
        httpTarget: {
          uri: `${this.serviceUrl}/api/scheduled/market-intelligence/weekly-summary`,
          httpMethod: 'POST',
          oidcToken: {
            serviceAccountEmail: this.serviceAccountEmail,
            audience: this.serviceUrl,
          },
        },
        retryConfig: {
          retryCount: 1,
          minBackoffDuration: '30s',
          maxBackoffDuration: '5m',
        },
      },
      {
        name: 'market-intelligence-cleanup',
        description: 'Clean up old data based on retention policy',
        schedule: '0 2 1 * *', // 2 AM UTC on the 1st of each month
        timeZone: 'UTC',
        httpTarget: {
          uri: `${this.serviceUrl}/api/scheduled/market-intelligence/cleanup`,
          httpMethod: 'POST',
          oidcToken: {
            serviceAccountEmail: this.serviceAccountEmail,
            audience: this.serviceUrl,
          },
        },
      },
    ];
  }

  /**
   * Get the configuration for brand monitoring jobs (hourly checks)
   */
  getBrandMonitoringJobs(): SchedulerJobConfig[] {
    return [
      {
        name: 'brand-monitoring-hourly',
        description:
          'Hourly check for brand mentions requiring immediate attention',
        schedule: '0 * * * *', // Every hour
        timeZone: 'UTC',
        httpTarget: {
          uri: `${this.serviceUrl}/api/scheduled/brand/collect`,
          httpMethod: 'POST',
          oidcToken: {
            serviceAccountEmail: this.serviceAccountEmail,
            audience: this.serviceUrl,
          },
        },
      },
      {
        name: 'app-reviews-daily',
        description: 'Daily collection of app store reviews',
        schedule: '0 6 * * *', // 6 AM UTC daily
        timeZone: 'UTC',
        httpTarget: {
          uri: `${this.serviceUrl}/api/scheduled/brand/reviews`,
          httpMethod: 'POST',
          oidcToken: {
            serviceAccountEmail: this.serviceAccountEmail,
            audience: this.serviceUrl,
          },
        },
      },
    ];
  }

  /**
   * Generate gcloud CLI commands to create all scheduler jobs
   * Use this output to create the actual jobs in production
   */
  generateGcloudCommands(): string[] {
    const commands: string[] = [
      '# Create service account for Cloud Scheduler',
      `gcloud iam service-accounts create market-intelligence-scheduler \\`,
      `  --display-name="Market Intelligence Scheduler"`,
      '',
      '# Grant Cloud Run invoker permission',
      `gcloud run services add-iam-policy-binding backend \\`,
      `  --region=${this.location} \\`,
      `  --member="serviceAccount:${this.serviceAccountEmail}" \\`,
      `  --role="roles/run.invoker"`,
      '',
      '# Create Market Intelligence scheduler jobs',
    ];

    // Add commands for each job
    const allJobs = [
      ...this.getMarketIntelligenceJobs(),
      ...this.getBrandMonitoringJobs(),
    ];

    for (const job of allJobs) {
      commands.push('', `# ${job.description}`);
      commands.push(`gcloud scheduler jobs create http ${job.name} \\`);
      commands.push(`  --location=${this.location} \\`);
      commands.push(`  --schedule="${job.schedule}" \\`);
      commands.push(`  --time-zone="${job.timeZone}" \\`);
      commands.push(`  --uri="${job.httpTarget.uri}" \\`);
      commands.push(`  --http-method=${job.httpTarget.httpMethod} \\`);

      if (job.httpTarget.oidcToken) {
        commands.push(
          `  --oidc-service-account-email="${job.httpTarget.oidcToken.serviceAccountEmail}" \\`,
        );
        commands.push(
          `  --oidc-token-audience="${job.httpTarget.oidcToken.audience}"`,
        );
      }

      if (job.retryConfig) {
        if (job.retryConfig.retryCount !== undefined) {
          commands.push(
            `  --max-retry-attempts=${job.retryConfig.retryCount} \\`,
          );
        }
        if (job.retryConfig.minBackoffDuration) {
          commands.push(
            `  --min-backoff=${job.retryConfig.minBackoffDuration} \\`,
          );
        }
        if (job.retryConfig.maxBackoffDuration) {
          commands.push(
            `  --max-backoff=${job.retryConfig.maxBackoffDuration}`,
          );
        }
      }
    }

    return commands;
  }

  /**
   * Generate Terraform configuration for scheduler jobs
   * Alternative to gcloud CLI for infrastructure as code
   */
  generateTerraformConfig(): string {
    const jobs = [
      ...this.getMarketIntelligenceJobs(),
      ...this.getBrandMonitoringJobs(),
    ];

    const terraform = `
# Market Intelligence Cloud Scheduler Jobs

resource "google_service_account" "scheduler" {
  account_id   = "market-intelligence-scheduler"
  display_name = "Market Intelligence Scheduler"
  project      = var.project_id
}

resource "google_cloud_run_service_iam_member" "scheduler_invoker" {
  service  = google_cloud_run_service.backend.name
  location = google_cloud_run_service.backend.location
  role     = "roles/run.invoker"
  member   = "serviceAccount:\${google_service_account.scheduler.email}"
}

${jobs
  .map(
    (job) => `
resource "google_cloud_scheduler_job" "${job.name.replace(/-/g, '_')}" {
  name        = "${job.name}"
  description = "${job.description}"
  schedule    = "${job.schedule}"
  time_zone   = "${job.timeZone}"
  region      = var.region

  http_target {
    uri         = "${job.httpTarget.uri}"
    http_method = "${job.httpTarget.httpMethod}"

    oidc_token {
      service_account_email = google_service_account.scheduler.email
      audience              = var.backend_url
    }
  }

  retry_config {
    retry_count          = ${job.retryConfig?.retryCount || 0}
    min_backoff_duration = "${job.retryConfig?.minBackoffDuration || '5s'}"
    max_backoff_duration = "${job.retryConfig?.maxBackoffDuration || '1h'}"
  }
}
`,
  )
  .join('')}`;

    return terraform;
  }

  /**
   * Test scheduler endpoints manually (for development)
   * This simulates what Cloud Scheduler would do
   */
  async testSchedulerEndpoint(
    endpoint: string,
    method: 'GET' | 'POST' = 'POST',
  ): Promise<{ success: boolean; response?: unknown; error?: string }> {
    try {
      // In production, Cloud Scheduler would send an OIDC token
      // For testing, we use a development token
      const token =
        process.env.ADMIN_SCHEDULER_DEV_TOKEN || 'dev-scheduler-token';

      const response = await fetch(endpoint, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
      });

      const data = await response.json();

      if (!response.ok) {
        return {
          success: false,
          error: `HTTP ${response.status}: ${JSON.stringify(data)}`,
        };
      }

      return {
        success: true,
        response: data,
      };
    } catch (error) {
      logger.error('Scheduler endpoint test failed', {
        endpoint,
        error: error instanceof Error ? error.message : String(error),
      });

      return {
        success: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  /**
   * Validate that all required environment variables are set
   */
  validateConfiguration(): { valid: boolean; errors: string[] } {
    const errors: string[] = [];

    if (!this.projectId) {
      errors.push('GOOGLE_CLOUD_PROJECT environment variable is not set');
    }

    if (!this.serviceUrl) {
      errors.push(
        'ADMIN_CLOUD_RUN_SERVICE_URL or ADMIN_BACKEND_URL environment variable is not set',
      );
    }

    if (!this.serviceAccountEmail) {
      errors.push(
        'ADMIN_SCHEDULER_SERVICE_ACCOUNT_EMAIL environment variable is not set',
      );
    }

    // Check for API credentials needed by collectors
    const requiredCredentials = [
      { key: 'ADMIN_YOUTUBE_API_KEY', name: 'YouTube API' },
      { key: 'ADMIN_REDDIT_CLIENT_ID', name: 'Reddit Client ID' },
      { key: 'ADMIN_REDDIT_CLIENT_SECRET', name: 'Reddit Client Secret' },
      { key: 'ADMIN_REDDIT_REFRESH_TOKEN', name: 'Reddit Refresh Token' },
    ];

    for (const cred of requiredCredentials) {
      if (!process.env[cred.key]) {
        errors.push(`${cred.name} (${cred.key}) is not configured`);
      }
    }

    return {
      valid: errors.length === 0,
      errors,
    };
  }

  /**
   * Get the status of scheduler configuration
   */
  getStatus(): {
    configured: boolean;
    projectId: string;
    location: string;
    serviceUrl: string;
    serviceAccount: string;
    jobs: { name: string; schedule: string; endpoint: string }[];
  } {
    const jobs = [
      ...this.getMarketIntelligenceJobs(),
      ...this.getBrandMonitoringJobs(),
    ];

    return {
      configured:
        !!this.projectId && !!this.serviceUrl && !!this.serviceAccountEmail,
      projectId: this.projectId,
      location: this.location,
      serviceUrl: this.serviceUrl,
      serviceAccount: this.serviceAccountEmail,
      jobs: jobs.map((job) => ({
        name: job.name,
        schedule: job.schedule,
        endpoint: job.httpTarget.uri,
      })),
    };
  }
}

// Export a singleton instance
export const cloudSchedulerService = new CloudSchedulerService();
