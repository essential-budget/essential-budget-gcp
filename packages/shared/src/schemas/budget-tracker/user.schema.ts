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
  in: z.date().or(z.string().transform(val => new Date(val))).optional(), // last login date/time
  up: z.date().or(z.string().transform(val => new Date(val))).optional(), // sign up date/time
  x: z.boolean().optional(), // indicates soft delete
  ddt: z.date().or(z.string().transform(val => new Date(val))).optional(), // Deletion date (for soft deletes)
  emlPref: z.object({
    optOut: z.boolean().optional(), // opt out of all emails
    svcUpdates: z.boolean().optional(), // opt out of service updates
    features: z.boolean().optional(), // opt out of feature announcements
  }).optional(), // email preferences
  subscription: z.object({
    status: z.enum(['free', 'premium']),
    source: z.enum(['stripe', 'google_play', 'app_store']).optional(),
    expiresAt: z.date().or(z.string().transform(val => new Date(val))).optional(),
    stripeCustomerId: z.string().optional(),
    stripeSubscriptionId: z.string().optional(),
  }).optional(),
  aiPreferences: z.object({
    aiEnabled: z.boolean().optional(),
    provider: z.enum(['openai', 'gemini']),
    reasoningLevel: z.enum(['minimal', 'low', 'medium', 'high']),
    useIntegratedAI: z.boolean().optional(), // Premium users' preference for integrated AI vs copy prompt
  }).optional(),
});

// Runtime user schema (includes ID)
export const UserSchema = UserBaseSchema.extend({
  id: z.string(), // firestore document id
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