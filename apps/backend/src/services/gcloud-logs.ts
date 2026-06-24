/**
 * GCloud Logs Service
 *
 * Queries backend errors from Google Cloud Logging.
 * Used by the stats endpoint to display recent errors and error counts.
 *
 * Prerequisites:
 * - Cloud Run service account needs `roles/logging.viewer` permission
 * - Backend errors must be logged with structured JSON format
 *
 * Note: In local development (NODE_ENV !== 'production'), this service
 * returns empty/zero results to avoid GCloud API errors.
 */

import type { Logging, Entry } from '@google-cloud/logging';
import { lazyImport } from '../utils/lazy-module';

// Check if we're in production (Cloud Run sets NODE_ENV=production)
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

// Project ID (from environment or metadata server)
const PROJECT_ID =
  process.env.GOOGLE_CLOUD_PROJECT ||
  process.env.GCP_PROJECT ||
  'your-firebase-app';

// @google-cloud/logging is heavy (~0.6s to import) and only used by the admin
// stats endpoint. Construct the client lazily so it stays off the cold-start
// path. Returns null outside production (matches prior behaviour).
const getLogging = lazyImport(async (): Promise<Logging | null> => {
  if (!IS_PRODUCTION) return null;
  const { Logging } = await import('@google-cloud/logging');
  return new Logging({ projectId: PROJECT_ID });
});

// Error details for API response
export interface ErrorDetails {
  id: string;
  userId: string | null;
  errorName: string;
  errorMessage: string;
  url: string;
  userAgent: string;
  appVersion: string;
  createdAt: string;
  logUrl: string;
}

// Top error for API response
export interface TopError {
  errorName: string;
  errorMessage: string;
  count: number;
  lastSeen: string;
  firstSeen: string;
  lastLogUrl: string;
}

/**
 * Build a direct link to the log entry in GCloud Console
 */
function buildLogUrl(insertId: string): string {
  const encodedQuery = encodeURIComponent(`insertId="${insertId}"`);
  return `https://console.cloud.google.com/logs/query;query=${encodedQuery};project=${PROJECT_ID}`;
}

/**
 * Parse a Cloud Log entry into ErrorDetails
 */
function parseLogEntry(entry: Entry): ErrorDetails {
  const metadata = entry.metadata || {};
  const data = (entry.data as Record<string, unknown>) || {};

  // Get timestamp
  let createdAt: string;
  const timestamp = metadata.timestamp;
  if (typeof timestamp === 'string') {
    createdAt = timestamp;
  } else if (
    timestamp &&
    typeof timestamp === 'object' &&
    'seconds' in timestamp
  ) {
    createdAt = new Date(
      (timestamp as { seconds: number }).seconds * 1000,
    ).toISOString();
  } else {
    createdAt = new Date().toISOString();
  }

  // Get error info from jsonPayload
  const jsonPayload = data as {
    error?: { name?: string; message?: string };
    message?: string;
  };
  const errorName = jsonPayload?.error?.name || 'UnknownError';
  const errorMessage =
    jsonPayload?.error?.message ||
    jsonPayload?.message ||
    String(data) ||
    'No error message';

  // Get HTTP request info
  const httpRequest = metadata.httpRequest as
    | { requestUrl?: string; userAgent?: string }
    | undefined;

  // Get labels
  const labels = metadata.labels as Record<string, string> | undefined;

  return {
    id: String(metadata.insertId || `unknown-${Date.now()}`),
    userId: labels?.userId || null,
    errorName,
    errorMessage: errorMessage.substring(0, 500),
    url: httpRequest?.requestUrl || '',
    userAgent: httpRequest?.userAgent || '',
    appVersion: labels?.appVersion || '',
    createdAt,
    logUrl: buildLogUrl(String(metadata.insertId || '')),
  };
}

/**
 * GCloud Logs Service
 */
export class GCloudLogsService {
  private readonly filter: string;

  constructor() {
    // Base filter for backend errors
    this.filter = `resource.type="cloud_run_revision" resource.labels.service_name="backend" severity>=ERROR`;
  }

  /**
   * Count errors in a time range
   */
  public async getErrorCount(startTime: Date, endTime: Date): Promise<number> {
    // Skip in local development
    const logging = await getLogging();
    if (!logging) return 0;

    try {
      const timeFilter = `${this.filter} timestamp>="${startTime.toISOString()}" timestamp<="${endTime.toISOString()}"`;

      const [entries] = await logging.getEntries({
        filter: timeFilter,
        pageSize: 1000,
        orderBy: 'timestamp desc',
      });
      return entries.length;
    } catch (error) {
      console.error('[GCloudLogs] Error counting errors:', error);
      return 0;
    }
  }

