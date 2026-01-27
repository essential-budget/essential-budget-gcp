import { z } from 'zod';

// ============================================================================
// ENUMS
// ============================================================================

/**
 * How the credit pack was acquired
 */
export const CreditPackSourceEnum = z.enum([
  'purchase',              // Normal Paddle purchase
  'premium_signup_bonus',  // 100 free credits for new premium subscribers
  'promotion',             // Marketing promotion
  'refund_adjustment',     // Adjustment after partial refund
]);
export type CreditPackSource = z.infer<typeof CreditPackSourceEnum>;

/**
 * Reason for credit revocation
 */
export const CreditRevokeReasonEnum = z.enum([
  'refund',
  'subscription_canceled',
  'account_deleted',
  'expired',
]);
export type CreditRevokeReason = z.infer<typeof CreditRevokeReasonEnum>;

// ============================================================================
// CREDIT PACK SCHEMAS
// ============================================================================

/**
 * Credit pack as returned from the API
 * Uses abbreviated field names per project conventions
 */
export const CreditPackSchema = z.object({
  id: z.string().uuid(),
  creditsPurchased: z.number().int().positive(),
  creditsRemaining: z.number().int().min(0),
  priceId: z.string(),
  amtPaid: z.number(),                       // Amount paid in dollars
  currency: z.string().length(3),            // ISO 4217 currency code
  txnId: z.string(),                         // Paddle transaction ID
  src: CreditPackSourceEnum,                 // Source of the pack
  purchasedAt: z.string().datetime(),
  expiresAt: z.string().datetime(),
  revokedAt: z.string().datetime().nullable(),
  revokeReason: CreditRevokeReasonEnum.nullable(),
});
export type CreditPack = z.infer<typeof CreditPackSchema>;

/**
 * User's aggregated credit balance
 */
export const CreditBalanceSchema = z.object({
  total: z.number().int().min(0),            // Total available credits
  activePacks: z.number().int().min(0),      // Number of packs with remaining credits
  nextExp: z.string().datetime().nullable(), // Next expiration date
  packs: z.array(CreditPackSchema),          // All active packs (for detail view)
});
export type CreditBalance = z.infer<typeof CreditBalanceSchema>;

// ============================================================================
// PRICE TIER SCHEMAS
// ============================================================================

/**
 * Credit price tier for frontend display
 */
export const CreditPriceTierSchema = z.object({
  priceId: z.string(),                       // Paddle price ID
  credits: z.number().int().positive(),      // Number of credits in this tier
  price: z.number().positive(),              // Price in dollars
  priceFmt: z.string(),                      // Formatted price (e.g., "$12.99")
  pricePerCredit: z.number().positive(),     // Price per credit for comparison
  discount: z.number().int().min(0).max(100), // Discount percentage (0 = no discount)
});
export type CreditPriceTier = z.infer<typeof CreditPriceTierSchema>;

/**
 * Response from GET /api/credits/prices
 */
export const CreditPriceTiersResponseSchema = z.object({
  tiers: z.array(CreditPriceTierSchema),
});
export type CreditPriceTiersResponse = z.infer<typeof CreditPriceTiersResponseSchema>;

// ============================================================================
// API REQUEST SCHEMAS
// ============================================================================

/**
 * Request to consume credits (POST /api/credits/consume)
 */
export const ConsumeCreditsRequestSchema = z.object({
  amt: z.number().int().positive().max(100), // Amount to consume (max 100 per request)
  reason: z.string().min(1).max(200),        // Reason for consumption
  iconSetId: z.string().uuid().optional(),   // Associated icon set
  iconKey: z.string().max(50).optional(),    // Associated icon key
});
export type ConsumeCreditsRequest = z.infer<typeof ConsumeCreditsRequestSchema>;

/**
 * Response from POST /api/credits/consume
 */
export const ConsumeCreditsResponseSchema = z.object({
  success: z.boolean(),
  remaining: z.number().int().min(0),        // Credits remaining after consumption
});
export type ConsumeCreditsResponse = z.infer<typeof ConsumeCreditsResponseSchema>;

/**
 * Response from GET /api/credits/can-purchase/:credits
 */
export const CanPurchaseResponseSchema = z.object({
  allowed: z.boolean(),
  reason: z.string().optional(),             // Reason if not allowed
});
export type CanPurchaseResponse = z.infer<typeof CanPurchaseResponseSchema>;

// ============================================================================
// CONSTANTS
// ============================================================================

/**
 * Credit system constants
 */
export const CREDIT_CONSTANTS = {
  MAX_BALANCE: 10_000,                       // Maximum credits a user can hold
  EXPIRATION_DAYS: 90,                       // Days until credits expire
  PREMIUM_SIGNUP_BONUS: 100,                 // Credits granted on premium signup
  LOW_BALANCE_WARNING: 10,                   // Show warning when balance <= this
  EXPIRING_SOON_DAYS: 7,                     // Show warning when expiring within this many days
} as const;

/**
 * Price tier configuration
 * Maps Paddle price IDs to credit amounts
 * Note: Actual price IDs come from environment variables
 */
export const CREDIT_TIERS = [
  { credits: 100, price: 12.99, discount: 0 },
  { credits: 250, price: 29.25, discount: 10 },
  { credits: 500, price: 55.25, discount: 15 },
  { credits: 1000, price: 104.00, discount: 20 },
] as const;
