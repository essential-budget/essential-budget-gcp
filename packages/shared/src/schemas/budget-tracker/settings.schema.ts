import { z } from 'zod';

/**
 * Settings Schema - Matches Settings and LocalSettings interfaces from budget-tracker.ts
 */

// PlannerHeaderType enum
export const PlannerHeaderTypeSchema = z
  .enum(['0', '1', '2', '3', '4', '5'])
  .transform((val) => parseInt(val));

// LocalSettings schema
export const LocalSettingsSchema = z.object({
  offline: z.boolean(),
});

// Settings schema
export const SettingsSchema = z.object({
  /** same as the user id */
  /** must be nullable so we can path updates, but saveSettings ensures an id is assigned */
  id: z.string().optional(),
  /** last selected budget id */
  bgt: z.string().optional(),
  /** planner tab - header type */
  plnHd: z.number().optional(), // PlannerHeaderType
  /** planner calendar - max events per day (null = show all) */
  maxEvtDay: z.number().nullable().optional(),
  /** timezone - IANA timezone string (e.g., 'America/Los_Angeles', 'UTC') */
  tz: z.string().optional(),
  /** AI budget creation enabled (default true) */
  aiEnabled: z.boolean().optional(),
  /** AI reasoning level (default 'low') */
  aiReasoningLevel: z.enum(['minimal', 'low', 'medium', 'high']).optional(),
  /** Use integrated AI vs copy prompt (premium feature, default true) */
  useIntegratedAI: z.boolean().optional(),
  /** Whether user has consented to AI-enhanced offer detection (don't ask again) */
  dontAskAiOffers: z.boolean().optional(),
  /** Whether user has completed the welcome modal */
  welcomeComplete: z.boolean().optional(),
  /** Hide the Offers/Picks tab (premium feature) */
  hideOffers: z.boolean().optional(),
});

// Type exports
export type LocalSettings = z.infer<typeof LocalSettingsSchema>;
export type Settings = z.infer<typeof SettingsSchema>;
