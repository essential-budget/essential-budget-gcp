import { z } from 'zod';

/**
 * User Schema - Matches User interface from budget-tracker.ts
 */

// Base user schema (for backups - no ID)
export const UserBaseSchema = z.object({
  eml: z.string().email().optional(), // email address
  nm: z.string().optional(), // display name
  prv: z.string().optional(), // firebase auth provider
  loc: z.string().optional(), // user's selected locale (en-US by default)
  in: z
    .date()
    .or(z.string().transform((val) => new Date(val)))
    .optional(), // last login date/time
  up: z
    .date()
    .or(z.string().transform((val) => new Date(val)))
    .optional(), // sign up date/time
  ddt: z
    .date()
    .or(z.string().transform((val) => new Date(val)))
    .optional(), // Deletion date (for soft deletes)
  signup_country: z.string().length(2).optional(), // ISO 3166-1 alpha-2 country code where user signed up
  signup_ip_address: z.string().optional(), // IP address at signup time
  attested_us_resident: z.boolean().optional(), // Whether user explicitly attested to being a US resident
});

// Runtime user schema (includes ID)
export const UserSchema = UserBaseSchema.extend({
  id: z.string(), // document id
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
