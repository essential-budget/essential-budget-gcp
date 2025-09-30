/**
 * Market Intelligence API Service
 *
 * Handles all API calls to the market intelligence backend endpoints.
 * Provides typed interfaces for all request/response data.
 */

import { authenticatedFetch } from '@utils/api';
import type {
  MarketIntelligence,
  IntelligenceAnalysis,
  IntelligenceSource,
  BrandMention,
  IntelligenceKeyword,
} from '../types';

// Use full URL to backend instead of relying on Vite proxy
const BACKEND_URL = import.meta.env.VITE_API_URL || 'http://localhost:3000';
const API_BASE = `${BACKEND_URL}/api/admin/market-intelligence`;

interface PaginationParams {
  page?: number;
  limit?: number;
}

interface TimeRangeParams {
  timeRange?: '24h' | '7d' | '30d' | '90d';
}

interface ExportParams {
  format: 'csv' | 'json' | 'report';
  timeRange?: string;
  includeAnalysis?: boolean;
  includeBrandMentions?: boolean;
  includeCompetitors?: boolean;
}

/**
 * Fetch market intelligence analysis data
 */
export async function fetchAnalysis(params: TimeRangeParams): Promise<IntelligenceAnalysis> {
  const searchParams = new URLSearchParams();
  if (params.timeRange) searchParams.append('timeRange', params.timeRange);

  const response = await authenticatedFetch(`${API_BASE}/analysis?${searchParams}`);
  if (!response.ok) throw new Error('Failed to fetch analysis');
  return response.json();
}

/**
 * Get detailed source content by IDs for drilldown
 */
export async function fetchSourceDetails(
  sourceIds: string[],
  includeAnalysis = true
): Promise<{ sources: MarketIntelligence[]; count: number }> {
  const response = await authenticatedFetch(`${API_BASE}/sources/details`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sourceIds, includeAnalysis }),
  });
  if (!response.ok) throw new Error('Failed to fetch source details');
  return response.json();
}

/**
 * Get sources mentioning a specific pain point
 */
export async function fetchPainPointSources(
  painPoint: string,
  params: TimeRangeParams & PaginationParams
): Promise<{
  painPoint: string;
  sources: MarketIntelligence[];
  pagination: {
    page: number;
    limit: number;
    totalCount: number;
    totalPages: number;
  };
}> {
  const searchParams = new URLSearchParams();
  if (params.timeRange) searchParams.append('timeRange', params.timeRange);
  if (params.page) searchParams.append('page', params.page.toString());
  if (params.limit) searchParams.append('limit', params.limit.toString());

  const response = await authenticatedFetch(
    `${API_BASE}/pain-points/${encodeURIComponent(painPoint)}/sources?${searchParams}`
  );
  if (!response.ok) throw new Error('Failed to fetch pain point sources');
  return response.json();
}

/**
 * Get sources requesting a specific feature
 */
export async function fetchFeatureSources(
  feature: string,
  params: TimeRangeParams & PaginationParams
): Promise<{
  featureRequest: string;
  sources: MarketIntelligence[];
  pagination: {
    page: number;
    limit: number;
    totalCount: number;
    totalPages: number;
  };
}> {
  const searchParams = new URLSearchParams();
  if (params.timeRange) searchParams.append('timeRange', params.timeRange);
  if (params.page) searchParams.append('page', params.page.toString());
  if (params.limit) searchParams.append('limit', params.limit.toString());

  const response = await authenticatedFetch(
    `${API_BASE}/features/${encodeURIComponent(feature)}/sources?${searchParams}`
  );
  if (!response.ok) throw new Error('Failed to fetch feature sources');
  return response.json();
}

/**
 * Get sources mentioning a specific competitor
 */
export async function fetchCompetitorSources(
  competitor: string,
  params: TimeRangeParams & PaginationParams & { sentimentFilter?: number }
): Promise<{
  competitor: string;
  sources: MarketIntelligence[];
  sentimentStats: {
    average: number;
    positive: number;
    negative: number;
    neutral: number;
  };
  pagination: {
    page: number;
    limit: number;
    totalCount: number;
    totalPages: number;
  };
}> {
  const searchParams = new URLSearchParams();
  if (params.timeRange) searchParams.append('timeRange', params.timeRange);
  if (params.page) searchParams.append('page', params.page.toString());
  if (params.limit) searchParams.append('limit', params.limit.toString());
  if (params.sentimentFilter) searchParams.append('sentimentFilter', params.sentimentFilter.toString());

  const response = await authenticatedFetch(
    `${API_BASE}/competitors/${encodeURIComponent(competitor)}/sources?${searchParams}`
  );
  if (!response.ok) throw new Error('Failed to fetch competitor sources');
  return response.json();
}

