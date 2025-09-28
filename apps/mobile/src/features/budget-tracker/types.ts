/**
 * Budget Tracker Types
 * Re-exported from shared package for backward compatibility
 */

// Import everything from shared and re-export
export * from '@my-eb-app/shared';

// Migration note: Convert Firestore Timestamp to Date when reading from Firestore
// Use DateUtils.toDateAtNoonUTC() for all date-only operations