import { BaseRepository, RepositoryOptions } from './base.repository';
import type { AppUpdates } from '../db/types.generated';

/**
 * API format for app update (matches notification-like shape for frontend)
 */
export interface AppUpdate {
  id: string;
  version: string;
  releaseNotes: string | null;
  createdAt: string;
}

/**
 * AppUpdateRepository - Manages app version updates
 *
 * Handles:
 * - Getting pending app updates for users
 * - Dismissing app update notifications
 * - Registering new app versions (called by CI/CD)
 */
export class AppUpdateRepository extends BaseRepository<AppUpdate> {
  /**
   * Transform database row to API format
   */
  private toApiFormat(row: AppUpdates): AppUpdate {
    return {
      id: row.id,
      version: row.version,
      releaseNotes: row.release_notes,
      createdAt: row.created_at.toISOString(),
    };
  }

  /**
   * Get pending app update for a user
   *
   * Returns the latest undismissed app update if:
   * - User hasn't dismissed it
   * - It was released after user signed up
   * - It's a different version than current
   *
   * @param userId - PostgreSQL user ID
   * @param currentVersion - User's current app version
   */
  async getPendingUpdate(
    userId: string,
    currentVersion: string,
  ): Promise<AppUpdate | null> {
    const rows = await this.sqlClient<AppUpdates[]>`
      SELECT * FROM fn_get_pending_app_update(${userId}, ${currentVersion})
    `;

    if (rows.length === 0 || !rows[0].id) {
      return null;
    }

    return this.toApiFormat(rows[0]);
  }

  /**
   * Dismiss an app update notification for a user
   *
   * @param userId - PostgreSQL user ID
   * @param appUpdateId - ID of the app_updates record to dismiss
   */
  async dismiss(userId: string, appUpdateId: string): Promise<void> {
    await this.sqlClient`
      SELECT fn_dismiss_app_update(${userId}, ${appUpdateId})
    `;
  }

  /**
   * Register a new app version (called by CI/CD after deployment)
   *
   * @param version - Semantic version string (e.g., "1.2.3")
   * @param releaseNotes - Optional release notes
   * @returns ID of the created/updated app_updates record
   */
  async registerVersion(
    version: string,
    releaseNotes?: string,
  ): Promise<string> {
    const [result] = await this.sqlClient<
      [{ fn_register_app_version: string }]
    >`
      SELECT fn_register_app_version(${version}, ${releaseNotes ?? null})
    `;

    return result.fn_register_app_version;
  }

  /**
   * Get all app updates (for admin/debugging)
   */
  async findAll(): Promise<AppUpdate[]> {
    const rows = await this.sqlClient<AppUpdates[]>`
      SELECT id, version, release_notes, created_at
      FROM app_updates
      ORDER BY created_at DESC
    `;

    return rows.map((row) => this.toApiFormat(row));
  }

  /**
   * Get latest app version
   */
  async getLatestVersion(): Promise<string | null> {
    const [row] = await this.sqlClient<[{ version: string } | undefined]>`
      SELECT version
      FROM app_updates
      ORDER BY created_at DESC
      LIMIT 1
    `;

    return row?.version ?? null;
  }
}

/**
 * Factory function to create a new AppUpdateRepository instance
 */
export function createAppUpdateRepository(
  options?: RepositoryOptions,
): AppUpdateRepository {
  return new AppUpdateRepository(options);
}
