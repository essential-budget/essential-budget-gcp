import { z } from 'zod';

/**
 * Home dashboard "Recent" cards.
 *
 * Receipts, shopping lists, and recipes are budget-scoped, but the home grids
 * show the most-recent items aggregated across EVERY budget the user can access.
 * The server does that aggregation (one request per card) so the client never
 * fans out one request per budget. Each item carries its `budgetId` so the card
 * can deep-link to the item's budget-scoped detail route without a separate
 * lookup, which keeps the cards independent of each other and of the budget list.
 */
export const RecentHomeItemSchema = z.object({
  /** Entity id (receipt / shopping list / recipe). */
  id: z.string(),
  /** Budget the item belongs to (for the deep-link to its detail route). */
  budgetId: z.string(),
  /** Budget name, so a card row can show which budget the item is from. */
  budgetName: z.string(),
  /** Display label: merchant / list name / recipe title. */
  label: z.string(),
});
export type RecentHomeItem = z.infer<typeof RecentHomeItemSchema>;

export const RecentHomeItemsResponseSchema = z.object({
  items: z.array(RecentHomeItemSchema),
});
export type RecentHomeItemsResponse = z.infer<
  typeof RecentHomeItemsResponseSchema
>;
