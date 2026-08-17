import type { PackageReadFacts } from '@my-eb-app/shared/schemas/budget-tracker';
import { BaseRepository, type RepositoryOptions } from './base.repository';

/**
 * The held package read: what the model read off a package front, kept
 * server-side between the photo step and the barcode step of a capture
 * (photo-first product capture, slice A.1; requirements P1 and P3, decisions
 * D5 and D12; migration 142).
 *
 * WHY THE SERVER HOLDS IT. The write that records a product derives the
 * provenance of every fact ITSELF: a confirmed value equal to what the model
 * read is `camera_read`, anything else is `typed`, and the client is never
 * believed about which is which (a client-claimed `camera_read` is the leak
 * into the community pool that B10 forbids). To compare, the server needs its
 * own copy of the read, so the read route stores one here and the write path
 * consumes it. The client carries only the row's id and the same photograph.
 *
 * WHAT MAKES A ROW USABLE, all decided in the statement that locks it:
 *   - it is the caller's own (`user_id`), in the budget being written to;
 *   - the caller may still edit that budget (`budget_access` joined);
 *   - the photograph the write sends hashes to the row's `photo_sha256`, so a
 *     read cannot be bound to a different picture, and re-encoding the same
 *     picture is a different picture;
 *   - it is under an hour old.
 * The lock is `SELECT ... FOR UPDATE`, and consuming is `DELETE ... RETURNING`,
 * both inside the write's transaction, so a read is single-use: two writes
 * racing on one read serialise on the lock and the second finds nothing. Both
 * methods refuse to run outside a transaction rather than quietly issuing a
 * lock that releases at the end of the statement.
 *
 * LIFETIME. `create` first purges the caller's own rows older than a day, so an
 * abandoned read outlives its owner's next photograph by a day at most and no
 * cleanup job exists. Migration 142 cascades the rows with their user and
 * their budget.
 *
 * ACCESS: every statement carries its own boundary. The insert embeds the
 * `budget_access` edit check, the lock joins it, and the purge and the consume
 * are scoped to `user_id`. `pgUserId` is the PostgreSQL id throughout;
 * `firebaseUid` reaches this class only through `RepositoryOptions` and is
 * never a query parameter. Nothing here publishes an event: a held read is the
 * caller's own transient state and no other client displays it.
 *
 * TRANSACTIONS. The write path opens the transaction on the product-record
 * repository and constructs this one with the same `transactionClient` (the
 * `RepositoryOptions` seam every child repository uses), so the lock, the
 * record write and the consume commit or roll back together.
 */

/**
 * What the read route hands over to be held. The facts are the shared
 * `PackageReadFacts` (each after the normaliser the record write applies, or
 * null where the model read nothing; nullable rather than optional so the
 * write's comparison is like with like), the same shape the read route
 * returns and the write's capture is compared against: one definition, so the
 * held row, the wire and the comparison cannot drift apart.
 */
export interface NewPackageRead {
  /** Lowercase hex SHA-256 of the DECODED photograph bytes. */
  photoSha256: string;
  facts: PackageReadFacts;
  /** The model that produced the read ('stub' under the parse stub). */
  model: string;
}

/** A held read as this repository returns it. */
export interface HeldPackageRead {
  id: string;
  photoSha256: string;
  facts: PackageReadFacts;
  model: string;
  createdAt: Date;
  /** `createdAt` plus the usable window; what the read route reports. */
  expiresAt: Date;
}

/**
 * How long a held read may be consumed after it was made, as the SQL interval
 * the statements bind. One spelling, used by the lock's predicate AND by the
 * `expires_at` every read returns, so the two can never disagree.
 */
export const PACKAGE_READ_USABLE_FOR = '1 hour';

/**
 * How long an abandoned read is kept before the owner's next `create` purges
 * it. Longer than the usable window on purpose: a purge that ran at exactly
 * the expiry would make "expired" and "gone" the same observation.
 */
export const PACKAGE_READ_KEPT_FOR = '1 day';

/** One row as every statement here selects or returns it. */
interface PackageReadRow {
  id: string;
  photo_sha256: string;
  name: string | null;
  /** `numeric` arrives as a string from postgres.js; never as a float. */
  size_quantity: string | null;
  size_unit: string | null;
  pack_count: number | null;
  model: string;
  created_at: Date;
  expires_at: Date;
}

function toHeldRead(row: PackageReadRow): HeldPackageRead {
  return {
    id: row.id,
    photoSha256: row.photo_sha256,
    facts: {
      nm: row.name,
      sizeQuantity:
        row.size_quantity === null ? null : Number(row.size_quantity),
      sizeUnit: row.size_unit,
      packCount: row.pack_count,
    },
    model: row.model,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
  };
}

