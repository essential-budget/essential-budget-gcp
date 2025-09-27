import { z } from 'zod';

// Base user schema (for backups - no ID)
export const UserBaseSchema = z.object({
  eml: z.string().email().optional(),
  nm: z.string().optional(),
  phn: z.string().optional(),
  pic: z.string().url().optional(),
  subId: z.string().optional(),
  subSts: z.enum(['incomplete', 'incomplete_expired', 'trialing', 'active', 'past_due', 'canceled', 'unpaid']).optional(),
  subEnd: z.date().or(z.string().transform(val => new Date(val))).optional(),
  pmtFail: z.boolean().optional(),
  trlEnd: z.date().or(z.string().transform(val => new Date(val))).optional(),
  geo: z.object({
    lat: z.number(),
    lon: z.number(),
  }).optional(),
  demoMode: z.boolean().optional(),
});

// Runtime user schema (includes ID)
export const UserSchema = UserBaseSchema.extend({
  id: z.string(),
});

// User creation schema (for API)
export const CreateUserSchema = UserBaseSchema;

// User update schema (for API)
export const UpdateUserSchema = UserBaseSchema.partial();

// Type exports
export type UserBase = z.infer<typeof UserBaseSchema>;
export type User = z.infer<typeof UserSchema>;
export type CreateUser = z.infer<typeof CreateUserSchema>;
export type UpdateUser = z.infer<typeof UpdateUserSchema>;