  /**
   * Get counts for multiple time ranges efficiently
   */
  public async getErrorCounts(): Promise<{
    last10mins: number;
    last30mins: number;
    lastHour: number;
    lastDay: number;
    lastWeek: number;
    lastMonth: number;
    lastYear: number;
  }> {
    // Return zeros in local development
    const logging = await getLogging();
    if (!logging) {
      return {
        last10mins: 0,
        last30mins: 0,
        lastHour: 0,
        lastDay: 0,
        lastWeek: 0,
        lastMonth: 0,
        lastYear: 0,
      };
    }

    const now = new Date();

    try {
      const hourAgo = new Date(now.getTime() - 60 * 60 * 1000);
      const timeFilter = `${this.filter} timestamp>="${hourAgo.toISOString()}"`;

      const [entries] = await logging.getEntries({
        filter: timeFilter,
        pageSize: 1000,
        orderBy: 'timestamp desc',
      });

      // Count entries by time bucket
      let last10mins = 0;
      let last30mins = 0;
      let lastHour = 0;

      const tenMinsAgo = now.getTime() - 10 * 60 * 1000;
      const thirtyMinsAgo = now.getTime() - 30 * 60 * 1000;

      for (const entry of entries) {
        const metadata = entry.metadata;
        let entryTime: number;

        if (metadata?.timestamp) {
          const ts = metadata.timestamp;
          if (typeof ts === 'string') {
            entryTime = new Date(ts).getTime();
          } else if (ts && typeof ts === 'object' && 'seconds' in ts) {
            entryTime = Number((ts as { seconds: number }).seconds) * 1000;
          } else {
            continue;
          }
        } else {
          continue;
        }

        lastHour++;
        if (entryTime >= thirtyMinsAgo) {
          last30mins++;
          if (entryTime >= tenMinsAgo) {
            last10mins++;
          }
        }
      }

      return {
        last10mins,
        last30mins,
        lastHour,
        lastDay: 0, // Filled from stats_aggregates
        lastWeek: 0, // Filled from stats_aggregates
        lastMonth: 0, // Filled from stats_aggregates
        lastYear: 0, // Filled from stats_aggregates
      };
    } catch (error) {
      console.error('[GCloudLogs] Error getting error counts:', error);
      return {
        last10mins: 0,
        last30mins: 0,
        lastHour: 0,
        lastDay: 0,
        lastWeek: 0,
        lastMonth: 0,
        lastYear: 0,
      };
    }
  }

  /**
   * Get the most recent N errors with details
   */
  public async getRecentErrors(limit: number = 20): Promise<ErrorDetails[]> {
    // Return empty in local development
    const logging = await getLogging();
    if (!logging) return [];

    try {
      const [entries] = await logging.getEntries({
        filter: this.filter,
        pageSize: limit,
        orderBy: 'timestamp desc',
      });
      return entries.map((entry: Entry) => parseLogEntry(entry));
    } catch (error) {
      console.error('[GCloudLogs] Error getting recent errors:', error);
      return [];
    }
  }

  /**
   * Get top N unique errors by frequency (last N hours)
   */
  public async getTopErrors(
    hours: number = 24,
    limit: number = 10,
  ): Promise<TopError[]> {
    // Return empty in local development
    const logging = await getLogging();
    if (!logging) return [];

    try {
      const startTime = new Date(Date.now() - hours * 60 * 60 * 1000);
      const timeFilter = `${this.filter} timestamp>="${startTime.toISOString()}"`;

      const [entries] = await logging.getEntries({
        filter: timeFilter,
        pageSize: 1000,
        orderBy: 'timestamp desc',
      });

      // Aggregate by error name + message
      const errorMap = new Map<
        string,
        {
          errorName: string;
          errorMessage: string;
          count: number;
          lastSeen: Date;
          firstSeen: Date;
          lastInsertId: string;
        }
      >();

      for (const entry of entries) {
        const data = (entry.data as Record<string, unknown>) || {};
        const metadata = entry.metadata;

        const jsonPayload = data as {
          error?: { name?: string; message?: string };
          message?: string;
        };
        const errorName = jsonPayload?.error?.name || 'UnknownError';
        const errorMessage =
          jsonPayload?.error?.message ||
          jsonPayload?.message ||
          String(data) ||
          'No error message';

        // Create a key from error name + truncated message
        const key = `${errorName}:${errorMessage.substring(0, 100)}`;

        let entryTime: Date;
        const ts = metadata?.timestamp;
        if (typeof ts === 'string') {
          entryTime = new Date(ts);
        } else if (ts && typeof ts === 'object' && 'seconds' in ts) {
          entryTime = new Date(
            Number((ts as { seconds: number }).seconds) * 1000,
          );
        } else {
          entryTime = new Date();
        }

        const insertId = String(metadata?.insertId || '');

        const existing = errorMap.get(key);
        if (existing) {
          existing.count++;
          if (entryTime > existing.lastSeen) {
            existing.lastSeen = entryTime;
            existing.lastInsertId = insertId;
          }
          if (entryTime < existing.firstSeen) {
            existing.firstSeen = entryTime;
          }
        } else {
          errorMap.set(key, {
            errorName,
            errorMessage: errorMessage.substring(0, 500),
            count: 1,
            lastSeen: entryTime,
            firstSeen: entryTime,
            lastInsertId: insertId,
          });
        }
      }

      // Sort by count and take top N
      const sorted = Array.from(errorMap.values())
        .sort((a, b) => b.count - a.count)
        .slice(0, limit);

      return sorted.map((error) => ({
        errorName: error.errorName,
        errorMessage: error.errorMessage,
        count: error.count,
        lastSeen: error.lastSeen.toISOString(),
        firstSeen: error.firstSeen.toISOString(),
        lastLogUrl: buildLogUrl(error.lastInsertId),
      }));
    } catch (error) {
      console.error('[GCloudLogs] Error getting top errors:', error);
      return [];
    }
  }

  /**
   * Aggregate error counts for a time range (for cron job)
   * Used to populate stats_aggregates
   */
  public async aggregateErrorCounts(
    startTime: Date,
    endTime: Date,
  ): Promise<{ count: number }> {
    const count = await this.getErrorCount(startTime, endTime);
    return { count };
  }
}

export const gcloudLogsService = new GCloudLogsService();
