/**
 * Type definitions for AI Usage Repository
 */

// Database row types
export interface AIUsageRow {
  id: string;
  user_id: string;
  endpoint: string;
  model: string;
  reasoning_level: number | null;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  response_time_ms: number;
  prompt_cost_cents: number;
  completion_cost_cents: number;
  total_cost_cents: number;
  request_id: string | null;
  error: string | null;
  metadata: unknown | null;
  created_at: Date;
}

export interface AIUsageStatsRow {
  total_requests: string;
  total_tokens: string;
  total_cost_cents: string;
}

export interface AIUsageMonthlyRow {
  total_tokens: string | null;
  prompt_tokens: string | null;
  completion_tokens: string | null;
  total_requests: string | null;
  total_cost_cents: string | null;
  prompt_cost_cents: string | null;
  completion_cost_cents: string | null;
  text_cost_cents: string | null;
  image_cost_cents: string | null;
  image_count: string | null;
  last_request_at: Date | null;
}

export interface AIUsageByEndpointRow {
  endpoint: string;
  requests: string;
  tokens: string;
  cost_cents: string;
}

export interface AIUsageByModelRow {
  model: string;
  requests: string;
  tokens: string;
  cost_cents: string;
}
