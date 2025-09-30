/**
 * useMarketIntelligence Hook
 *
 * Main hook for Market Intelligence dashboard functionality.
 * Handles data fetching, caching, and state management.
 */

import { useCallback, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  fetchAnalysis,
  fetchSources,
  triggerCollection as triggerCollectionAPI,
  exportData,
} from '../services/api';
import type { IntelligenceAnalysis, IntelligenceSource, ExportOptions } from '../types';

interface UseMarketIntelligenceOptions {
  timeRange?: '24h' | '7d' | '30d' | '90d';
}

export function useMarketIntelligence(options: UseMarketIntelligenceOptions = {}) {
  const { timeRange = '7d' } = options;
  const queryClient = useQueryClient();
  const [isCollecting, setIsCollecting] = useState(false);

  // Fetch analysis data
  const {
    data: analysis,
    isLoading: isLoadingAnalysis,
    error: analysisError,
    refetch: refetchAnalysis,
  } = useQuery<IntelligenceAnalysis>({
    queryKey: ['market-intelligence', 'analysis', timeRange],
    queryFn: () => fetchAnalysis({ timeRange }),
    staleTime: 5 * 60 * 1000, // 5 minutes
    gcTime: 30 * 60 * 1000, // 30 minutes (was cacheTime in v4)
  });

  // Fetch sources
  const {
    data: sources,
    isLoading: isLoadingSources,
    error: sourcesError,
  } = useQuery<IntelligenceSource[]>({
    queryKey: ['market-intelligence', 'sources'],
    queryFn: fetchSources,
    staleTime: 10 * 60 * 1000, // 10 minutes
  });

  // Fire-and-forget collection trigger
  const triggerCollection = useCallback(async () => {
    setIsCollecting(true);
    try {
      await triggerCollectionAPI();
    } catch (error) {
      console.error('Failed to trigger collection:', error);
      throw error;
    } finally {
      setIsCollecting(false);
    }
  }, []);

  // Export data
  const handleExport = useCallback(async (options: ExportOptions) => {
    try {
      const blob = await exportData({
        format: options.format,
        timeRange,
        ...options.filters,
      });

      // Create download link
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `market-intelligence-${options.format}-${new Date().toISOString()}.${options.format}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.URL.revokeObjectURL(url);
    } catch (error) {
      console.error('Export failed:', error);
      throw error;
    }
  }, [timeRange]);

  // Combined loading state
  const isLoading = isLoadingAnalysis || isLoadingSources;

  // Combined error
  const error = analysisError || sourcesError;

  // Manual refresh function
  const refresh = useCallback(() => {
    refetchAnalysis();
    queryClient.invalidateQueries({ queryKey: ['market-intelligence', 'sources'] });
  }, [refetchAnalysis, queryClient]);

  return {
    analysis,
    sources,
    isLoading,
    error,
    triggerCollection,
    isCollecting,
    exportData: handleExport,
    refetch: refresh,
  };
}