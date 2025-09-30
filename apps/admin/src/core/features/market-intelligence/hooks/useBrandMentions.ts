/**
 * useBrandMentions Hook
 *
 * Hook for managing brand mentions review queue.
 */

import { useCallback } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  fetchBrandMentions,
  updateBrandMentionResponse,
} from '../services/api';
import type { BrandMention } from '../types';

interface UseBrandMentionsOptions {
  urgency?: 'low' | 'medium' | 'high' | 'urgent';
  page?: number;
  limit?: number;
}

export function useBrandMentions(options: UseBrandMentionsOptions = {}) {
  const { urgency, page = 1, limit = 20 } = options;
  const queryClient = useQueryClient();

  // Fetch brand mentions
  const {
    data,
    isLoading,
    error,
    refetch,
  } = useQuery({
    queryKey: ['brand-mentions', { urgency, page, limit }],
    queryFn: () => fetchBrandMentions({ urgency, page, limit }),
    placeholderData: (previousData) => previousData, // replacement for keepPreviousData in v5
  });

  // Update response mutation
  const updateResponseMutation = useMutation({
    mutationFn: ({ id, ...data }: { id: string; responseDraft?: string; markAsPosted?: boolean; responseUrl?: string }) =>
      updateBrandMentionResponse(id, data),
    onSuccess: (_, variables) => {
      // Update the cache with the new data
      queryClient.invalidateQueries({ queryKey: ['brand-mentions'] });

      // Optionally update specific item in cache
      if (data?.mentions) {
        const updatedMentions = data.mentions.map((mention: BrandMention) =>
          mention.id === variables.id
            ? { ...mention, responseStatus: variables.markAsPosted ? 'responded' : 'reviewed' }
            : mention
        );

        queryClient.setQueryData(
          ['brand-mentions', { urgency, page, limit }],
          (old) => {
            if (!old) return old;
            return {
              ...old,
              mentions: updatedMentions,
            };
          }
        );
      }
    },
  });

  // Mark as reviewed
  const markAsReviewed = useCallback((id: string, internalNotes?: string) => {
    return updateResponseMutation.mutateAsync({
      id,
      responseDraft: internalNotes,
      markAsPosted: false,
    });
  }, [updateResponseMutation]);

  // Mark as responded
  const markAsResponded = useCallback((id: string, responseUrl: string) => {
    return updateResponseMutation.mutateAsync({
      id,
      responseUrl,
      markAsPosted: true,
    });
  }, [updateResponseMutation]);

  // Copy response template
  const copyResponseTemplate = useCallback((text: string) => {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(text).then(() => {
        // Could trigger a toast notification here
        console.log('Response copied to clipboard');
      });
    } else {
      // Fallback for older browsers
      const textArea = document.createElement('textarea');
      textArea.value = text;
      document.body.appendChild(textArea);
      textArea.select();
      document.execCommand('copy');
      document.body.removeChild(textArea);
    }
  }, []);

  return {
    mentions: data?.mentions || [],
    pagination: data?.pagination,
    isLoading,
    error,
    refetch,
    markAsReviewed,
    markAsResponded,
    copyResponseTemplate,
    isUpdating: updateResponseMutation.isPending,
  };
}