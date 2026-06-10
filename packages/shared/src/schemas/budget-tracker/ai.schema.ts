import { z } from 'zod';

/**
 * AI Integration Schema - Matches AI-related interfaces from budget-tracker.ts
 */

// AISessionMode enum
export const AISessionModeSchema = z.enum([
  'transaction_matching',
  'bulk_resolve',
  'budget_creation',
  'general',
]);

// AIMessage schema
export const AIMessageSchema = z.object({
  role: z.enum(['user', 'assistant', 'system']),
  content: z.string(),
  timestamp: z.date().or(z.string().transform((val) => new Date(val))),
  cost: z.number().optional(),
  metadata: z
    .object({
      model: z.string().optional(),
      promptTokens: z.number().optional(),
      completionTokens: z.number().optional(),
      totalTokens: z.number().optional(),
      itemsMatched: z.number().optional(), // For transaction matching
      itemsResolved: z.number().optional(), // For bulk operations
    })
    .optional(),
});

// AISession schema
export const AISessionSchema = z.object({
  id: z.string(),
  uid: z.string(), // user id
  bid: z.string(), // budget id
  provider: z.enum(['openai', 'gemini']),
  reasoningLevel: z.enum(['minimal', 'low', 'medium', 'high']),
  startedAt: z.date().or(z.string().transform((val) => new Date(val))),
  endedAt: z
    .date()
    .or(z.string().transform((val) => new Date(val)))
    .optional(),
  messages: z.array(AIMessageSchema),
  totalCost: z.number(),
  mode: AISessionModeSchema.optional(),
});

// Type exports
export type AISessionMode = z.infer<typeof AISessionModeSchema>;
export type AIMessage = z.infer<typeof AIMessageSchema>;
export type AISession = z.infer<typeof AISessionSchema>;
