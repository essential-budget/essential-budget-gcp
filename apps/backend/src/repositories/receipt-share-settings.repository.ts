import { BaseRepository, RepositoryOptions } from './base.repository';
import {
  DEFAULT_RECEIPT_SHARE_SETTINGS,
  EMPTY_RECEIPT_SHARE_AREA,
  RECEIPT_SHARE_CONSENT_VERSION,
  type ReceiptShareSettings,
  type UpdateReceiptShareSettings,
} from '@my-eb-app/shared/schemas';
import { normalizeReceiptShareAreaForStorage } from '../services/zip-code-lookup.service';
/**
 * Account-level receipt sharing settings (table: receipt_share_settings,
 * migrations 080 + 084). A single per-user "share my receipts" toggle, OFF by
 * default and RETROACTIVE when enabled (Plan 2 decisions 7/8/10), plus the
 * user's self-specified community area (Plan 2.5): a ZIP, city, and/or state
 * the comparison uses instead of guessing from the latest receipt.
 *
 * The toggle is the opt-in that feeds Plan 2.5's community pool; a user with no
 * row has never been prompted (`decided: false`), which drives the one-time
 * first-scan consent prompt in the app.
 */

interface ReceiptShareSettingsRow {
  enabled: boolean;
  decided_at: Date | string | null;
  enabled_at: Date | string | null;
  consent_version: number;
  area_country: string | null;
  area_state: string | null;
  area_city: string | null;
  area_postal: string | null;
}

export class ReceiptShareSettingsRepository extends BaseRepository<ReceiptShareSettings> {
  private toApiFormat(row: ReceiptShareSettingsRow): ReceiptShareSettings {
    return {
      enabled: row.enabled,
      decided: row.decided_at !== null,
      enabledAt: row.enabled_at ? new Date(row.enabled_at).toISOString() : null,
      consentVersion: row.consent_version,
      area: {
        country: row.area_country,
        state: row.area_state,
        city: row.area_city,
        postal: row.area_postal,
      },
    };
  }

  /** Current settings, or the defaults (not sharing, not decided, no area). */
  async get(pgUserId: string): Promise<ReceiptShareSettings> {
    // row-security-ignore: filtered by user_id from authorized context
    const [row] = await this.sqlClient<[ReceiptShareSettingsRow | undefined]>`
      SELECT enabled, decided_at, enabled_at, consent_version,
             area_country, area_state, area_city, area_postal
      FROM receipt_share_settings
      WHERE user_id = ${pgUserId}::uuid
    `;
    return row ? this.toApiFormat(row) : { ...DEFAULT_RECEIPT_SHARE_SETTINGS };
  }

