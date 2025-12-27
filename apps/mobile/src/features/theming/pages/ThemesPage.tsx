/**
 * ThemesPage - Manage user themes
 *
 * Features:
 * - List user's themes and community themes
 * - Create new themes (manual or AI-assisted)
 * - Edit existing themes
 * - Copy community themes
 * - Visual theme cards for community browsing
 */

import React, { useState, useCallback, useEffect, useRef } from 'react';
import {
  IonContent,
  IonFooter,
  IonTabBar,
  IonTabButton,
  IonButton,
  IonIcon,
  IonLabel,
  IonList,
  IonItem,
} from '@ionic/react';
import { EBCheckbox } from '@/core/components/EBCheckbox';
import { useAppToast } from '@/core/hooks/useAppToast';
import { useNavigation } from '@/core/hooks/useNavigation';
import { refreshOutline, close, personOutline, peopleOutline } from 'ionicons/icons';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useTheme } from '@/core/contexts/ThemeContext';
import { ROUTES } from '@/core/features/app/Routes';
import { useAppHeaderConfig } from '@/core/components/AppHeader/AppHeaderContext';
import EmptyListMessage from '@/core/components/EmptyListMessage';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { useSearch } from '@/core/hooks/useSearch';
import { ThemeApiService } from '@/services/api/entities/ThemeApiService';
import { dataSyncSSE, type DataChangeEvent } from '@/services/DataSyncSSEService';
import { ThemeEditModal } from '../components/ThemeEditModal';
import { AIThemeCreationModal } from '../components/AIThemeCreationModal';
import ThemesToolbar from '../components/ThemesToolbar';
import ThemesGrid from '../components/ThemesGrid';
import ThemeMethodSelector, { type ThemeCreationMethod } from '../components/ThemeMethodSelector';
import ThemeDeleteConfirmDialog from '../components/ThemeDeleteConfirmDialog';
import { ThemeRestoreModal } from '../components/ThemeRestoreModal';
import { RevokeConfirmationModal } from '../components/RevokeConfirmationModal';
import { PublishConfirmationModal } from '../components/PublishConfirmationModal';
import { AILoadingModal } from '@/features/ai/transaction-analysis/components/AILoadingModal';
import type { LoadingStage } from '@/features/ai/transaction-analysis/components/AILoadingModal';
import UsageWarningModal, { type UsageData } from '@/core/components/UsageWarningModal';
import { ThemeBackupRestoreService } from '@/services/ThemeBackupRestoreService';
import { ApiUserRepository } from '@/core/features/user-account/repositories/ApiUserRepository';
import { useAuth } from '@/core/features/user-account/contexts/AuthContext';
import { UGCConsentInline } from '@/core/components/UGCConsentInline';
import { ugcConsentApi } from '@/services/api/entities/UGCConsentApiService';
import type { ThemeListItem, ThemeData } from '@my-eb-app/shared/schemas/budget-tracker';
import './ThemesPage.scss';

type ThemeSegment = 'my' | 'community';

type SortOption = 'all' | 'popular' | 'likes' | 'recent' | 'downloads' | 'bookmarked';

interface ThemesPageProps {
  initialSegment?: ThemeSegment;
}

