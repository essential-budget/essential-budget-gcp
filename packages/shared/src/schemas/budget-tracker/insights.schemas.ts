/**
 * Insights Schemas
 *
 * Zod schemas for structured financial insights
 */

import { z } from 'zod';

/**
 * Schema for a single categorized insight
 */
export const InsightItemSchema = z.object({
  text: z.string().min(10, 'Insight must be at least 10 characters'),
  severity: z.enum(['info', 'success', 'warning', 'danger']).optional(),
});

export type InsightItem = z.infer<typeof InsightItemSchema>;

/**
 * Schema for structured insights response from AI
 */
export const StructuredInsightsSchema = z.object({
  summary: z.string().min(20, 'Summary must be at least 20 characters'),
  strengths: z.array(InsightItemSchema).min(1, 'Must have at least 1 strength').max(5, 'Maximum 5 strengths'),
  concerns: z.array(InsightItemSchema).max(5, 'Maximum 5 concerns'),
  considerations: z.array(InsightItemSchema).min(1, 'Must have at least 1 consideration').max(5, 'Maximum 5 considerations'),
});

export type StructuredInsights = z.infer<typeof StructuredInsightsSchema>;

/**
 * Legacy schema for backward compatibility
 */
export const LegacyInsightsSchema = z.array(z.string());

export type LegacyInsights = z.infer<typeof LegacyInsightsSchema>;
