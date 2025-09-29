/**
 * useKeywords Hook
 *
 * Hook for managing intelligence keywords CRUD operations.
 */

import { useCallback } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  fetchKeywords,
  createKeyword,
  updateKeyword,
  deleteKeyword,
  testKeywords,
} from '../services/api';
import type { IntelligenceKeyword } from '../types';

interface UseKeywordsOptions {
  type?: 'brand' | 'market' | 'competitor' | 'engagement';
  platform?: string;
  isActive?: boolean;
}

export function useKeywords(options: UseKeywordsOptions = {}) {
  const queryClient = useQueryClient();

  // Fetch keywords
  const {
    data: keywords,
    isLoading,
    error,
    refetch,
  } = useQuery<IntelligenceKeyword[]>({
    queryKey: ['keywords', options],
    queryFn: () => fetchKeywords(options),
    staleTime: 5 * 60 * 1000, // 5 minutes
  });

  // Create keyword mutation
  const createMutation = useMutation({
    mutationFn: createKeyword,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['keywords'] });
    },
  });

  // Update keyword mutation
  const updateMutation = useMutation({
    mutationFn: ({ id, ...updates }: { id: string } & Partial<IntelligenceKeyword>) =>
      updateKeyword(id, updates),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['keywords'] });
    },
  });

  // Delete keyword mutation
  const deleteMutation = useMutation({
    mutationFn: deleteKeyword,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['keywords'] });
    },
  });

  // Test keywords mutation
  const testMutation = useMutation({
    mutationFn: ({ text, keywords }: { text: string; keywords?: string[] }) =>
      testKeywords(text, keywords),
  });

  // Bulk import keywords
  const bulkImport = useCallback(async (csvContent: string) => {
    const lines = csvContent.split('\n');
    const headers = lines[0].split(',').map(h => h.trim());

    const keywords: Omit<IntelligenceKeyword, 'id' | 'createdAt' | 'updatedAt'>[] = [];

    for (let i = 1; i < lines.length; i++) {
      const values = lines[i].split(',').map(v => v.trim());
      if (values.length < headers.length) continue;

      const keywordData: Record<string, unknown> = {};
      headers.forEach((header, index) => {
        const value = values[index];
        if (header === 'platforms' && value) {
          keywordData[header] = value.split(';').map(p => p.trim());
        } else if (header === 'exactMatch' || header === 'isActive') {
          keywordData[header] = value.toLowerCase() === 'true';
        } else if (header === 'priority') {
          keywordData[header] = value as 'high' | 'medium' | 'low';
        } else if (header === 'type') {
          keywordData[header] = value as 'brand' | 'market' | 'competitor' | 'engagement';
        } else {
          keywordData[header] = value;
        }
      });

      keywords.push(keywordData as Omit<IntelligenceKeyword, 'id' | 'createdAt' | 'updatedAt'>);
    }

    // Create all keywords
    const promises = keywords.map(keyword => createKeyword(keyword));
    await Promise.all(promises);

    // Refresh the list
    queryClient.invalidateQueries({ queryKey: ['keywords'] });

    return keywords.length;
  }, [queryClient]);

  // Toggle keyword active status
  const toggleActive = useCallback(async (id: string, currentStatus: boolean) => {
    return updateMutation.mutateAsync({
      id,
      isActive: !currentStatus,
    });
  }, [updateMutation]);

  // Get keyword statistics
  const getStatistics = useCallback(() => {
    if (!keywords) return null;

    const stats = {
      total: keywords.length,
      active: keywords.filter((k: IntelligenceKeyword) => k.isActive).length,
      byType: {
        brand: keywords.filter((k: IntelligenceKeyword) => k.type === 'brand').length,
        market: keywords.filter((k: IntelligenceKeyword) => k.type === 'market').length,
        competitor: keywords.filter((k: IntelligenceKeyword) => k.type === 'competitor').length,
        engagement: keywords.filter((k: IntelligenceKeyword) => k.type === 'engagement').length,
      },
      byPriority: {
        high: keywords.filter((k: IntelligenceKeyword) => k.priority === 'high').length,
        medium: keywords.filter((k: IntelligenceKeyword) => k.priority === 'medium').length,
        low: keywords.filter((k: IntelligenceKeyword) => k.priority === 'low').length,
      },
      recentMatches: keywords.filter((k: IntelligenceKeyword) => k.lastMatched &&
        new Date(k.lastMatched).getTime() > Date.now() - 24 * 60 * 60 * 1000
      ).length,
    };

    return stats;
  }, [keywords]);

  return {
    keywords: keywords || [],
    isLoading,
    error,
    refetch,
    createKeyword: createMutation.mutateAsync,
    updateKeyword: updateMutation.mutateAsync,
    deleteKeyword: deleteMutation.mutateAsync,
    testKeywords: testMutation.mutateAsync,
    bulkImport,
    toggleActive,
    getStatistics,
    isCreating: createMutation.isPending,
    isUpdating: updateMutation.isPending,
    isDeleting: deleteMutation.isPending,
    isTesting: testMutation.isPending,
    testResults: testMutation.data,
  };
}