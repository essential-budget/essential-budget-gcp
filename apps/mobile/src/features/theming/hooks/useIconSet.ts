/**
 * useIconSet - Hook for loading and managing a single icon set with its icons
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import { IconSetApiService } from '@/services/api/entities/IconSetApiService';
import type {
  IconSetWithIcons,
  EffectiveIcon,
  UpdateIconSet,
  CreateIcon,
} from '@my-eb-app/shared/schemas/budget-tracker';

interface UseIconSetResult {
  iconSet: IconSetWithIcons | null;
  icons: EffectiveIcon[];
  loading: boolean;
  error: string | null;
  isDirty: boolean;
  save: () => Promise<void>;
  refresh: () => Promise<void>;
  updateName: (name: string) => void;
  updateDescription: (description: string) => void;
  updateIconStyle: (iconStyle: string) => void;
  updateIconDescription: (iconKey: string, description: string) => void;
  addIcon: (icon: CreateIcon) => Promise<void>;
  deleteIcon: (iconKey: string) => Promise<void>;
  overrideIcon: (iconKey: string, data: Partial<EffectiveIcon>) => Promise<void>;
  hideIcon: (iconKey: string) => Promise<void>;
  unhideIcon: (iconKey: string) => Promise<void>;
}

export function useIconSet(iconSetId: string | null): UseIconSetResult {
  const [iconSet, setIconSet] = useState<IconSetWithIcons | null>(null);
  const [icons, setIcons] = useState<EffectiveIcon[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isDirty, setIsDirty] = useState(false);

  // Pending updates
  const [pendingUpdates, setPendingUpdates] = useState<UpdateIconSet>({});

  const iconSetApiRef = useRef(IconSetApiService.getInstance());

  const fetchIconSet = useCallback(async () => {
    if (!iconSetId) {
      setIconSet(null);
      setIcons([]);
      setLoading(false);
      return;
    }

    try {
      setLoading(true);
      setError(null);

      const response = await iconSetApiRef.current.get(iconSetId);
      setIconSet(response.iconSet);
      setIcons(response.icons);
      setPendingUpdates({});
      setIsDirty(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch icon set');
      setIconSet(null);
      setIcons([]);
    } finally {
      setLoading(false);
    }
  }, [iconSetId]);

  const save = useCallback(async () => {
    if (!iconSetId || Object.keys(pendingUpdates).length === 0) return;

    try {
      await iconSetApiRef.current.update(iconSetId, pendingUpdates);
      await fetchIconSet();
    } catch (err) {
      console.error('Error saving icon set:', err);
      throw err;
    }
  }, [iconSetId, pendingUpdates, fetchIconSet]);

  const updateName = useCallback((name: string) => {
    setPendingUpdates((prev) => ({ ...prev, nm: name }));
    setIsDirty(true);
  }, []);

  const updateDescription = useCallback((description: string) => {
    setPendingUpdates((prev) => ({ ...prev, desc: description }));
    setIsDirty(true);
  }, []);

  const updateIconStyle = useCallback((iconStyle: string) => {
    setPendingUpdates((prev) => ({ ...prev, icnStyle: iconStyle }));
    setIsDirty(true);
  }, []);

  const updateIconDescription = useCallback(
    (iconKey: string, description: string) => {
      setIcons((prev) =>
        prev.map((icon) => (icon.key === iconKey ? { ...icon, desc: description } : icon)),
      );
      setIsDirty(true);
    },
    [],
  );

  const addIcon = useCallback(
    async (icon: CreateIcon) => {
      if (!iconSetId) return;

      const response = await iconSetApiRef.current.addIcon(iconSetId, icon);
      setIcons((prev) => [
        ...prev,
        {
          key: response.icon.key,
          nm: response.icon.nm,
          desc: response.icon.desc,
          svg: response.icon.svg || null,
          src: null,
          sts: response.icon.svg ? 'generated' : 'pending',
          sort: response.icon.sort,
          isOvr: false,
          isAdd: true,
          baseId: null,
          ovrId: null,
        },
      ]);
    },
    [iconSetId],
  );

  const deleteIcon = useCallback(
    async (iconKey: string) => {
      if (!iconSetId) return;

      await iconSetApiRef.current.deleteIcon(iconSetId, iconKey);
      setIcons((prev) => prev.filter((icon) => icon.key !== iconKey));
    },
    [iconSetId],
  );

  const overrideIcon = useCallback(
    async (iconKey: string, data: Partial<EffectiveIcon>) => {
      if (!iconSetId) return;

      await iconSetApiRef.current.overrideIcon(iconSetId, iconKey, {
        nm: data.nm,
        desc: data.desc,
        svg: data.svg || undefined,
        sort: data.sort ?? undefined,
      });

      setIcons((prev) =>
        prev.map((icon) =>
          icon.key === iconKey ? { ...icon, ...data, isOvr: true } : icon,
        ),
      );
    },
    [iconSetId],
  );

  const hideIcon = useCallback(
    async (iconKey: string) => {
      if (!iconSetId) return;

      await iconSetApiRef.current.hideIcon(iconSetId, iconKey);
      setIcons((prev) => prev.filter((icon) => icon.key !== iconKey));
    },
    [iconSetId],
  );

  const unhideIcon = useCallback(
    async (iconKey: string) => {
      if (!iconSetId) return;

      await iconSetApiRef.current.unhideIcon(iconSetId, iconKey);
      await fetchIconSet();
    },
    [iconSetId, fetchIconSet],
  );

  useEffect(() => {
    fetchIconSet();
  }, [fetchIconSet]);

  // Merge icon set with pending updates for display
  const mergedIconSet = iconSet
    ? {
        ...iconSet,
        nm: pendingUpdates.nm ?? iconSet.nm,
        desc: pendingUpdates.desc ?? iconSet.desc,
        icnStyle: pendingUpdates.icnStyle ?? iconSet.icnStyle,
      }
    : null;

  return {
    iconSet: mergedIconSet,
    icons,
    loading,
    error,
    isDirty,
    save,
    refresh: fetchIconSet,
    updateName,
    updateDescription,
    updateIconStyle,
    updateIconDescription,
    addIcon,
    deleteIcon,
    overrideIcon,
    hideIcon,
    unhideIcon,
  };
}
