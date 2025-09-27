import { z } from 'zod';

// Base schedule schema (for backups - no ID)
export const ScheduleBaseSchema = z.object({
  amt: z.number(),
  rep: z.boolean().default(false), // is repeating
  weekly: z.boolean().default(false), // weekly vs monthly
  evy: z.number().optional(), // interval every X weeks/months
  on: z.date().or(z.string().transform(val => new Date(val))).optional(), // one-time date
  dts: z.array(z.number()).optional(), // monthly dates (1-31, 32=last)
  beg: z.date().or(z.string().transform(val => new Date(val))).optional(), // start date
  hasEnd: z.boolean().default(false),
  end: z.date().or(z.string().transform(val => new Date(val))).optional(), // end date
  dys: z.array(z.number()).optional(), // week days (0-6)
});

// Runtime schedule schema (includes ID)
export const ScheduleSchema = ScheduleBaseSchema.extend({
  id: z.string(),
});

// Schedule creation schema (for API)
export const CreateScheduleSchema = ScheduleBaseSchema;

// Schedule update schema (for API)
export const UpdateScheduleSchema = ScheduleBaseSchema.partial();

// Type exports
export type ScheduleBase = z.infer<typeof ScheduleBaseSchema>;
export type Schedule = z.infer<typeof ScheduleSchema>;
export type CreateSchedule = z.infer<typeof CreateScheduleSchema>;
export type UpdateSchedule = z.infer<typeof UpdateScheduleSchema>;