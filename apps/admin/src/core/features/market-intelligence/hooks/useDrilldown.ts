/**
 * useDrilldown Hook
 *
 * Hook for handling drilldown navigation and data fetching.
 */

import { useState, useCallback, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  fetchSourceDetails,
  fetchPainPointSources,
  fetchFeatureSources,
  fetchCompetitorSources,
} from '../services/api';
import type { MarketIntelligence } from '../types';

interface UseDrilldownOptions {
  type?: 'pain_point' | 'feature_request' | 'competitor' | 'brand_mention';
  identifier?: string;
  sourceIds?: string[];
  timeRange?: '24h' | '7d' | '30d' | '90d';
  page?: number;
  limit?: number;
}

export function useDrilldown(options: UseDrilldownOptions) {
  const {
    type,
    identifier,
    sourceIds,
    timeRange = '30d',
    page = 1,
    limit = 20,
  } = options;

  const [expandedId, setExpandedId] = useState<string | null>(null);

  // Determine which API to call based on type
  const queryKey = type && identifier
    ? ['drilldown', type, identifier, { timeRange, page, limit }]
    : sourceIds
    ? ['drilldown', 'sources', sourceIds]
    : null;

  const queryFn = async () => {
    if (!type && sourceIds) {
      // Direct source IDs drilldown
      return fetchSourceDetails(sourceIds);
    }

    if (!type || !identifier) {
      throw new Error('Type and identifier required for drilldown');
    }

    switch (type) {
      case 'pain_point':
        return fetchPainPointSources(identifier, { timeRange, page, limit });

      case 'feature_request':
        return fetchFeatureSources(identifier, { timeRange, page, limit });

      case 'competitor':
        return fetchCompetitorSources(identifier, { timeRange, page, limit });

      case 'brand_mention':
        // For brand mentions, we might want to use source IDs directly
        if (sourceIds) {
          return fetchSourceDetails(sourceIds);
        }
        throw new Error('Source IDs required for brand mention drilldown');

      default:
        throw new Error(`Unknown drilldown type: ${type}`);
    }
  };

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: queryKey || ['empty'],
    queryFn,
    enabled: !!queryKey,
    placeholderData: (previousData) => previousData,
  });

  // Extract sources from different response formats
  const sources: MarketIntelligence[] = useMemo(() => data?.sources || [], [data]);
  interface APIResponseWithPagination {
    sources?: MarketIntelligence[];
    pagination?: {
      page: number;
      limit: number;
      total: number;
      pages: number;
    };
  }

  const pagination = (data as APIResponseWithPagination)?.pagination;

  // Toggle expanded state for a source
  const toggleExpanded = useCallback((sourceId: string) => {
    setExpandedId(prev => prev === sourceId ? null : sourceId);
  }, []);

  // Copy content to clipboard
  const copyContent = useCallback((text: string) => {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(text);
    } else {
      // Fallback
      const textArea = document.createElement('textarea');
      textArea.value = text;
      document.body.appendChild(textArea);
      textArea.select();
      document.execCommand('copy');
      document.body.removeChild(textArea);
    }
  }, []);

  // Export current view
  const exportCurrentView = useCallback(async () => {
    const csvContent = [
      // Headers
      ['Title', 'Author', 'Date', 'Platform', 'Sentiment', 'URL', 'Content Preview'].join(','),
      // Data rows
      ...sources.map(source => [
        `"${source.title || ''}"`,
        `"${source.author || ''}"`,
        new Date(source.publishedDate).toLocaleDateString(),
        source.contentType,
        source.aiSentiment || '',
        source.url || '',
        `"${(source.rawContent || '').substring(0, 200).replace(/"/g, '""')}"`,
      ].join(','))
    ].join('\n');

    // Create and download file
    const blob = new Blob([csvContent], { type: 'text/csv' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `drilldown-${type}-${new Date().toISOString()}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.URL.revokeObjectURL(url);
  }, [sources, type]);

  // Get statistics for current view
  const getStatistics = useCallback(() => {
    if (!sources.length) return null;

    const platforms = [...new Set(sources.map(s => s.contentType))];
    const dateRange = sources.reduce((acc, source) => {
      const date = new Date(source.publishedDate);
      if (!acc.min || date < acc.min) acc.min = date;
      if (!acc.max || date > acc.max) acc.max = date;
      return acc;
    }, { min: null as Date | null, max: null as Date | null });

    const avgSentiment = sources.reduce((sum, source) =>
      sum + (source.aiSentiment || 0), 0
    ) / sources.filter(s => s.aiSentiment).length;

    return {
      platforms,
      dateRange,
      avgSentiment: isNaN(avgSentiment) ? 0 : avgSentiment,
      totalSources: sources.length,
      processedCount: sources.filter(s => s.aiProcessed).length,
      brandMentions: sources.filter(s => s.isBrandMention).length,
    };
  }, [sources]);

  return {
    sources,
    pagination,
    isLoading,
    error,
    refetch,
    expandedId,
    toggleExpanded,
    copyContent,
    exportCurrentView,
    getStatistics,
    statistics: getStatistics(),
  };
}