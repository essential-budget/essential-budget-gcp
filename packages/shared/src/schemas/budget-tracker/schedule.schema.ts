import { z } from 'zod';

/**
 * Schedule Schema - Matches Schedule interface from budget-tracker.ts
 */

// Base schedule schema (for backups - no ID)
export const ScheduleBaseSchema = z.object({
  amt: z
    .number()
    .int('Amount must be an integer (stored in minor units, e.g., cents)')
    .nonnegative('Amount must be zero or positive'),
  /** Repeats */
  rep: z.boolean().optional(),
  /** Weekly (false means monthly) */
  weekly: z.boolean().optional(),
  /** The weekly or monthly interval when sch = M or W */
  evy: z
    .number()
    .int('Frequency interval must be an integer')
    .min(1, 'Frequency interval must be at least 1')
    .max(99, 'Frequency interval cannot exceed 99')
    .optional(),
  /** The date of a one-time occurrence */
  on: z
    .date()
    .or(z.string().transform((val) => new Date(val)))
    .optional(),
  /** Monthly On Dates ("monthly on the 1st and the 15th") */
  dts: z
    .array(
      z
        .number()
        .int('Date must be an integer')
        .min(1, 'Date must be between 1 and 32 (32 = last day)')
        .max(32, 'Date must be between 1 and 32 (32 = last day)'),
    )
    .min(1, 'At least one date must be selected for monthly schedules')
    .max(
      32,
      'Maximum 32 values allowed (1-31 for specific days, 32 for last day)',
    )
    .optional()
    .refine(
      (dates) => !dates || dates.length === new Set(dates).size,
      'Duplicate dates are not allowed',
    ),
  /** Start Date */
  beg: z
    .date()
    .or(z.string().transform((val) => new Date(val)))
    .optional(),
  /** Has End */
  hasEnd: z.boolean().optional(),
  /** End Date */
  end: z
    .date()
    .or(z.string().transform((val) => new Date(val)))
    .optional(),
  /** Weekdays 1=Sunday (1, 2, ...) */
  dys: z
    .array(
      z
        .number()
        .int('Day must be an integer')
        .min(1, 'Day must be between 1 (Sunday) and 7 (Saturday)')
        .max(7, 'Day must be between 1 (Sunday) and 7 (Saturday)'),
    )
    .min(1, 'At least one day must be selected for weekly schedules')
    .max(7, 'Maximum 7 days in a week')
    .optional()
    .refine(
      (days) => !days || days.length === new Set(days).size,
      'Duplicate days are not allowed',
    ),
  /** For date controls - not for saving */
  onDate: z
    .date()
    .or(z.string().transform((val) => new Date(val)))
    .optional(),
  begDate: z
    .date()
    .or(z.string().transform((val) => new Date(val)))
    .optional(),
  endDate: z
    .date()
    .or(z.string().transform((val) => new Date(val)))
    .optional(),
  /** Starting position for display - events show as startPos + calculated_position - 1 */
  startPos: z
    .number()
    .int('Starting position must be an integer')
    .min(1, 'Starting position must be at least 1')
    .optional(),
});

// Runtime schedule schema (includes ID and position arrays)
export const ScheduleSchema = ScheduleBaseSchema.extend({
  id: z.uuid(),
  // Schedule-level resolved positions (positions of events that have been resolved)
  res: z.array(z.number()).optional(),
  // Schedule-level deleted positions (positions of events that have been deleted)
  del: z.array(z.number()).optional(),
});

// Schedule creation schema (for API)
export const CreateScheduleSchema = ScheduleBaseSchema;

// Schedule update schema (for API)
export const UpdateScheduleSchema = ScheduleBaseSchema.partial();

// Schedule schema for flow updates - includes optional id, res, del
// Used when updating flows with schedules that may be existing (have id) or new (no id)
export const ScheduleForFlowUpdateSchema = ScheduleBaseSchema.extend({
  id: z.string().optional(),
  res: z.array(z.number()).optional(),
  del: z.array(z.number()).optional(),
});

// Type exports
export type ScheduleBase = z.infer<typeof ScheduleBaseSchema>;
export type Schedule = z.infer<typeof ScheduleSchema>;
export type CreateSchedule = z.infer<typeof CreateScheduleSchema>;
export type UpdateSchedule = z.infer<typeof UpdateScheduleSchema>;
export type ScheduleForFlowUpdate = z.infer<typeof ScheduleForFlowUpdateSchema>;

/** Flow-qualified name of {@link Schedule}: a schedule owned by a Flow. */
export type FlowSchedule = Schedule;