const ThemesPage: React.FC<ThemesPageProps> = ({ initialSegment: _initialSegment = 'my' }) => {
  const { setConfig } = useAppHeaderConfig();
  const { budgets: appBudgets, budgetTrackerService } = useApp();
  const themeApi = ThemeApiService.getInstance();
  const { present: presentToast } = useAppToast();
  const { user } = useAuth();
  const userRepository = React.useMemo(() => new ApiUserRepository(), []);
  const { navigate, location } = useNavigation();
  const { applyCustomTheme, clearCustomTheme } = useTheme();

  // Derive segment from URL for proper history support (Ionic caches pages)
  const segment: ThemeSegment = location.pathname.includes('/community') ? 'community' : 'my';
  const [username, setUsername] = useState<string | null>(null);
  const [themes, setThemes] = useState<ThemeListItem[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedTheme, setSelectedTheme] = useState<ThemeListItem | null>(null);
  const [editingThemeId, setEditingThemeId] = useState<string | null>(null);
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [sortBy, setSortBy] = useState<SortOption>('all');
  const [totalCommunityCount, setTotalCommunityCount] = useState<number>(0);

  // Server-side search for community themes
  const [communitySearchQuery, setCommunitySearchQuery] = useState('');
  const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Method selector state
  const [showMethodSelector, setShowMethodSelector] = useState(false);

  // Restore modal state
  const [showRestoreModal, setShowRestoreModal] = useState(false);

  // Usage warning modal state
  const [showUsageWarning, setShowUsageWarning] = useState(false);
  const [usageData, setUsageData] = useState<UsageData | null>(null);
  const [checkingUsage, setCheckingUsage] = useState(false);

  // Revoke modal state
  const [showRevokeModal, setShowRevokeModal] = useState(false);

  // Publish modal state
  const [showPublishModal, setShowPublishModal] = useState(false);

  // AI creation modal state
  const [isAIModalOpen, setIsAIModalOpen] = useState(false);
  const [initialUseIntegratedAI, setInitialUseIntegratedAI] = useState<boolean | undefined>(undefined);

  // Manual creation modal state
  const [isManualModalOpen, setIsManualModalOpen] = useState(false);

  // AI Loading modal state
  const [aiLoading, setAiLoading] = useState(false);
  const [aiLoadingStage, setAiLoadingStage] = useState<LoadingStage>('analyzing');
  const [aiLoadingMessage, setAiLoadingMessage] = useState('');

  // Success modal state
  const [successInfo, setSuccessInfo] = useState<{ themeId: string; themeName: string } | null>(null);
  const [selectedBudgetIds, setSelectedBudgetIds] = useState<Set<string>>(new Set());
  const [applyingTheme, setApplyingTheme] = useState(false);

  // UGC consent state (for community content)
  // null = checking, true = consented, false = not consented
  const [hasUGCConsent, setHasUGCConsent] = useState<boolean | null>(null);

  // Grid settings state
  const [openGridSettings, setOpenGridSettings] = useState<(() => void) | null>(null);

  // Fetch themes based on segment
  const fetchThemes = useCallback(async (searchQuery?: string) => {
    setLoading(true);
    setError(null);

    try {
      let result: ThemeListItem[];

      switch (segment) {
        case 'my': {
          const myResponse = await themeApi.list();
          // Filter out published themes - they only appear in Community tab
          result = myResponse.themes.filter((theme) => !theme.pub);
          break;
        }
        case 'community': {
          // Backend returns totalCount (total public themes) efficiently
          // 'all' and 'bookmarked' use 'popular' as the actual sort
          const isBookmarkedFilter = sortBy === 'bookmarked';
          const effectiveSortBy = (sortBy === 'all' || sortBy === 'bookmarked') ? 'popular' : sortBy;
          const communityResponse = await themeApi.community({
            sortBy: effectiveSortBy,
            bookmarkedOnly: isBookmarkedFilter,
            search: searchQuery || undefined,
          });
          result = communityResponse.themes;
          setTotalCommunityCount(communityResponse.totalCount);
          break;
        }
        default:
          result = [];
      }

      setThemes(result);
    } catch (err) {
      console.error('Error fetching themes:', err);
      setError(err instanceof Error ? err.message : 'Failed to load themes');
      setThemes([]);
    } finally {
      setLoading(false);
    }
  }, [segment, sortBy, themeApi]);

  // Check UGC consent when on community segment (must happen before loading content)
  useEffect(() => {
    if (segment === 'community' && hasUGCConsent === null && user) {
      const checkConsent = async () => {
        try {
          const hasConsent = await ugcConsentApi.checkConsent();
          setHasUGCConsent(hasConsent);
        } catch (err) {
          console.error('Error checking UGC consent:', err);
          // Default to showing consent on error
          setHasUGCConsent(false);
        }
      };
      checkConsent();
    }
  }, [segment, hasUGCConsent, user]);

  // Load themes on mount and segment change
  // For community segment, only load after consent is confirmed
  useEffect(() => {
    // Skip loading community themes until consent is confirmed
    if (segment === 'community' && hasUGCConsent !== true) {
      return;
    }
    fetchThemes(segment === 'community' ? communitySearchQuery : undefined);
  }, [fetchThemes, segment, communitySearchQuery, hasUGCConsent]);

  // Fetch username for publish modal
  useEffect(() => {
    const fetchUsername = async () => {
      if (user) {
        try {
          await userRepository.setUser(user);
          const un = await userRepository.getUsername();
          setUsername(un);
        } catch (err) {
          console.error('Error fetching username:', err);
        }
      }
    };
    fetchUsername();
  }, [user, userRepository]);

  // Subscribe to SSE theme events for real-time sync
  // Use refs to access current state in SSE handler without causing re-subscriptions
  const themesRef = useRef(themes);
  const selectedThemeRef = useRef(selectedTheme);
  const segmentRef = useRef(segment);
  useEffect(() => {
    themesRef.current = themes;
    selectedThemeRef.current = selectedTheme;
    segmentRef.current = segment;
  }, [themes, selectedTheme, segment]);

  useEffect(() => {
    const handleThemeEvent = (event: DataChangeEvent) => {
      // Only handle theme events when on "my" tab (user's themes)
      if (segmentRef.current !== 'my') return;

      const themeEvent = event as DataChangeEvent & { entityId: string; data: ThemeListItem | null };

      switch (event.operation) {
        case 'created':
          // Add new theme to list if not already present
          if (themeEvent.data) {
            setThemes((prev) => {
              if (!prev) return [themeEvent.data!];
              // Check if already exists (optimistic update already added it)
              if (prev.some((t) => t.id === themeEvent.entityId)) return prev;
              return [themeEvent.data!, ...prev];
            });
          }
          break;

        case 'updated':
          // Update theme in list
          if (themeEvent.data) {
            setThemes((prev) =>
              prev?.map((theme) =>
                theme.id === themeEvent.entityId ? themeEvent.data! : theme,
              ) ?? null,
            );
            // Update selected theme if it was updated
            if (selectedThemeRef.current?.id === themeEvent.entityId) {
              setSelectedTheme(themeEvent.data);
            }
          }
          break;

        case 'deleted':
          // Remove theme from list
          setThemes((prev) =>
            prev?.filter((theme) => theme.id !== themeEvent.entityId) ?? null,
          );
          // Clear selection if deleted theme was selected
          if (selectedThemeRef.current?.id === themeEvent.entityId) {
            setSelectedTheme(null);
          }
          break;
      }
    };

    // Subscribe to theme events
    const unsubscribe = dataSyncSSE.subscribe('theme', handleThemeEvent);

    return () => {
      unsubscribe();
    };
  }, []);

  // Client-side search for "my" themes
  const { searchQuery: mySearchQuery, handleSearch: handleMySearch, itemsToDisplay: myItemsToDisplay, filteredCount: myFilteredCount } = useSearch({
    items: themes || [],
    searchFields: [{ field: 'nm' }, { field: 'desc' }],
  });

  // Server-side search handler for community themes (debounced)
  const handleCommunitySearch = useCallback((query: string) => {
    // Clear any pending debounce
    if (searchDebounceRef.current) {
      clearTimeout(searchDebounceRef.current);
    }

    // Debounce the search by 300ms
    searchDebounceRef.current = setTimeout(() => {
      setCommunitySearchQuery(query);
    }, 300);
  }, []);

  // Cleanup debounce on unmount
  useEffect(() => {
    return () => {
      if (searchDebounceRef.current) {
        clearTimeout(searchDebounceRef.current);
      }
    };
  }, []);

  // Determine which search to use based on segment
  const searchQuery = segment === 'community' ? communitySearchQuery : mySearchQuery;
  const handleSearch = segment === 'community' ? handleCommunitySearch : handleMySearch;
  const itemsToDisplay = segment === 'community' ? (themes || []) : myItemsToDisplay;
  const filteredCount = segment === 'community'
    ? (communitySearchQuery.trim() ? (themes?.length ?? 0) : 0)
    : myFilteredCount;

  // Handle segment change - navigate to new URL (useEffect will sync segment from route)
  const handleSegmentChange = useCallback((newSegment: ThemeSegment) => {
    // Clear selection when switching tabs - theme from other tab shouldn't remain selected
    setSelectedTheme(null);
    clearCustomTheme();
    const newPath = newSegment === 'community' ? ROUTES.THEMES_COMMUNITY : ROUTES.THEMES;
    navigate(newPath);
  }, [navigate, clearCustomTheme]);

  // Configure AppHeader with search and feature name
  useEffect(() => {
    const featureName = segment === 'community' ? 'Community Themes' : 'My Themes';
    setConfig({
      featureName,
      onSearch: handleSearch,
      searchQuery,
      filteredCount,
      contextName: selectedTheme?.nm,
    });
  }, [handleSearch, searchQuery, filteredCount, setConfig, selectedTheme, segment]);

  // Clear config on unmount
  useEffect(() => {
    return () => {
      setConfig({});
    };
  }, [setConfig]);

  // Handlers
  const handleRowClick = useCallback(async (theme: ThemeListItem | null) => {
    setSelectedTheme(theme);

    // Apply theme preview when selecting, clear when deselecting
    if (theme) {
      try {
        const response = await themeApi.get(theme.id);
        applyCustomTheme(theme.id, response.theme.data);
      } catch (err) {
        console.error('Error loading theme preview:', err);
        // Don't show toast - just silently fail the preview
      }
    } else {
      clearCustomTheme();
    }
  }, [themeApi, applyCustomTheme, clearCustomTheme]);

  const handleRowDoubleClick = useCallback((theme: ThemeListItem) => {
    setEditingThemeId(theme.id);
  }, []);

  // Show method selector
  const handleShowMethodSelector = useCallback(() => {
    setShowMethodSelector(true);
  }, []);

  // Handle method selection
  const handleMethodSelected = useCallback((method: ThemeCreationMethod) => {
    setShowMethodSelector(false);

    switch (method) {
      case 'manual':
        setIsManualModalOpen(true);
        break;
      case 'byoai':
        setInitialUseIntegratedAI(false);
        setIsAIModalOpen(true);
        break;
      case 'integrated-ai':
        setInitialUseIntegratedAI(true);
        setIsAIModalOpen(true);
        break;
    }
  }, []);

  const handleEdit = useCallback(() => {
    if (selectedTheme) {
      setEditingThemeId(selectedTheme.id);
    }
  }, [selectedTheme]);

  const handleEditModalClose = useCallback(() => {
    setEditingThemeId(null);
  }, []);

  const handleManualModalClose = useCallback(() => {
    setIsManualModalOpen(false);
  }, []);

  // Handle save with optimistic update and rollback on error
  const handleSave = useCallback(async (data: { nm: string; desc?: string; data: ThemeData }) => {
    const currentThemeId = editingThemeId;
    const wasManualModal = isManualModalOpen;

    // Clear modal state
    setEditingThemeId(null);
    setIsManualModalOpen(false);

    if (wasManualModal || !currentThemeId) {
      // Creating new theme - add to list on success
      try {
        const result = await themeApi.create({
          nm: data.nm,
          desc: data.desc,
          data: data.data,
          ai: false,
        });
        // Add new theme to list
        const newThemeListItem: ThemeListItem = {
          id: result.theme.id,
          nm: result.theme.nm,
          desc: result.theme.desc,
          ai: result.theme.ai,
          pub: result.theme.pub,
          likeCnt: result.theme.likeCnt,
          ver: result.theme.ver,
          crt: result.theme.crt,
          upd: result.theme.upd,
        };
        setThemes((prev) => prev ? [newThemeListItem, ...prev] : [newThemeListItem]);
      } catch (error) {
        console.error('Error creating theme:', error);
        presentToast({
          message: 'Failed to create theme',
          duration: 3000,
          color: 'danger',
        });
      }
    } else {
      // Updating existing - optimistic update with rollback
      const previousThemes = themes;
      const previousSelected = selectedTheme;

      // Optimistic update
      setThemes((prev) =>
        prev?.map((theme) =>
          theme.id === currentThemeId
            ? { ...theme, nm: data.nm, desc: data.desc }
            : theme,
        ) ?? null,
      );
      setSelectedTheme((prev) =>
        prev?.id === currentThemeId
          ? { ...prev, nm: data.nm, desc: data.desc }
          : prev,
      );

      try {
        await themeApi.update(currentThemeId, {
          nm: data.nm,
          desc: data.desc,
          data: data.data,
        });
        // Success - SSE will confirm (no action needed here)
      } catch (error) {
        console.error('Error updating theme:', error);
        // Revert optimistic update
        setThemes(previousThemes);
        setSelectedTheme(previousSelected);
        presentToast({
          message: 'Failed to update theme',
          duration: 3000,
          color: 'danger',
        });
      }
    }
  }, [editingThemeId, isManualModalOpen, themes, selectedTheme, themeApi, fetchThemes, presentToast]);

  const handleAIModalClose = useCallback(() => {
    setIsAIModalOpen(false);
    setInitialUseIntegratedAI(undefined);
  }, []);

  // AI loading state handler
  const handleAILoadingChange = useCallback((isLoading: boolean, stage?: string, message?: string) => {
    setAiLoading(isLoading);
    if (stage) setAiLoadingStage(stage as LoadingStage);
    if (message) setAiLoadingMessage(message);
  }, []);

  // AI success handler
  const handleAISuccess = useCallback((themeId: string, themeName: string) => {
    setSuccessInfo({ themeId, themeName });
    fetchThemes();
  }, [fetchThemes]);

  // Backup/restore handlers
  const handleBackup = useCallback(async () => {
    if (!selectedTheme) return;
    try {
      const response = await themeApi.get(selectedTheme.id);
      const backupService = new ThemeBackupRestoreService();
      // Pass source='community' for community downloads to include CC license
      await backupService.createBackup(
        response.theme,
        segment === 'community' ? { source: 'community' } : undefined
      );
      // Track download for community themes with optimistic update
      if (segment === 'community') {
        const themeId = selectedTheme.id;
        // Optimistic update - increment count immediately
        setThemes((prev) =>
          prev?.map((t) =>
            t.id === themeId ? { ...t, dlCnt: (t.dlCnt ?? 0) + 1 } : t,
          ) ?? null,
        );
        setSelectedTheme((prev) =>
          prev && prev.id === themeId
            ? { ...prev, dlCnt: (prev.dlCnt ?? 0) + 1 }
            : prev,
        );
        // Track on server (fire and forget)
        themeApi.trackDownload(themeId).catch(() => {
          // Silently ignore tracking errors - download itself succeeded
        });
      }
      presentToast({
        message: `Theme "${selectedTheme.nm}" downloaded`,
        duration: 2000,
        color: 'success',
      });
    } catch (err) {
      console.error('Error downloading theme:', err);
      presentToast({
        message: 'Failed to download theme',
        duration: 3000,
        color: 'danger',
      });
    }
  }, [selectedTheme, segment, themeApi, presentToast]);

  const handleRestore = useCallback(() => {
    setShowRestoreModal(true);
  }, []);

  const handleThemeRestored = useCallback(() => {
    fetchThemes();
  }, [fetchThemes]);

  // Delete handlers
  const handleDelete = useCallback(async () => {
    if (!selectedTheme) return;

    // Check usage before showing delete dialog
    setCheckingUsage(true);
    try {
      const usage = await themeApi.getUsage(selectedTheme.id);
      if (usage.totalBudgets > 0) {
        // Theme is in use - show usage warning modal
        setUsageData(usage);
        setShowUsageWarning(true);
      } else {
        // Theme is not in use - show regular delete dialog
        setIsDeleteDialogOpen(true);
      }
    } catch (err) {
      console.error('Error checking theme usage:', err);
      // Fall back to regular delete dialog on error
      setIsDeleteDialogOpen(true);
    } finally {
      setCheckingUsage(false);
    }
  }, [selectedTheme, themeApi]);

  const handleDeleteConfirm = useCallback(async () => {
    if (!selectedTheme) return;

    try {
      await themeApi.delete(selectedTheme.id);
      setIsDeleteDialogOpen(false);
      setSelectedTheme(null);
      presentToast({
        message: 'Theme deleted successfully',
        duration: 2000,
        color: 'success',
      });
      // Refresh themes list
      fetchThemes();
      // Refresh budgets to clear theme_id (backend nulls it on delete)
      // This triggers useBudgetTheme to clear the custom theme
      await budgetTrackerService.loadBudgets();
    } catch (err) {
      console.error('Error deleting theme:', err);
      presentToast({
        message: 'Failed to delete theme',
        duration: 2000,
        color: 'danger',
      });
    }
  }, [selectedTheme, themeApi, presentToast, fetchThemes, budgetTrackerService]);

  const handleForceDelete = useCallback(async () => {
    if (!selectedTheme) return;

    try {
      await themeApi.deleteForce(selectedTheme.id);
      setShowUsageWarning(false);
      setUsageData(null);
      setSelectedTheme(null);
      presentToast({
        message: 'Theme deleted successfully',
        duration: 2000,
        color: 'success',
      });
      // Refresh themes list
      fetchThemes();
      // Refresh budgets to clear theme_id
      await budgetTrackerService.loadBudgets();
    } catch (err) {
      console.error('Error force deleting theme:', err);
      presentToast({
        message: 'Failed to delete theme',
        duration: 3000,
        color: 'danger',
      });
    }
  }, [selectedTheme, themeApi, presentToast, fetchThemes, budgetTrackerService]);

  const handleDeleteCancel = useCallback(() => {
    setIsDeleteDialogOpen(false);
  }, []);

  const handleUsageWarningDismiss = useCallback(() => {
    setShowUsageWarning(false);
    setUsageData(null);
  }, []);

  // Backup handler for usage warning modal
  const handleBackupFromUsageWarning = useCallback(async () => {
    if (!selectedTheme) return;
    try {
      // Fetch full theme data
      const response = await themeApi.get(selectedTheme.id);
      const fullTheme = response.theme;
      // Create backup
      const backupService = new ThemeBackupRestoreService();
      await backupService.createBackup(fullTheme);
      presentToast({
        message: `Theme "${selectedTheme.nm}" backup created`,
        duration: 2000,
        color: 'success',
      });
    } catch (err) {
      console.error('Error creating theme backup:', err);
      presentToast({
        message: 'Failed to create backup',
        duration: 3000,
        color: 'danger',
      });
    }
  }, [selectedTheme, themeApi, presentToast]);

  // Revoke handlers
  const handleRevoke = useCallback(() => {
    if (selectedTheme && !selectedTheme.revoked) {
      setShowRevokeModal(true);
    }
  }, [selectedTheme]);

  const handleRevokeConfirm = useCallback(async () => {
    if (!selectedTheme) return;
    try {
      await themeApi.revoke(selectedTheme.id);
      presentToast({
        message: 'Theme permissions revoked',
        duration: 2000,
        color: 'success',
      });
      fetchThemes();
    } catch (err) {
      console.error('Error revoking theme:', err);
      presentToast({
        message: 'Failed to revoke theme',
        duration: 3000,
        color: 'danger',
      });
    }
  }, [selectedTheme, themeApi, presentToast, fetchThemes]);

  // Publish handler - shows modal (publishing is one-way only)
  const handlePublish = useCallback(() => {
    if (!selectedTheme || selectedTheme.pub) return;
    setShowPublishModal(true);
  }, [selectedTheme]);

  // Handle publish confirmation from modal - publishes (which also revokes permissions)
  const handlePublishConfirm = useCallback(async () => {
    if (!selectedTheme) return;
    try {
      // Publish the theme (this also sets is_revoked = true automatically)
      await themeApi.setPublished(selectedTheme.id, true);
      await fetchThemes();
      setSelectedTheme(null);
      presentToast({
        message: 'Theme published to community',
        color: 'success',
        duration: 2000,
      });
    } catch (err) {
      console.error('Error publishing theme:', err);
      presentToast({
        message: 'Failed to publish theme',
        duration: 3000,
        color: 'danger',
      });
    }
  }, [selectedTheme, themeApi, fetchThemes, presentToast]);

  // Bookmark toggle handler - called from grid with the specific theme
  const handleToggleBookmark = useCallback(async (theme: ThemeListItem) => {
    const themeId = theme.id;
    const isCurrentlyBookmarked = theme.isBookmarked ?? false;

    try {
      const result = await themeApi.toggleBookmark(themeId);
      // Update bookmark status in the list
      setThemes((prev) =>
        prev?.map((t) =>
          t.id === themeId
            ? { ...t, isBookmarked: result.isBookmarked }
            : t,
        ) ?? null,
      );
      // Update selected theme if this was the selected one
      setSelectedTheme((prev) =>
        prev && prev.id === themeId
          ? { ...prev, isBookmarked: result.isBookmarked }
          : prev,
      );
    } catch (err) {
      console.error('Error toggling bookmark on theme:', err);
      presentToast({
        message: isCurrentlyBookmarked ? 'Failed to remove bookmark' : 'Failed to add bookmark',
        duration: 2000,
        color: 'danger',
      });
    }
  }, [themeApi, presentToast]);

  // Like toggle handler - called from grid with the specific theme
  const handleToggleLike = useCallback(async (theme: ThemeListItem) => {
    const themeId = theme.id;
    const isCurrentlyLiked = theme.isLiked ?? false;

    try {
      const result = await themeApi.toggleLike(themeId);
      // Update like status and count in the list
      setThemes((prev) =>
        prev?.map((t) =>
          t.id === themeId
            ? { ...t, isLiked: result.isLiked, likeCnt: result.likeCount }
            : t,
        ) ?? null,
      );
      // Update selected theme if this was the selected one
      setSelectedTheme((prev) =>
        prev && prev.id === themeId
          ? { ...prev, isLiked: result.isLiked, likeCnt: result.likeCount }
          : prev,
      );
    } catch (err) {
      console.error('Error toggling like on theme:', err);
      presentToast({
        message: isCurrentlyLiked ? 'Failed to unlike theme' : 'Failed to like theme',
        duration: 2000,
        color: 'danger',
      });
    }
  }, [themeApi, presentToast]);

  // Success modal handlers
  const handleToggleBudget = useCallback((budgetId: string, checked: boolean) => {
    setSelectedBudgetIds((prev) => {
      const next = new Set(prev);
      if (checked) {
        next.add(budgetId);
      } else {
        next.delete(budgetId);
      }
      return next;
    });
  }, []);

  const handleApplyTheme = useCallback(async () => {
    if (!successInfo || selectedBudgetIds.size === 0) return;

    setApplyingTheme(true);
    try {
      // Get the budgets that need to be updated
      const budgetsToUpdate = appBudgets?.filter((b) => selectedBudgetIds.has(b.id)) ?? [];

      // Update each selected budget with the new theme
      for (const budget of budgetsToUpdate) {
        await budgetTrackerService.saveBudget({
          ...budget,
          thmId: successInfo.themeId,
        });
      }

      presentToast({
        message: `Theme applied to ${budgetsToUpdate.length} budget${budgetsToUpdate.length === 1 ? '' : 's'}`,
        duration: 2000,
        color: 'success',
      });

      // Close modal and reset state
      setSuccessInfo(null);
      setSelectedBudgetIds(new Set());
    } catch (err) {
      console.error('Error applying theme to budgets:', err);
      presentToast({
        message: 'Failed to apply theme to some budgets',
        duration: 2000,
        color: 'danger',
      });
    } finally {
      setApplyingTheme(false);
    }
  }, [successInfo, selectedBudgetIds, appBudgets, budgetTrackerService, presentToast]);

  const handleCloseSuccessModal = useCallback(() => {
    setSuccessInfo(null);
    setSelectedBudgetIds(new Set());
  }, []);

  // UGC consent handler
  const handleUGCConsentAccepted = useCallback(() => {
    setHasUGCConsent(true);
  }, []);

  // Loading state - but not for community segment when waiting for consent
  const isWaitingForConsent = segment === 'community' && hasUGCConsent !== true;
  if (loading && !themes && !isWaitingForConsent) {
    return <DelayedSpinner delay={500} />;
  }

  // Error state
  if (error) {
    return (
      <>
        <IonContent>
          <EmptyListMessage
            listName="Themes"
            description={error}
            showToolbarTip={false}
          />
          <div className="ion-padding ion-text-center">
            <IonButton onClick={() => fetchThemes()}>
              <IonIcon slot="start" icon={refreshOutline} />
              Retry
            </IonButton>
          </div>
        </IonContent>
        <IonFooter>
          <IonTabBar slot="bottom" selectedTab={segment}>
            <IonTabButton tab="my" selected={segment === 'my'} onClick={() => handleSegmentChange('my')}>
              <IonIcon icon={personOutline} />
              <IonLabel>My Themes</IonLabel>
            </IonTabButton>
            <IonTabButton tab="community" selected={segment === 'community'} onClick={() => handleSegmentChange('community')}>
              <IonIcon icon={peopleOutline} />
              <IonLabel>Community</IonLabel>
            </IonTabButton>
          </IonTabBar>
        </IonFooter>
      </>
    );
  }

  const isOwner = segment === 'my';

  return (
    <>
      <IonContent className="themes-page-content">
        <ThemesToolbar
          segment={segment}
          sortBy={sortBy}
          selectedTheme={selectedTheme}
          onSortChange={(sort) => {
            setLoading(true);
            setSortBy(sort);
          }}
          onShowMethodSelector={handleShowMethodSelector}
          onEdit={handleEdit}
          onDelete={handleDelete}
          onBackup={handleBackup}
          onRestore={handleRestore}
          onPublish={handlePublish}
          onRevoke={handleRevoke}
          onView={handleEdit}
          onOpenGridSettings={openGridSettings ?? undefined}
          onToggleLike={selectedTheme ? () => handleToggleLike(selectedTheme) : undefined}
          onToggleBookmark={selectedTheme ? () => handleToggleBookmark(selectedTheme) : undefined}
        />

        {/* Method Selector (shown when + is clicked) */}
        {showMethodSelector ? (
          <div className="theme-creation-options" style={{ position: 'relative' }}>
            <IonButton
              fill="clear"
              onClick={() => setShowMethodSelector(false)}
              style={{
                position: 'absolute',
                top: '8px',
                right: '8px',
                zIndex: 10,
                '--color': 'var(--ion-color-medium)',
              }}
              title="Cancel"
              aria-label="Cancel and return to themes"
            >
              <IonIcon
                slot="icon-only"
                icon={close}
                style={{ fontSize: '24px' }}
              />
            </IonButton>
            <div className="page-header ion-padding">
              <h1>Create a New Theme</h1>
              <p>Choose how you'd like to get started:</p>
            </div>
            <ThemeMethodSelector
              onMethodSelected={handleMethodSelected}
              showTimeEstimates={true}
            />
          </div>
        ) : isWaitingForConsent ? (
          /* UGC Consent required for community content */
          hasUGCConsent === null ? (
            /* Still checking consent status */
            <div className="ion-padding ion-text-center" style={{ marginTop: '40px' }}>
              <DelayedSpinner delay={300} />
            </div>
          ) : (
            /* Show consent inline */
            <UGCConsentInline onAccept={handleUGCConsentAccepted} />
          )
        ) : loading ? (
          /* Loading state */
          <div className="ion-padding ion-text-center" style={{ marginTop: '40px' }}>
            <DelayedSpinner delay={300} />
          </div>
        ) : itemsToDisplay.length === 0 ? (
          /* Empty state with filter counts */
          (() => {
            const hasSearchFilter = searchQuery.trim().length > 0;
            const hasBookmarkFilter = sortBy === 'bookmarked' && segment === 'community';
            const themesBeforeSearch = themes?.length ?? 0;

            if (hasSearchFilter && hasBookmarkFilter) {
              // Both filters active (community only)
              return (
                <EmptyListMessage
                  listName="Results"
                  description={`0 of ${totalCommunityCount} themes match your filter.`}
                  showToolbarTip={false}
                />
              );
            } else if (hasSearchFilter && segment === 'my') {
              // Search filter on My segment
              return (
                <EmptyListMessage
                  listName="Results"
                  description={`0 of ${themesBeforeSearch} themes match your search.`}
                  showToolbarTip={false}
                />
              );
            } else if (hasSearchFilter) {
              // Search filter on Community segment
              return (
                <EmptyListMessage
                  listName="Results"
                  description={`0 of ${themesBeforeSearch} themes match your search.`}
                  showToolbarTip={false}
                />
              );
            } else if (hasBookmarkFilter) {
              // Only bookmark filter (community only)
              return (
                <EmptyListMessage
                  listName="Results"
                  description="You haven't bookmarked any themes yet."
                  showToolbarTip={false}
                />
              );
            } else if (segment === 'my') {
              return <EmptyListMessage listName="Themes" description="" />;
            } else {
              return (
                <EmptyListMessage
                  listName="Themes"
                  description="No community themes found. Be the first to publish a theme!"
                  showToolbarTip={false}
                />
              );
            }
          })()
        ) : (
          <div className="grid-container" style={{ flex: 1, overflow: 'hidden' }}>
            <ThemesGrid
              themes={itemsToDisplay}
              selectedTheme={selectedTheme}
              segment={segment}
              onRowClick={handleRowClick}
              onRowDoubleClick={handleRowDoubleClick}
              onOpenTheme={handleRowDoubleClick}
              onToggleBookmark={handleToggleBookmark}
              onToggleLike={handleToggleLike}
              onSettingsReady={(openFn) => setOpenGridSettings(() => openFn)}
            />
          </div>
        )}
      </IonContent>

      <IonFooter>
        <IonTabBar slot="bottom" selectedTab={segment}>
          <IonTabButton tab="my" selected={segment === 'my'} onClick={() => handleSegmentChange('my')}>
            <IonIcon icon={personOutline} />
            <IonLabel>My Themes</IonLabel>
          </IonTabButton>
          <IonTabButton tab="community" selected={segment === 'community'} onClick={() => handleSegmentChange('community')}>
            <IonIcon icon={peopleOutline} />
            <IonLabel>Community</IonLabel>
          </IonTabButton>
        </IonTabBar>
      </IonFooter>

      {/* Manual Edit Modal (for editing existing themes or manual creation) */}
      {editingThemeId && (
        <ThemeEditModal
          isOpen={!!editingThemeId}
          themeId={editingThemeId}
          isOwner={isOwner && !selectedTheme?.revoked}
          onClose={handleEditModalClose}
          onSave={handleSave}
        />
      )}

      {/* Manual Creation Modal */}
      {isManualModalOpen && (
        <ThemeEditModal
          isOpen={isManualModalOpen}
          themeId={null}
          isOwner={true}
          onClose={handleManualModalClose}
          onSave={handleSave}
        />
      )}

      {/* AI Theme Creation Modal */}
      <AIThemeCreationModal
        isOpen={isAIModalOpen}
        onClose={handleAIModalClose}
        initialUseIntegratedAI={initialUseIntegratedAI}
        onLoadingChange={handleAILoadingChange}
        onSuccess={handleAISuccess}
      />

      {/* AI Loading Modal */}
      <AILoadingModal
        isOpen={aiLoading}
        isProcessingAI={aiLoading}
        loadingStage={aiLoadingStage}
        loadingMessage={aiLoadingMessage}
      />

      {/* Theme Creation Success Modal */}
      <StandardModalLayout
        isOpen={!!successInfo}
        onClose={handleCloseSuccessModal}
        title="Theme Created Successfully!"
      >
        <IonContent>
          <div className="ion-padding">
            <p style={{ fontSize: '16px', lineHeight: '1.5', marginTop: 0 }}>
              <strong>{successInfo?.themeName}</strong> has been created and is ready to use!
            </p>

            {appBudgets && appBudgets.length > 0 && (
              <>
                <p style={{ fontSize: '14px', lineHeight: '1.5', color: 'var(--ion-color-medium)', marginBottom: '8px' }}>
                  Which budgets would you like to apply this theme to?
                </p>
                <IonList style={{ marginBottom: '16px' }}>
                  {appBudgets.map((budget) => (
                    <IonItem key={budget.id} lines="none">
                      <EBCheckbox
                        slot="start"
                        checked={selectedBudgetIds.has(budget.id)}
                        onIonChange={(e) => handleToggleBudget(budget.id, e.detail.checked)}
                      />
                      <IonLabel>{budget.nm}</IonLabel>
                    </IonItem>
                  ))}
                </IonList>
              </>
            )}
          </div>

          <div className="action-buttons">
            {selectedBudgetIds.size > 0 ? (
              <IonButton
                expand="block"
                className="responsive-button"
                onClick={handleApplyTheme}
                disabled={applyingTheme}
              >
                {applyingTheme ? 'Applying...' : `Apply to ${selectedBudgetIds.size} Budget${selectedBudgetIds.size === 1 ? '' : 's'}`}
              </IonButton>
            ) : (
              <IonButton
                expand="block"
                className="responsive-button"
                fill="outline"
                onClick={handleCloseSuccessModal}
              >
                Close
              </IonButton>
            )}
          </div>
        </IonContent>
      </StandardModalLayout>

      {/* Delete Confirm Dialog */}
      {selectedTheme && (
        <ThemeDeleteConfirmDialog
          isOpen={isDeleteDialogOpen}
          onClose={handleDeleteCancel}
          onConfirm={handleDeleteConfirm}
          theme={selectedTheme}
        />
      )}

      {/* Restore Modal */}
      <ThemeRestoreModal
        isOpen={showRestoreModal}
        onDismiss={() => setShowRestoreModal(false)}
        existingThemes={themes || []}
        onThemeRestored={handleThemeRestored}
      />

      {/* Usage Warning Modal */}
      {selectedTheme && usageData && (
        <UsageWarningModal
          isOpen={showUsageWarning}
          onDismiss={handleUsageWarningDismiss}
          resourceType="theme"
          resourceName={selectedTheme.nm}
          usage={usageData}
          onBackup={handleBackupFromUsageWarning}
          onForceDelete={handleForceDelete}
        />
      )}

      {/* Revoke Confirmation Modal */}
      {selectedTheme && (
        <RevokeConfirmationModal
          isOpen={showRevokeModal}
          onDismiss={() => setShowRevokeModal(false)}
          resourceType="theme"
          resourceName={selectedTheme.nm}
          onRevoke={handleRevokeConfirm}
        />
      )}

      {/* Publish Confirmation Modal */}
      {selectedTheme && (
        <PublishConfirmationModal
          isOpen={showPublishModal}
          onDismiss={() => setShowPublishModal(false)}
          resourceType="theme"
          resourceName={selectedTheme.nm}
          onPublish={handlePublishConfirm}
          username={username}
          isRevoked={selectedTheme.revoked}
        />
      )}

      {/* Checking usage spinner overlay */}
      {checkingUsage && (
        <div
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.3)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 9999,
          }}
        >
          <DelayedSpinner delay={0} />
        </div>
      )}

    </>
  );
};

export default ThemesPage;
