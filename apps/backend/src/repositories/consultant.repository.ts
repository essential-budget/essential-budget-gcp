import {
  ConsultantTypeSchema,
  type Consultant,
  type ConsultantEquity,
  type CreateConsultant,
} from '@my-eb-app/admin-shared';
import { BaseRepository, type RepositoryOptions } from './base.repository';

/**
 * Consultant contracts for the staff desk. Team data: no `user_id` and no
 * budget path, so row security is `users.is_staff` inside the `fn_staff_*`
 * functions this class calls (migration 152). `requireAdminKey ->
 * requireAuth -> requireStaff` decides whether the request may run; those
 * functions decide whether the statement may, so a revoke that lands
 * between the middleware and SQL reads or writes zero rows.
 *
 * A later higher percent for the same name and type is a new row. `fn_add`
 * closes any still-open window for that name and type on the date before
 * the new start.
 */

export type ConsultantErrorCode =
  | 'CONTRACT_OVERLAP'
  | 'INVALID_CONSULTANT'
  | 'NOT_FOUND';

/** A domain error the staff consultant routes map to a refusal. */
export class ConsultantRepositoryError extends Error {
  readonly code: ConsultantErrorCode;
  readonly status: 400 | 404 | 409;

  constructor(code: ConsultantErrorCode, message: string) {
    super(message);
    this.name = 'ConsultantRepositoryError';
    this.code = code;
    this.status =
      code === 'CONTRACT_OVERLAP' ? 409 : code === 'NOT_FOUND' ? 404 : 400;
  }
}

interface ConsultantRow {
  id: string;
  name: string;
  consultant_type: string;
  starts_on: Date | string;
  ends_on: Date | string | null;
  equity_percent: number | string;
  notes: string | null;
  created_at: Date;
  updated_at: Date;
}

interface EquityRow {
  consultant_id: string;
  consultant_name: string;
  consultant_type: string;
  contract_starts_on: Date | string;
  contract_ends_on: Date | string | null;
  equity_percent: number | string;
  range_from: Date | string;
  range_to: Date | string;
  book_subscriptions: number | string | bigint;
  revenue_cents: number | string | bigint;
  ai_cost_cents: number | string | bigint;
  plaid_cost_cents: number | string | bigint;
  paddle_fee_cents: number | string | bigint;
  hosting_cost_cents: number | string | bigint;
  total_cost_cents: number | string | bigint;
  profit_cents: number | string | bigint;
  equity_owed_cents: number | string | bigint;
}