  /**
   * Set the toggle and/or the area. Either may be omitted:
   *  - `enabled` present: an explicit share choice, so it stamps `decided_at`
   *    (kept on later toggles) - `{ enabled: false }` records "Not now". A
   *    false->true transition (re)stamps `enabled_at` (the 2.5 back-catalog
   *    snapshot point).
   *  - `area` present: a full replacement of the four area fields (omitted
   *    fields clear). Setting the area is NOT a share decision, so it never
   *    stamps `decided_at` on its own.
   * Whichever is omitted is preserved. One atomic upsert via EXCLUDED.
   */
  async update(
    pgUserId: string,
    updates: UpdateReceiptShareSettings,
  ): Promise<ReceiptShareSettings> {
    const enabledProvided = updates.enabled !== undefined;
    const enabled = updates.enabled ?? false;
    const areaProvided = updates.area !== undefined;
    const area = areaProvided
      ? normalizeReceiptShareAreaForStorage(updates.area!)
      : EMPTY_RECEIPT_SHARE_AREA;

    // Detect a false->true share transition so we can seed the user's existing
    // receipts into the contribution queue (aggregate-on-enable). A pre-read is
    // sufficient: this is the user toggling their own setting, and a
    // misdetection only over- or under-enqueues, both of which the contribution
    // job handles idempotently.
    let wasEnabled = false;
    if (enabledProvided && enabled) {
      // row-security-ignore: reads the authorized user's own row
      const [prior] = await this.sqlClient<[{ enabled: boolean } | undefined]>`
        SELECT enabled FROM receipt_share_settings WHERE user_id = ${pgUserId}::uuid
      `;
      wasEnabled = prior?.enabled ?? false;
    }

    // row-security-ignore: upsert with explicit user_id from authorized context
    const [row] = await this.sqlClient<[ReceiptShareSettingsRow]>`
      INSERT INTO receipt_share_settings
        (user_id, enabled, decided_at, enabled_at, consent_version,
         area_country, area_state, area_city, area_postal)
      VALUES (
        ${pgUserId}::uuid,
        ${enabled},
        CASE WHEN ${enabledProvided} THEN now() ELSE NULL END,
        CASE WHEN ${enabledProvided} AND ${enabled} THEN now() ELSE NULL END,
        ${RECEIPT_SHARE_CONSENT_VERSION},
        ${area.country}, ${area.state}, ${area.city}, ${area.postal}
      )
      ON CONFLICT (user_id) DO UPDATE SET
        enabled = CASE WHEN ${enabledProvided}
          THEN EXCLUDED.enabled ELSE receipt_share_settings.enabled END,
        decided_at = CASE WHEN ${enabledProvided}
          THEN COALESCE(receipt_share_settings.decided_at, now())
          ELSE receipt_share_settings.decided_at END,
        enabled_at = CASE
          WHEN ${enabledProvided} AND EXCLUDED.enabled
               AND NOT receipt_share_settings.enabled THEN now()
          ELSE receipt_share_settings.enabled_at END,
        consent_version = ${RECEIPT_SHARE_CONSENT_VERSION},
        area_country = CASE WHEN ${areaProvided}
          THEN EXCLUDED.area_country ELSE receipt_share_settings.area_country END,
        area_state = CASE WHEN ${areaProvided}
          THEN EXCLUDED.area_state ELSE receipt_share_settings.area_state END,
        area_city = CASE WHEN ${areaProvided}
          THEN EXCLUDED.area_city ELSE receipt_share_settings.area_city END,
        area_postal = CASE WHEN ${areaProvided}
          THEN EXCLUDED.area_postal ELSE receipt_share_settings.area_postal END,
        updated_at = now()
      RETURNING enabled, decided_at, enabled_at, consent_version,
                area_country, area_state, area_city, area_postal
    `;

    // Turning sharing ON seeds the user's existing eligible receipts into the
    // contribution queue (aggregate-on-enable). Turning it OFF does NOT delete
    // past contributions: the capture trigger is gated on sharing, so new
    // receipts stop entering, and already-staged facts freeze until account
    // deletion (or the weekly backstop). Published, k-anonymized rollups are
    // unaffected and persist regardless (decision 8).
    if (enabledProvided && enabled && !wasEnabled) {
      await this.enqueueBackfill(pgUserId);
    }

    return this.toApiFormat(row);
  }

  /**
   * Seed the user's existing receipts into the contribution queue on opt-in, so
   * the next contribution run snapshots their eligible back-catalog. Best-effort:
   * a transient queue write must never block the sharing toggle. Ineligible
   * receipts are filtered by the contribution job, so enqueuing them all is safe.
   */
  private async enqueueBackfill(pgUserId: string): Promise<void> {
    try {
      // row-security-ignore: enqueues the authorized user's own receipts
      await this.sqlClient`
        INSERT INTO shared_price_contribution_queue (receipt_id, op, enqueued_at)
        SELECT id, 'U', now()
        FROM receipts
        WHERE created_by_user_id = ${pgUserId}::uuid
        ON CONFLICT (receipt_id) DO UPDATE SET op = 'U', enqueued_at = now()
      `;
    } catch (error) {
      console.error('[ReceiptShareSettings] opt-in backfill enqueue failed', {
        error,
      });
    }
  }
}

export function createReceiptShareSettingsRepository(
  options?: RepositoryOptions,
): ReceiptShareSettingsRepository {
  return new ReceiptShareSettingsRepository(options);
}
