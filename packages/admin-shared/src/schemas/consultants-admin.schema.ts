import { z } from 'zod';

/**
 * Staff-only shapes for `/api/admin/support/consultants` (consultant
 * contracts and the equity statement the operator can export).
 *
 * Wire names are camelCase; the backend repository maps the snake_case
 * `consultants` row and `admin_consultant_equity` columns. Money on the
 * wire is integer cents. `equityPercent` is percent of profit (5 = 5%).
 * Dates are calendar `YYYY-MM-DD`. `consultantType` is the role
 * (`social_media`, and later values added to `CONSULTANT_TYPES` plus the
 * `consultants.consultant_type` CHECK).
 *
 * One person over time is several rows: a later higher percent is a new
 * row with a new `startsOn`. The add function closes any open contract for
 * the same name and type on the date before the new start so the books do
 * not overlap. The same name may hold two types at once.
 */

/** Longest consultant name, in characters. */
export const CONSULTANT_NAME_MAX = 120;

/** Longest notes field, in characters. */
export const CONSULTANT_NOTES_MAX = 2000;

/** A calendar date as `YYYY-MM-DD`. */
export const IsoDateSchema = z.iso.date();

export type IsoDate = z.infer<typeof IsoDateSchema>;

const consultantName = z.string().trim().min(1).max(CONSULTANT_NAME_MAX);
const consultantNotes = z.string().trim().max(CONSULTANT_NOTES_MAX);
const equityPercent = z.number().gt(0).max(100);

/** Inclusive calendar-date span for an equity statement. */
export const CONSULTANT_EQUITY_RANGE_MAX_DAYS = 731;

/**
 * Consultant roles. Add a value here and in the
 * `consultants.consultant_type` CHECK in the same change.
 */
export const CONSULTANT_TYPES = ['social_media'] as const;

export type ConsultantType = (typeof CONSULTANT_TYPES)[number];

export const ConsultantTypeSchema = z.enum(CONSULTANT_TYPES);

/** Operator-facing labels for `consultantType`. */
export const CONSULTANT_TYPE_LABELS = {
  social_media: 'Social Media',
} as const satisfies Record<ConsultantType, string>;

export const CONSULTANT_TYPE_OPTIONS: ReadonlyArray<{
  value: ConsultantType;
  label: string;
}> = CONSULTANT_TYPES.map((value) => ({
  value,
  label: CONSULTANT_TYPE_LABELS[value],
}));

export function consultantTypeLabel(type: ConsultantType): string {
  return CONSULTANT_TYPE_LABELS[type];
}

/** One `consultants` row as the staff API returns it. */
export const ConsultantSchema = z.object({
  id: z.uuid(),
  name: consultantName,
  consultantType: ConsultantTypeSchema,
  startsOn: IsoDateSchema,
  endsOn: IsoDateSchema.nullable(),
  equityPercent,
  notes: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type Consultant = z.infer<typeof ConsultantSchema>;

/**
 * `POST /api/admin/support/consultants` body. `endsOn` omitted or null is an
 * open contract. Strict: ids and timestamps are the server's.
 */
export const CreateConsultantSchema = z
  .strictObject({
    name: consultantName,
    consultantType: ConsultantTypeSchema,
    startsOn: IsoDateSchema,
    endsOn: IsoDateSchema.nullable().optional(),
    equityPercent,
    notes: consultantNotes.nullable().optional(),
  })
  .refine((body) => !body.endsOn || body.endsOn >= body.startsOn, {
    message: 'endsOn must be on or after startsOn',
    path: ['endsOn'],
  });

export type CreateConsultant = z.infer<typeof CreateConsultantSchema>;

/** `GET /api/admin/support/consultants` response. */
export const ConsultantListSchema = z.object({
  consultants: z.array(ConsultantSchema),
});

export type ConsultantList = z.infer<typeof ConsultantListSchema>;

/** `POST /api/admin/support/consultants` response. */
export const ConsultantResponseSchema = z.object({
  consultant: ConsultantSchema,
});

export type ConsultantResponse = z.infer<typeof ConsultantResponseSchema>;

/**
 * `GET /api/admin/support/consultants/:id/equity` query. The contract window
 * decides who is in the book; this range decides which money of that book
 * to include.
 */
export const ConsultantEquityQuerySchema = z
  .strictObject({
    from: IsoDateSchema,
    to: IsoDateSchema,
  })
  .refine((query) => query.from <= query.to, {
    message: 'from must be on or before to',
    path: ['to'],
  })
  .refine(
    (query) => {
      const from = Date.parse(`${query.from}T00:00:00.000Z`);
      const to = Date.parse(`${query.to}T00:00:00.000Z`);
      const inclusiveDays = Math.round((to - from) / 86_400_000) + 1;
      return inclusiveDays <= CONSULTANT_EQUITY_RANGE_MAX_DAYS;
    },
    {
      message: `range must be ${CONSULTANT_EQUITY_RANGE_MAX_DAYS} calendar dates or fewer`,
      path: ['to'],
    },
  );

export type ConsultantEquityQuery = z.infer<typeof ConsultantEquityQuerySchema>;

const cents = z.number().int();

/** One equity statement row (`admin_consultant_equity`). */
export const ConsultantEquitySchema = z.object({
  consultantId: z.uuid(),
  consultantName: consultantName,
  consultantType: ConsultantTypeSchema,
  contractStartsOn: IsoDateSchema,
  contractEndsOn: IsoDateSchema.nullable(),
  equityPercent,
  rangeFrom: IsoDateSchema,
  rangeTo: IsoDateSchema,
  bookSubscriptions: z.number().int().nonnegative(),
  revenueCents: cents,
  aiCostCents: cents,
  plaidCostCents: cents,
  paddleFeeCents: cents,
  hostingCostCents: cents,
  totalCostCents: cents,
  profitCents: cents,
  equityOwedCents: cents,
});

export type ConsultantEquity = z.infer<typeof ConsultantEquitySchema>;

/** `GET /api/admin/support/consultants/:id/equity` response. */
export const ConsultantEquityResponseSchema = z.object({
  equity: ConsultantEquitySchema,
});

export type ConsultantEquityResponse = z.infer<
  typeof ConsultantEquityResponseSchema
>;