/**
 * Get brand mentions requiring review
 */
export async function fetchBrandMentions(params: {
  urgency?: 'low' | 'medium' | 'high' | 'urgent';
} & PaginationParams): Promise<{
  mentions: BrandMention[];
  pagination: {
    page: number;
    limit: number;
    totalCount: number;
    totalPages: number;
  };
}> {
  const searchParams = new URLSearchParams();
  if (params.urgency) searchParams.append('urgency', params.urgency);
  if (params.page) searchParams.append('page', params.page.toString());
  if (params.limit) searchParams.append('limit', params.limit.toString());

  const response = await authenticatedFetch(`${API_BASE}/brand-mentions?${searchParams}`);
  if (!response.ok) throw new Error('Failed to fetch brand mentions');
  return response.json();
}

/**
 * Update brand mention response
 */
export async function updateBrandMentionResponse(
  id: string,
  data: {
    responseDraft?: string;
    markAsPosted?: boolean;
    responseUrl?: string;
  }
): Promise<{ success: boolean; mention: BrandMention }> {
  const response = await authenticatedFetch(`${API_BASE}/brand-mentions/${id}/response`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (!response.ok) throw new Error('Failed to update brand mention response');
  return response.json();
}

/**
 * Fetch all keywords
 */
export async function fetchKeywords(params?: {
  type?: 'brand' | 'market' | 'competitor' | 'engagement';
  platform?: string;
  isActive?: boolean;
}): Promise<IntelligenceKeyword[]> {
  const searchParams = new URLSearchParams();
  if (params?.type) searchParams.append('type', params.type);
  if (params?.platform) searchParams.append('platform', params.platform);
  if (params?.isActive !== undefined) searchParams.append('isActive', params.isActive.toString());

  const response = await authenticatedFetch(`${API_BASE}/keywords?${searchParams}`);
  if (!response.ok) throw new Error('Failed to fetch keywords');
  return response.json();
}

/**
 * Create a new keyword
 */
export async function createKeyword(keyword: Omit<IntelligenceKeyword, 'id' | 'createdAt' | 'updatedAt'>): Promise<IntelligenceKeyword> {
  const response = await authenticatedFetch(`${API_BASE}/keywords`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(keyword),
  });
  if (!response.ok) throw new Error('Failed to create keyword');
  return response.json();
}

/**
 * Update a keyword
 */
export async function updateKeyword(
  id: string,
  updates: Partial<IntelligenceKeyword>
): Promise<IntelligenceKeyword> {
  const response = await authenticatedFetch(`${API_BASE}/keywords/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(updates),
  });
  if (!response.ok) throw new Error('Failed to update keyword');
  return response.json();
}

/**
 * Delete a keyword
 */
export async function deleteKeyword(id: string): Promise<{ success: boolean }> {
  const response = await authenticatedFetch(`${API_BASE}/keywords/${id}`, {
    method: 'DELETE',
  });
  if (!response.ok) throw new Error('Failed to delete keyword');
  return response.json();
}

/**
 * Test keywords against sample text
 */
export async function testKeywords(
  text: string,
  keywords?: string[]
): Promise<{
  matches: Array<{
    keyword: string;
    type: string;
    positions: number[];
    context: string[];
  }>;
}> {
  const response = await authenticatedFetch(`${API_BASE}/keywords/test`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, keywords }),
  });
  if (!response.ok) throw new Error('Failed to test keywords');
  return response.json();
}

/**
 * Export data in various formats
 */
export async function exportData(params: ExportParams): Promise<Blob> {
  const searchParams = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined) searchParams.append(key, value.toString());
  });

  const response = await authenticatedFetch(`${API_BASE}/export/${params.format}?${searchParams}`);
  if (!response.ok) throw new Error('Failed to export data');
  return response.blob();
}

/**
 * Get all intelligence sources
 */
export async function fetchSources(): Promise<IntelligenceSource[]> {
  const response = await authenticatedFetch(`${API_BASE}/sources`);
  if (!response.ok) throw new Error('Failed to fetch sources');
  const data = await response.json();
  return data.sources || data;
}

/**
 * Trigger manual collection (fire-and-forget)
 * Returns immediately with runId - actual work happens in background
 */
export async function triggerCollection(): Promise<{ message: string; runId: string }> {
  const response = await authenticatedFetch(`${API_BASE}/manual-collection`, {
    method: 'POST',
  });
  if (!response.ok) throw new Error('Failed to trigger collection');
  return response.json();
}