import { z } from 'zod';

/**
 * User Schema - Matches User interface from budget-tracker.ts
 */

/**
 * Username validation schema
 * - 3-30 characters
 * - Alphanumeric with hyphens only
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
 * Reserved username patterns that are not available for registration.
 * These are blocked to prevent brand impersonation.
 */
const RESERVED_USERNAME_PATTERNS = [
  // Usernames allow hyphens, so the separator class must cover them too or
  // essential-budget / eb-app would slip past the brand block.
  /essential[-_]?budget/i, // EssentialBudget, Essential_Budget, essential-budget
  /eb[-_]?app/i, // EBAPP, EB_APP, eb-app
];

const RESERVED_USERNAME_EXACT = ['eb', 'official'];

/**
 * Check if a username is reserved (not available for registration)
 * Returns true if the username is reserved
 */
export function isReservedUsername(username: string): boolean {
  const lower = username.toLowerCase();

  // Check exact matches
  if (RESERVED_USERNAME_EXACT.includes(lower)) {
    return true;
  }

  // Check patterns (contains)
  return RESERVED_USERNAME_PATTERNS.some((pattern) => pattern.test(username));
}

// Base user schema (for backups - no ID)
export const UserBaseSchema = z.object({
  eml: z.string().email().optional(), // email address
  un: UsernameSchema.optional().nullable(), // public username for attribution
  prv: z.string().optional(), // firebase auth provider
  loc: z.string().optional(), // user's selected locale (en-US by default)
  vis: z.boolean().optional(), // profile visibility (false = the profile page 404s for others and community grids drop the by-line)
  visBudgets: z.boolean().optional(), // public budgets visibility on profile page
  visThemes: z.boolean().optional(), // themes visibility on profile page
  visIconSets: z.boolean().optional(), // icon sets visibility on profile page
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
  ugc: z.boolean().optional(), // Whether the user accepted the community-content disclaimer
  beta: z.array(z.string()).optional(), // Beta feature flags enabled for this user
});

// Runtime user schema (includes ID)
export const UserSchema = UserBaseSchema.extend({
  id: z.string(), // document id
});

// User creation schema (for API)
export const CreateUserSchema = UserBaseSchema;

// User update schema (for API)
export const UpdateUserSchema = UserBaseSchema.partial();

// Profile update schema (for profile editing - username and visibility)
export const UpdateProfileSchema = z.object({
  un: UsernameSchema.optional(),
  vis: z.boolean().optional(), // profile visibility (false = the profile page 404s for others and community grids drop the by-line)
  visBudgets: z.boolean().optional(), // public budgets visibility on profile
  visThemes: z.boolean().optional(), // themes visibility on profile
  visIconSets: z.boolean().optional(), // icon sets visibility on profile
});

// Type exports
export type UserBase = z.infer<typeof UserBaseSchema>;
export type User = z.infer<typeof UserSchema>;
export type CreateUser = z.infer<typeof CreateUserSchema>;
export type UpdateUser = z.infer<typeof UpdateUserSchema>;
export type UpdateProfile = z.infer<typeof UpdateProfileSchema>;
