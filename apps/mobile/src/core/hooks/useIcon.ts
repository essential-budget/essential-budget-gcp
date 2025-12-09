/**
 * useIcon - React hook for icon resolution
 *
 * Uses IconService singleton and re-renders when icons change.
 */

import { useState, useEffect, useCallback } from 'react';
import { IconService, type ResolvedIcon } from '@/core/services/IconService';

/**
 * Hook to resolve an icon by key
 * Re-renders when icon set changes
 */
export function useIcon(key: string | undefined): ResolvedIcon | null {
  const [, forceUpdate] = useState(0);

  useEffect(() => {
    // Subscribe to icon changes to trigger re-render
    return IconService.subscribe(() => {
      forceUpdate((n) => n + 1);
    });
  }, []);

  if (!key) return null;
  return IconService.resolveIcon(key);
}

/**
 * Hook to get custom SVG for an icon
 * Returns null if no custom icon exists
 */
export function useCustomSvg(key: string | undefined): string | null {
  const [, forceUpdate] = useState(0);

  useEffect(() => {
    return IconService.subscribe(() => {
      forceUpdate((n) => n + 1);
    });
  }, []);

  if (!key) return null;
  return IconService.getCustomSvg(key);
}

/**
 * Hook to check if icons are loading
 */
export function useIconLoading(): boolean {
  const [loading, setLoading] = useState(IconService.isLoading());

  useEffect(() => {
    return IconService.subscribe(() => {
      setLoading(IconService.isLoading());
    });
  }, []);

  return loading;
}

/**
 * Hook to get the current icon set ID
 */
export function useIconSetId(): string | null {
  const [iconSetId, setIconSetId] = useState(IconService.getIconSetId());

  useEffect(() => {
    return IconService.subscribe(() => {
      setIconSetId(IconService.getIconSetId());
    });
  }, []);

  return iconSetId;
}

/**
 * Hook to get icon service utilities
 */
export function useIconService() {
  const [, forceUpdate] = useState(0);

  useEffect(() => {
    return IconService.subscribe(() => {
      forceUpdate((n) => n + 1);
    });
  }, []);

  const resolveIcon = useCallback((key: string) => {
    return IconService.resolveIcon(key);
  }, []);

  const getCustomSvg = useCallback((key: string) => {
    return IconService.getCustomSvg(key);
  }, []);

  const hasCustomIcon = useCallback((key: string) => {
    return IconService.hasCustomIcon(key);
  }, []);

  const refresh = useCallback(() => {
    return IconService.refresh();
  }, []);

  return {
    iconSetId: IconService.getIconSetId(),
    loading: IconService.isLoading(),
    resolveIcon,
    getCustomSvg,
    hasCustomIcon,
    refresh,
  };
}