function isoDate(value: Date | string): string {
  if (typeof value === 'string') return value.slice(0, 10);
  const year = value.getUTCFullYear();
  const month = String(value.getUTCMonth() + 1).padStart(2, '0');
  const day = String(value.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function isoDateOrNull(value: Date | string | null): string | null {
  return value === null ? null : isoDate(value);
}

function asNumber(value: number | string | bigint): number {
  if (typeof value === 'number') return value;
  if (typeof value === 'bigint') return Number(value);
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function asCents(value: number | string | bigint): number {
  return Math.round(asNumber(value));
}

function toConsultant(row: ConsultantRow): Consultant {
  return {
    id: row.id,
    name: row.name,
    consultantType: ConsultantTypeSchema.parse(row.consultant_type),
    startsOn: isoDate(row.starts_on),
    endsOn: isoDateOrNull(row.ends_on),
    equityPercent: asNumber(row.equity_percent),
    notes: row.notes,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function toEquity(row: EquityRow): ConsultantEquity {
  return {
    consultantId: row.consultant_id,
    consultantName: row.consultant_name,
    consultantType: ConsultantTypeSchema.parse(row.consultant_type),
    contractStartsOn: isoDate(row.contract_starts_on),
    contractEndsOn: isoDateOrNull(row.contract_ends_on),
    equityPercent: asNumber(row.equity_percent),
    rangeFrom: isoDate(row.range_from),
    rangeTo: isoDate(row.range_to),
    bookSubscriptions: asCents(row.book_subscriptions),
    revenueCents: asCents(row.revenue_cents),
    aiCostCents: asCents(row.ai_cost_cents),
    plaidCostCents: asCents(row.plaid_cost_cents),
    paddleFeeCents: asCents(row.paddle_fee_cents),
    hostingCostCents: asCents(row.hosting_cost_cents),
    totalCostCents: asCents(row.total_cost_cents),
    profitCents: asCents(row.profit_cents),
    equityOwedCents: asCents(row.equity_owed_cents),
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function stripPrefix(message: string, prefix: string): string {
  return message.startsWith(prefix)
    ? message.slice(prefix.length).trim()
    : message;
}

function rethrowMapped(error: unknown): never {
  const message = errorMessage(error);
  if (message.startsWith('CONTRACT_OVERLAP:')) {
    throw new ConsultantRepositoryError(
      'CONTRACT_OVERLAP',
      stripPrefix(message, 'CONTRACT_OVERLAP:'),
    );
  }
  if (message.startsWith('INVALID_CONSULTANT:')) {
    throw new ConsultantRepositoryError(
      'INVALID_CONSULTANT',
      stripPrefix(message, 'INVALID_CONSULTANT:'),
    );
  }
  if (message.includes('Consultant not found')) {
    throw new ConsultantRepositoryError('NOT_FOUND', 'Consultant not found');
  }
  if (message.includes('p_from and p_to are required')) {
    throw new ConsultantRepositoryError(
      'INVALID_CONSULTANT',
      'from and to are required and from must be on or before to',
    );
  }
  throw error;
}

export class ConsultantRepository extends BaseRepository<Consultant> {
  /**
   * Every contract, newest start first within a name. Empty when the caller
   * is no longer staff.
   */
  async list(staffUserId: string): Promise<Consultant[]> {
    // row-security-ignore: staff route; caller is requireAdminKey -> requireAuth -> requireStaff and fn_staff_list_consultants embeds EXISTS (SELECT 1 FROM users staff WHERE staff.id = p_staff_user_id AND staff.is_staff)
    const rows = await this.sqlClient<ConsultantRow[]>`
      SELECT * FROM fn_staff_list_consultants(${staffUserId}::uuid)
    `;
    return rows.map(toConsultant);
  }

  /**
   * A new contract. Same-name, same-type open windows are closed the date
   * before `startsOn`. Concurrent creates serialize on an advisory lock
   * and the table's exclusion constraint. Null when the caller is no
   * longer staff.
   */
  async create(
    staffUserId: string,
    input: CreateConsultant,
  ): Promise<Consultant | null> {
    const endsOn = input.endsOn ?? null;
    const notes = input.notes ?? null;
    try {
      // row-security-ignore: staff route; caller is requireAdminKey -> requireAuth -> requireStaff and fn_staff_add_consultant returns no row unless EXISTS (SELECT 1 FROM users staff WHERE staff.id = p_staff_user_id AND staff.is_staff)
      const [row] = await this.sqlClient<ConsultantRow[]>`
        SELECT * FROM fn_staff_add_consultant(
          ${staffUserId}::uuid,
          ${input.name}::text,
          ${input.consultantType}::text,
          ${input.startsOn}::date,
          ${endsOn}::date,
          ${input.equityPercent}::numeric,
          ${notes}::text
        )
      `;
      return row ? toConsultant(row) : null;
    } catch (error) {
      rethrowMapped(error);
    }
  }

  /**
   * Profit and equity owed on this contract's book for `[from, to]`. Null
   * when the caller is no longer staff or the id is unknown - the route
   * cannot tell the two apart.
   */
  async equity(
    staffUserId: string,
    consultantId: string,
    rangeFrom: string,
    rangeTo: string,
  ): Promise<ConsultantEquity | null> {
    try {
      // row-security-ignore: staff route; caller is requireAdminKey -> requireAuth -> requireStaff and fn_staff_consultant_equity returns no row unless EXISTS (SELECT 1 FROM users staff WHERE staff.id = p_staff_user_id AND staff.is_staff)
      const [row] = await this.sqlClient<EquityRow[]>`
        SELECT * FROM fn_staff_consultant_equity(
          ${staffUserId}::uuid,
          ${consultantId}::uuid,
          ${rangeFrom}::date,
          ${rangeTo}::date
        )
      `;
      return row ? toEquity(row) : null;
    } catch (error) {
      rethrowMapped(error);
    }
  }
}

export function createConsultantRepository(
  options?: RepositoryOptions,
): ConsultantRepository {
  return new ConsultantRepository(options);
}
