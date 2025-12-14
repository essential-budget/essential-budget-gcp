import { z } from 'zod';

/**
 * User Schema - Matches User interface from budget-tracker.ts
 */

/**
 * Username validation schema
 * - 3-30 characters
 * - Alphanumeric with hyphens
 * - Must start and end with alphanumeric
 */
export const UsernameSchema = z
  .string()
  .min(3, 'Username must be at least 3 characters')
  .max(30, 'Username must be at most 30 characters')
  .regex(
    /^[a-zA-Z0-9]([a-zA-Z0-9-]{1,28}[a-zA-Z0-9])?$/,
    'Username must be alphanumeric with hyphens, and start/end with a letter or number',
  );

/**
 * Bio validation schema
 * - 0-500 characters
 * - Optional
 */
export const BioSchema = z
  .string()
  .max(500, 'Bio must be at most 500 characters')
  .optional()
  .nullable();

// Base user schema (for backups - no ID)
export const UserBaseSchema = z.object({
  eml: z.string().email().optional(), // email address
  nm: z.string().optional(), // display name
  un: UsernameSchema.optional().nullable(), // public username for attribution
  bio: BioSchema, // public bio/description
  avatar: z.string().url().optional().nullable(), // custom avatar URL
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

// Profile update schema (for profile editing - username and bio only)
export const UpdateProfileSchema = z.object({
  un: UsernameSchema.optional(),
  bio: BioSchema,
});

// Type exports
export type Bio = z.infer<typeof BioSchema>;
export type UserBase = z.infer<typeof UserBaseSchema>;
export type User = z.infer<typeof UserSchema>;
export type CreateUser = z.infer<typeof CreateUserSchema>;
export type UpdateUser = z.infer<typeof UpdateUserSchema>;
export type UpdateProfile = z.infer<typeof UpdateProfileSchema>;
