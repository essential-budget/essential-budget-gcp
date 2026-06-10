import { sql } from '../db/config';

// ============================================================================
// TYPES
// ============================================================================

export interface BlocklistEntry {
  id: string;
  userId: string;
  reason: string;
  blockedAt: string;
  blockedBy: string;
  notes: string | null;
}

// ============================================================================
// REPOSITORY INTERFACE
// ============================================================================

export interface PurchaseBlocklistRepository {
  isBlocked(pgUserId: string): Promise<boolean>;
  getBlockEntry(pgUserId: string): Promise<BlocklistEntry | null>;
  block(
    pgUserId: string,
    reason: string,
    blockedBy?: string,
    notes?: string,
  ): Promise<void>;
  unblock(pgUserId: string): Promise<boolean>;
}

// ============================================================================
// IMPLEMENTATION
// ============================================================================

export function createPurchaseBlocklistRepository(): PurchaseBlocklistRepository {
  return {
    /**
     * Check if a user is blocked from purchases
     */
    async isBlocked(pgUserId: string): Promise<boolean> {
      const [row] = await sql`
        SELECT 1 FROM purchase_blocklist WHERE user_id = ${pgUserId}
      `;
      return !!row;
    },

    /**
     * Get the block entry details for a user
     */
    async getBlockEntry(pgUserId: string): Promise<BlocklistEntry | null> {
      const [row] = await sql`
        SELECT
          id,
          user_id,
          reason,
          blocked_at,
          blocked_by,
          notes
        FROM purchase_blocklist
        WHERE user_id = ${pgUserId}
      `;

      if (!row) return null;

      return {
        id: row.id,
        userId: row.user_id,
        reason: row.reason,
        blockedAt: row.blocked_at.toISOString(),
        blockedBy: row.blocked_by,
        notes: row.notes,
      };
    },

    /**
     * Block a user from future purchases
     * Uses upsert to handle re-blocking with new reason
     */
    async block(
      pgUserId: string,
      reason: string,
      blockedBy = 'system',
      notes?: string,
    ): Promise<void> {
      await sql`
        INSERT INTO purchase_blocklist (user_id, reason, blocked_by, notes)
        VALUES (${pgUserId}, ${reason}, ${blockedBy}, ${notes ?? null})
        ON CONFLICT (user_id) DO UPDATE SET
          reason = ${reason},
          blocked_at = NOW(),
          blocked_by = ${blockedBy},
          notes = ${notes ?? null}
      `;
    },

    /**
     * Unblock a user (admin action)
     * Returns true if user was blocked, false if not found
     */
    async unblock(pgUserId: string): Promise<boolean> {
      const result = await sql`
        DELETE FROM purchase_blocklist
        WHERE user_id = ${pgUserId}
        RETURNING id
      `;
      return result.length > 0;
    },
  };
}