export class ReceiptPackageReadRepository extends BaseRepository<HeldPackageRead> {
  /**
   * Hold one read for the caller, in this budget.
   *
   * The purge comes first and is the caller's own rows only: what a person
   * abandoned is theirs to lose, and nobody else's rows are touched. The
   * insert then embeds the `budget_access` edit check, so a member who may not
   * record a product in this budget holds no read for it either. Returns null
   * when that check refused the row; the route has already refused a viewer,
   * so null there means the membership changed between the two.
   */
  async create(
    pgUserId: string,
    budgetId: string,
    read: NewPackageRead,
  ): Promise<HeldPackageRead | null> {
    return this.executeInTransaction(async () => {
      await this.sqlClient`
        DELETE FROM receipt_package_reads
        WHERE user_id = ${pgUserId}::uuid
          AND created_at < now() - ${PACKAGE_READ_KEPT_FOR}::interval
      `;
      // toctou-ignore: INSERT...SELECT with the atomic EXISTS check embedded
      const [row] = await this.sqlClient<[PackageReadRow | undefined]>`
        INSERT INTO receipt_package_reads
          (user_id, budget_id, photo_sha256, name, size_quantity, size_unit,
           pack_count, model)
        SELECT ${pgUserId}::uuid, ${budgetId}::uuid, ${read.photoSha256},
               ${read.facts.nm}, ${read.facts.sizeQuantity},
               ${read.facts.sizeUnit}, ${read.facts.packCount}, ${read.model}
        WHERE EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = ${budgetId}::uuid
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
            AND ba.permission IN ('edit', 'owner')
        )
        RETURNING id, photo_sha256, name, size_quantity, size_unit, pack_count,
                  model, created_at,
                  created_at + ${PACKAGE_READ_USABLE_FOR}::interval AS expires_at
      `;
      return row ? toHeldRead(row) : null;
    });
  }

  /**
   * Lock the one read the write may consume, or nothing.
   *
   * Every condition that makes a read usable is in this statement (see the
   * class header): the caller's own, this budget, still an editor of it, the
   * same photograph, under an hour old. Null answers "expired, used, somebody
   * else's, or a different picture" without saying which, deliberately: the
   * write's 409 tells the person to take the photograph again, and no
   * distinction among those would change that advice.
   *
   * `FOR UPDATE OF r` locks the read row only; `budget_access` is joined for
   * the check and left unlocked. Must run inside the write's transaction, so
   * the lock is held until `consume` deletes the row.
   */
  async lockUsable(
    pgUserId: string,
    budgetId: string,
    readId: string,
    photoSha256: string,
  ): Promise<HeldPackageRead | null> {
    this.assertInTransaction('lockUsable');
    const [row] = await this.sqlClient<[PackageReadRow | undefined]>`
      SELECT r.id, r.photo_sha256, r.name, r.size_quantity, r.size_unit,
             r.pack_count, r.model, r.created_at,
             r.created_at + ${PACKAGE_READ_USABLE_FOR}::interval AS expires_at
      FROM receipt_package_reads r
      INNER JOIN budget_access ba ON ba.budget_id = r.budget_id
      WHERE r.id = ${readId}::uuid
        AND r.user_id = ${pgUserId}::uuid
        AND r.budget_id = ${budgetId}::uuid
        AND r.photo_sha256 = ${photoSha256}
        AND r.created_at > now() - ${PACKAGE_READ_USABLE_FOR}::interval
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
        AND ba.permission IN ('edit', 'owner')
      FOR UPDATE OF r
    `;
    return row ? toHeldRead(row) : null;
  }

  /**
   * Consume the read the write just locked: delete it and hand back what it
   * held. Scoped to the caller, so no id can consume another person's row.
   * Null when nothing was there to consume (a caller that skipped the lock,
   * or a row that vanished under it), which the write treats as the same
   * refusal as a failed lock. Must run in the same transaction as the lock.
   */
  async consume(
    pgUserId: string,
    readId: string,
  ): Promise<HeldPackageRead | null> {
    this.assertInTransaction('consume');
    const [row] = await this.sqlClient<[PackageReadRow | undefined]>`
      DELETE FROM receipt_package_reads r
      WHERE r.id = ${readId}::uuid
        AND r.user_id = ${pgUserId}::uuid
      RETURNING r.id, r.photo_sha256, r.name, r.size_quantity, r.size_unit,
                r.pack_count, r.model, r.created_at,
                r.created_at + ${PACKAGE_READ_USABLE_FOR}::interval AS expires_at
    `;
    return row ? toHeldRead(row) : null;
  }

  /**
   * A lock outside a transaction releases when its statement ends, and a
   * consume outside one cannot be rolled back with the write it belongs to.
   * Either is a programming error, so it fails loudly instead of quietly
   * weakening the single-use guarantee.
   */
  private assertInTransaction(method: string): void {
    if (!this.isInTransaction()) {
      throw new Error(
        `ReceiptPackageReadRepository.${method} must run inside the write's transaction`,
      );
    }
  }
}

export function createReceiptPackageReadRepository(
  options?: RepositoryOptions,
): ReceiptPackageReadRepository {
  return new ReceiptPackageReadRepository(options);
}
