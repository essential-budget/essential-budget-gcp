/**
 * IconSetsPage - Manage custom icon sets (Premium only)
 *
 * Features:
 * - List user's icon sets
 * - Create new icon sets (name/description only)
 * - Navigate to detail page for icon management
 * - Publish icon sets
 */

import React, { useState, useCallback, useEffect, useRef } from 'react';
import {
  IonContent,
  IonFooter,
  IonTabBar,
  IonTabButton,
  IonButton,
  IonLabel,
  useIonAlert,
} from '@ionic/react';
import { useAppToast } from '@/core/hooks/useAppToast';
import { Icon } from '@/core/components/Icon';
import { refreshOutline, personOutline, peopleOutline } from 'ionicons/icons';
import { useNavigation } from '@/core/hooks/useNavigation';
import { useAppHeaderConfig } from '@/core/components/AppHeader/AppHeaderContext';
import EmptyListMessage from '@/core/components/EmptyListMessage';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import { useSearch } from '@/core/hooks/useSearch';
import { IconSetApiService } from '@/services/api/entities/IconSetApiService';
import {
  dataSyncSSE,
  type DataChangeEvent,
} from '@/services/DataSyncSSEService';
import { IconSetEditModal } from '../components/IconSetEditModal';
import IconSetsToolbar from '../components/IconSetsToolbar';
import IconSetsGrid from '../components/IconSetsGrid';
import UsageWarningModal, {
  type UsageData,
} from '@/core/components/UsageWarningModal';
import { RevokeConfirmationModal } from '../components/RevokeConfirmationModal';
import { PublishConfirmationModal } from '../components/PublishConfirmationModal';
import { IconSetDownloadService } from '@/services/IconSetDownloadService';
import { ApiUserRepository } from '@/core/features/user-account/repositories/ApiUserRepository';
import { useAuth } from '@/core/features/user-account/contexts/AuthContext';
import { UGCConsentInline } from '@/core/components/UGCConsentInline';
import { ugcConsentApi } from '@/services/api/entities/UGCConsentApiService';
import { ROUTES } from '@/core/features/app/Routes';
import { subscriptionService } from '@/core/features/subscription/services/SubscriptionService';
import type { IconSetListItem } from '@my-eb-app/shared/schemas/budget-tracker';
import './IconSetsPage.scss';

type IconSetSegment = 'my' | 'community';

interface IconSetsPageProps {
  initialSegment?: IconSetSegment;
}

const IconSetsPage: React.FC<IconSetsPageProps> = ({
  initialSegment: _initialSegment = 'my',
}) => {
  const { setConfig } = useAppHeaderConfig();
  const { navigate, replace, location } = useNavigation();
  const iconSetApi = IconSetApiService.getInstance();
  const [presentAlert] = useIonAlert();
  const { present: presentToast } = useAppToast();
  const { user } = useAuth();
  const userRepository = React.useMemo(() => new ApiUserRepository(), []);

  // Derive segment from URL for proper history support (Ionic caches pages)
  const segment: IconSetSegment = location.pathname.includes('/community')
    ? 'community'
    : 'my';
  const [username, setUsername] = useState<string | null>(null);
  const [iconSets, setIconSets] = useState<IconSetListItem[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedIconSet, setSelectedIconSet] =
    useState<IconSetListItem | null>(null);
  const [editingIconSetId, setEditingIconSetId] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [sortBy, setSortBy] = useState<'all' | 'popular' | 'likes' | 'recent' | 'downloads' | 'bookmarked'>('all');
  const [totalCommunityCount, setTotalCommunityCount] = useState<number>(0);

  // Server-side search for community icon sets
  const [communitySearchQuery, setCommunitySearchQuery] = useState('');
  const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Usage warning modal state
  const [showUsageWarning, setShowUsageWarning] = useState(false);
  const [usageData, setUsageData] = useState<UsageData | null>(null);
  const [checkingUsage, setCheckingUsage] = useState(false);

  // Revoke modal state
  const [showRevokeModal, setShowRevokeModal] = useState(false);

  // Publish modal state
  const [showPublishModal, setShowPublishModal] = useState(false);

  // UGC consent state (for community content)
  // null = checking, true = consented, false = not consented
  const [hasUGCConsent, setHasUGCConsent] = useState<boolean | null>(null);

  // Grid settings state
  const [openGridSettings, setOpenGridSettings] = useState<(() => void) | null>(null);

  // Track if we've checked for auto-open (prevents re-triggering)
  const autoOpenCheckedRef = useRef(false);

  // Fetch icon sets based on segment
  const fetchIconSets = useCallback(async (searchQuery?: string) => {
    setLoading(true);
    setError(null);

    try {
      let result: IconSetListItem[];

      switch (segment) {
        case 'my': {
          const myResponse = await iconSetApi.list();
          // Filter out published icon sets - they only appear in Community tab
          result = myResponse.iconSets.filter((iconSet) => !iconSet.pub);
          break;
        }
        case 'community': {
          // Backend returns totalCount (total public icon sets) efficiently
          // 'all' and 'bookmarked' use 'popular' as the actual sort
          const isBookmarkedFilter = sortBy === 'bookmarked';
          const effectiveSortBy = (sortBy === 'all' || sortBy === 'bookmarked') ? 'popular' : sortBy;
          const communityResponse = await iconSetApi.community({
            sortBy: effectiveSortBy,
            limit: 100,
            bookmarkedOnly: isBookmarkedFilter,
            search: searchQuery || undefined,
          });
          result = communityResponse.iconSets;
          setTotalCommunityCount(communityResponse.totalCount);
          break;
        }
        default:
          result = [];
      }

      setIconSets(result);
    } catch (err) {
      console.error('Error fetching icon sets:', err);
      setError(err instanceof Error ? err.message : 'Failed to load icon sets');
      setIconSets([]);
    } finally {
      setLoading(false);
    }
  }, [segment, sortBy, iconSetApi]);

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

  // Load icon sets on mount and segment change
  // For community segment, only load after consent is confirmed
  useEffect(() => {
    // Skip loading community icon sets until consent is confirmed
    if (segment === 'community' && hasUGCConsent !== true) {
      return;
    }
    fetchIconSets(segment === 'community' ? communitySearchQuery : undefined);
  }, [fetchIconSets, segment, communitySearchQuery, hasUGCConsent]);

  // Auto-open create modal when "my" segment is empty
  // Only check once to prevent re-triggering after user closes modal
  useEffect(() => {
    if (autoOpenCheckedRef.current) return;
    if (segment === 'my' && !loading && iconSets !== null) {
      autoOpenCheckedRef.current = true;
      if (iconSets.length === 0) {
        setIsCreating(true);
        setEditingIconSetId('new');
      }
    }
  }, [segment, loading, iconSets]);

  // Handle initial icon set selection from URL query param (e.g., from HomePage)
  useEffect(() => {
    if (!iconSets || iconSets.length === 0) return;

    const params = new URLSearchParams(location.search);
    const selectedId = params.get('selected');
    if (selectedId && !selectedIconSet) {
      const iconSetToSelect = iconSets.find((s) => s.id === selectedId);
      if (iconSetToSelect) {
        setSelectedIconSet(iconSetToSelect);
        // Clear the query param from URL to avoid re-selecting on navigation
        replace(location.pathname);
      }
    }
  }, [iconSets, location.search, location.pathname, selectedIconSet, replace]);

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

  // Subscribe to SSE icon-set events for real-time sync
  // Use refs to access current state in SSE handler without causing re-subscriptions
  const iconSetsRef = useRef(iconSets);
  const selectedIconSetRef = useRef(selectedIconSet);
  const segmentRef = useRef(segment);
  useEffect(() => {
    iconSetsRef.current = iconSets;
    selectedIconSetRef.current = selectedIconSet;
    segmentRef.current = segment;
  }, [iconSets, selectedIconSet, segment]);

  useEffect(() => {
    const handleIconSetEvent = (event: DataChangeEvent) => {
      // Only handle icon-set events when on "my" tab (user's icon sets)
      if (segmentRef.current !== 'my') return;

      const iconSetEvent = event as DataChangeEvent & {
        entityId: string;
        data: IconSetListItem | null;
      };

      switch (event.operation) {
        case 'created':
          // Add new icon set to list if not already present
          if (iconSetEvent.data) {
            setIconSets((prev) => {
              if (!prev) return [iconSetEvent.data!];
              // Check if already exists (optimistic update already added it)
              if (prev.some((is) => is.id === iconSetEvent.entityId))
                return prev;
              return [iconSetEvent.data!, ...prev];
            });
          }
          break;

        case 'updated':
          // Update icon set in list
          if (iconSetEvent.data) {
            setIconSets(
              (prev) =>
                prev?.map((iconSet) =>
                  iconSet.id === iconSetEvent.entityId
                    ? iconSetEvent.data!
                    : iconSet,
                ) ?? null,
            );
            // Update selected icon set if it was updated
            if (selectedIconSetRef.current?.id === iconSetEvent.entityId) {
              setSelectedIconSet(iconSetEvent.data);
            }
          }
          break;

        case 'deleted':
          // Remove icon set from list
          setIconSets(
            (prev) =>
              prev?.filter((iconSet) => iconSet.id !== iconSetEvent.entityId) ??
              null,
          );
          // Clear selection if deleted icon set was selected
          if (selectedIconSetRef.current?.id === iconSetEvent.entityId) {
            setSelectedIconSet(null);
          }
          break;
      }
    };

    // Subscribe to icon-set events
    const unsubscribe = dataSyncSSE.subscribe('icon-set', handleIconSetEvent);

    return () => {
      unsubscribe();
    };
  }, []);

  // Client-side search for "my" icon sets
  const { searchQuery: mySearchQuery, handleSearch: handleMySearch, itemsToDisplay: myItemsToDisplay, filteredCount: myFilteredCount } =
    useSearch({
      items: iconSets || [],
      searchFields: [{ field: 'nm' }, { field: 'desc' }],
    });

  // Server-side search handler for community icon sets (debounced)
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
  const itemsToDisplay = segment === 'community' ? (iconSets || []) : myItemsToDisplay;
  const filteredCount = segment === 'community'
    ? (communitySearchQuery.trim() ? (iconSets?.length ?? 0) : 0)
    : myFilteredCount;

  // Handle segment change - navigate to new URL (useEffect will sync segment from route)
  const handleSegmentChange = useCallback(
    (newSegment: IconSetSegment) => {
      // Clear selection when switching tabs - icon set from other tab shouldn't remain selected
      setSelectedIconSet(null);
      const newPath =
        newSegment === 'community'
          ? ROUTES.ICON_SETS_COMMUNITY
          : ROUTES.ICON_SETS;
      navigate(newPath);
    },
    [navigate],
  );

  // Configure AppHeader with search and selected icon set name
  useEffect(() => {
    const featureName =
      segment === 'community' ? 'Community Icons' : 'My Icons';
    setConfig({
      featureName,
      onSearch: handleSearch,
      searchQuery,
      filteredCount,
      contextName: selectedIconSet?.nm || 'Icon Sets',
    });
  }, [
    handleSearch,
    searchQuery,
    filteredCount,
    setConfig,
    selectedIconSet,
    segment,
  ]);

  // Clear config on unmount
  useEffect(() => {
    return () => {
      setConfig({});
    };
  }, [setConfig]);

  // Navigate to icon set detail page
  const handleOpenIconSet = useCallback(
    (iconSet: IconSetListItem) => {
      navigate(ROUTES.ICON_SET_DETAIL.replace(':iconSetId', iconSet.id));
    },
    [navigate],
  );

  // Handlers
  const handleRowClick = useCallback((iconSet: IconSetListItem | null) => {
    setSelectedIconSet(iconSet);
  }, []);

  const handleRowDoubleClick = useCallback(
    (iconSet: IconSetListItem) => {
      handleOpenIconSet(iconSet);
    },
    [handleOpenIconSet],
  );

  const handleCreate = useCallback(() => {
    setIsCreating(true);
    setEditingIconSetId('new');
  }, []);

  const handleModalClose = useCallback(() => {
    setEditingIconSetId(null);
    setIsCreating(false);
  }, []);

  // Handle save - await API call (modal closes itself on success via onClose)

  const handleSave = useCallback(
    async (data: {
      nm: string;
      icnStyle: string;
      lineThk: 'thin' | 'medium' | 'thick';
      cornerSmoothing: number;
      useDef: boolean;
    }) => {
      const iconSetId = editingIconSetId;
      const wasCreating = isCreating;

      if (wasCreating || !iconSetId) {
        // Creating new - make API call, then navigate to the new icon set
        const result = await iconSetApi.create({
          nm: data.nm,
          icnStyle: data.icnStyle,
          lineThk: data.lineThk,
          cornerSmoothing: data.cornerSmoothing,
          useDef: data.useDef,
        });
        navigate(
          ROUTES.ICON_SET_DETAIL.replace(':iconSetId', result.iconSet.id) +
            '?openAdd=1',
        );
      } else {
        // Updating existing - optimistic update with rollback
        const previousIconSets = iconSets;
        const previousSelected = selectedIconSet;

        // Optimistic update
        setIconSets(
          (prev) =>
            prev?.map((iconSet) =>
              iconSet.id === iconSetId
                ? {
                    ...iconSet,
                    nm: data.nm,
                    icnStyle: data.icnStyle,
                    lineThk: data.lineThk,
                    cornerSmoothing: data.cornerSmoothing,
                    useDef: data.useDef,
                  }
                : iconSet,
            ) ?? null,
        );
        setSelectedIconSet((prev) =>
          prev?.id === iconSetId
            ? {
                ...prev,
                nm: data.nm,
                icnStyle: data.icnStyle,
                lineThk: data.lineThk,
                cornerSmoothing: data.cornerSmoothing,
                useDef: data.useDef,
              }
            : prev,
        );

        try {
          await iconSetApi.update(iconSetId, {
            nm: data.nm,
            icnStyle: data.icnStyle,
            lineThk: data.lineThk,
            cornerSmoothing: data.cornerSmoothing,
            useDef: data.useDef,
          });
          // SSE will confirm the update
        } catch (error) {
          // Revert optimistic update on error
          setIconSets(previousIconSets);
          setSelectedIconSet(previousSelected);
          throw error; // Re-throw so StandardModalLayout shows error toast
        }
      }
      // Don't clear modal state here - let onClose handle it after animation
    },
    [
      editingIconSetId,
      isCreating,
      iconSets,
      selectedIconSet,
      iconSetApi,
      navigate,
    ],
  );

  // Delete handler - check usage first
  const handleDelete = useCallback(async () => {
    if (!selectedIconSet) return;

    // Check usage before showing delete confirmation
    setCheckingUsage(true);
    try {
      const usage = await iconSetApi.getUsage(selectedIconSet.id);
      if (usage.totalBudgets > 0) {
        // Icon set is in use - show usage warning modal
        setUsageData(usage);
        setShowUsageWarning(true);
      } else {
        // Icon set is not in use - show regular delete confirmation
        await presentAlert({
          header: 'Delete Icon Set',
          message: `Are you sure you want to delete "${selectedIconSet.nm}"? This will delete all custom icons in this set. This action cannot be undone.`,
          buttons: [
            { text: 'Cancel', role: 'cancel' },
            {
              text: 'Delete',
              role: 'destructive',
              handler: async () => {
                try {
                  await iconSetApi.delete(selectedIconSet.id);
                  setSelectedIconSet(null);
                  await fetchIconSets();
                  await presentToast({
                    message: 'Icon set deleted successfully',
                    color: 'success',
                    duration: 2000,
                  });
                } catch (error) {
                  console.error('Error deleting icon set:', error);
                  await presentToast({
                    message: `Failed to delete icon set: ${error instanceof Error ? error.message : 'Unknown error'}`,
                    color: 'danger',
                    duration: 3000,
                  });
                }
              },
            },
          ],
        });
      }
    } catch (err) {
      console.error('Error checking icon set usage:', err);
      // Fall back to regular delete on error
      await presentAlert({
        header: 'Delete Icon Set',
        message: `Are you sure you want to delete "${selectedIconSet.nm}"? This will delete all custom icons in this set. This action cannot be undone.`,
        buttons: [
          { text: 'Cancel', role: 'cancel' },
          {
            text: 'Delete',
            role: 'destructive',
            handler: async () => {
              try {
                await iconSetApi.delete(selectedIconSet.id);
                setSelectedIconSet(null);
                await fetchIconSets();
              } catch (error) {
                console.error('Error deleting icon set:', error);
              }
            },
          },
        ],
      });
    } finally {
      setCheckingUsage(false);
    }
  }, [selectedIconSet, iconSetApi, fetchIconSets, presentAlert, presentToast]);

  // Force delete (from usage warning modal)
  const handleForceDelete = useCallback(async () => {
    if (!selectedIconSet) return;

    try {
      await iconSetApi.deleteForce(selectedIconSet.id);
      setShowUsageWarning(false);
      setUsageData(null);
      setSelectedIconSet(null);
      presentToast({
        message: 'Icon set deleted successfully',
        duration: 2000,
        color: 'success',
      });
      fetchIconSets();
    } catch (err) {
      console.error('Error force deleting icon set:', err);
      presentToast({
        message: 'Failed to delete icon set',
        duration: 3000,
        color: 'danger',
      });
    }
  }, [selectedIconSet, iconSetApi, presentToast, fetchIconSets]);

  // Usage warning modal dismiss
  const handleUsageWarningDismiss = useCallback(() => {
    setShowUsageWarning(false);
    setUsageData(null);
  }, []);

  // Download handler for usage warning modal
  const handleDownloadFromUsageWarning = useCallback(async () => {
    if (!selectedIconSet) return;
    try {
      const downloadService = new IconSetDownloadService();
      // Pass source='community' for community downloads to include CC license
      await downloadService.download(
        selectedIconSet.id,
        segment === 'community' ? { source: 'community' } : undefined
      );
      presentToast({
        message: `Icon set "${selectedIconSet.nm}" downloaded`,
        duration: 2000,
        color: 'success',
      });
    } catch (err) {
      console.error('Error downloading icon set:', err);
      presentToast({
        message: 'Failed to download icon set',
        duration: 3000,
        color: 'danger',
      });
    }
  }, [selectedIconSet, segment, presentToast]);

  // Edit handler
  const handleEdit = useCallback(() => {
    if (!selectedIconSet) return;
    setEditingIconSetId(selectedIconSet.id);
  }, [selectedIconSet]);

  // Publish handler - shows modal (publishing is one-way only)
  const handlePublish = useCallback(() => {
    if (!selectedIconSet || selectedIconSet.pub) return;
    setShowPublishModal(true);
  }, [selectedIconSet]);

  // Handle publish confirmation from modal - publishes (which also revokes permissions)
  const handlePublishConfirm = useCallback(async () => {
    if (!selectedIconSet) return;
    try {
      // Publish the icon set (this also sets is_revoked = true automatically)
      await iconSetApi.setPublished(selectedIconSet.id, true);
      await fetchIconSets();
      setSelectedIconSet(null);
      presentToast({
        message: 'Icon set published to community',
        color: 'success',
        duration: 2000,
      });
    } catch (err) {
      console.error('Error publishing icon set:', err);
      presentToast({
        message: 'Failed to publish icon set',
        duration: 3000,
        color: 'danger',
      });
    }
  }, [selectedIconSet, iconSetApi, fetchIconSets, presentToast]);

  // Revoke handlers
  const handleRevoke = useCallback(() => {
    if (selectedIconSet && !selectedIconSet.revoked) {
      setShowRevokeModal(true);
    }
  }, [selectedIconSet]);

  const handleRevokeConfirm = useCallback(async () => {
    if (!selectedIconSet) return;
    try {
      await iconSetApi.revoke(selectedIconSet.id);
      presentToast({
        message: 'Icon set permissions revoked',
        duration: 2000,
        color: 'success',
      });
      fetchIconSets();
    } catch (err) {
      console.error('Error revoking icon set:', err);
      presentToast({
        message: 'Failed to revoke icon set',
        duration: 3000,
        color: 'danger',
      });
    }
  }, [selectedIconSet, iconSetApi, presentToast, fetchIconSets]);

  // Download handler
  const handleDownload = useCallback(async () => {
    if (!selectedIconSet) return;
    try {
      const iconSetId = selectedIconSet.id;
      const downloadService = new IconSetDownloadService();
      // Pass source='community' for community downloads to include CC license
      await downloadService.download(
        iconSetId,
        segment === 'community' ? { source: 'community' } : undefined
      );
      // Optimistic update - increment count immediately (backend already incremented)
      if (segment === 'community') {
        setIconSets((prev) =>
          prev?.map((s) =>
            s.id === iconSetId ? { ...s, dlCnt: (s.dlCnt ?? 0) + 1 } : s,
          ) ?? null,
        );
        setSelectedIconSet((prev) =>
          prev && prev.id === iconSetId
            ? { ...prev, dlCnt: (prev.dlCnt ?? 0) + 1 }
            : prev,
        );
      }
      presentToast({
        message: `Icon set "${selectedIconSet.nm}" downloaded`,
        duration: 2000,
        color: 'success',
      });
    } catch (err) {
      console.error('Error downloading icon set:', err);
      presentToast({
        message: 'Failed to download icon set',
        duration: 3000,
        color: 'danger',
      });
    }
  }, [selectedIconSet, segment, presentToast]);

  // Like/unlike toggle handler - called from grid with the specific icon set
  const handleToggleLike = useCallback(
    async (iconSet: IconSetListItem) => {
      const iconSetId = iconSet.id;
      const currentLikeCount = iconSet.likeCnt ?? 0;
      const isCurrentlyLiked = iconSet.isLiked ?? false;

      try {
        if (isCurrentlyLiked) {
          // Unlike
          await iconSetApi.unlike(iconSetId);
          const newLikeCount = Math.max(0, currentLikeCount - 1);
          // Update like count and isLiked in the list
          setIconSets(
            (prev) =>
              prev?.map((is) =>
                is.id === iconSetId
                  ? { ...is, likeCnt: newLikeCount, isLiked: false }
                  : is,
              ) ?? null,
          );
          // Update selected icon set if this was the selected one
          setSelectedIconSet((prev) =>
            prev && prev.id === iconSetId
              ? { ...prev, likeCnt: newLikeCount, isLiked: false }
              : prev,
          );
        } else {
          // Like
          await iconSetApi.like(iconSetId);
          const newLikeCount = currentLikeCount + 1;
          // Update like count and isLiked in the list
          setIconSets(
            (prev) =>
              prev?.map((is) =>
                is.id === iconSetId
                  ? { ...is, likeCnt: newLikeCount, isLiked: true }
                  : is,
              ) ?? null,
          );
          // Update selected icon set if this was the selected one
          setSelectedIconSet((prev) =>
            prev && prev.id === iconSetId
              ? { ...prev, likeCnt: newLikeCount, isLiked: true }
              : prev,
          );
        }
      } catch (err) {
        console.error('Error toggling like on icon set:', err);
        presentToast({
          message: isCurrentlyLiked
            ? 'Failed to unlike icon set'
            : 'Failed to like icon set',
          duration: 2000,
          color: 'danger',
        });
      }
    },
    [iconSetApi, presentToast],
  );

  // UGC consent handler
  const handleUGCConsentAccepted = useCallback(() => {
    setHasUGCConsent(true);
  }, []);

  // Bookmark toggle handler - called from grid with the specific icon set
  const handleToggleBookmark = useCallback(
    async (iconSet: IconSetListItem) => {
      const iconSetId = iconSet.id;
      const isCurrentlyBookmarked = iconSet.isBookmarked ?? false;

      try {
        const result = await iconSetApi.toggleBookmark(iconSetId);
        // Update bookmark status in the list
        setIconSets(
          (prev) =>
            prev?.map((is) =>
              is.id === iconSetId
                ? { ...is, isBookmarked: result.isBookmarked }
                : is,
            ) ?? null,
        );
        // Update selected icon set if this was the selected one
        setSelectedIconSet((prev) =>
          prev && prev.id === iconSetId
            ? { ...prev, isBookmarked: result.isBookmarked }
            : prev,
        );
      } catch (err) {
        console.error('Error toggling bookmark on icon set:', err);
        presentToast({
          message: isCurrentlyBookmarked
            ? 'Failed to remove bookmark'
            : 'Failed to add bookmark',
          duration: 2000,
          color: 'danger',
        });
      }
    },
    [iconSetApi, presentToast],
  );

  // Loading state - but not for community segment when waiting for consent
  const isWaitingForConsent = segment === 'community' && hasUGCConsent !== true;
  if (loading && !iconSets && !isWaitingForConsent) {
    return <DelayedSpinner delay={500} />;
  }

  // Error state
  if (error) {
    return (
      <>
        <IonContent>
          <EmptyListMessage
            listName="Icon Sets"
            description={error}
            showToolbarTip={false}
          />
          <div className="ion-padding ion-text-center">
            <IonButton onClick={() => fetchIconSets()}>
              <Icon slot="start" ionIcon={refreshOutline} />
              Retry
            </IonButton>
          </div>
        </IonContent>
        <IonFooter>
          <IonTabBar slot="bottom" selectedTab={segment}>
            <IonTabButton
              tab="my"
              selected={segment === 'my'}
              onClick={() => handleSegmentChange('my')}
            >
              <Icon ionIcon={personOutline} />
              <IonLabel>My Icons</IonLabel>
            </IonTabButton>
            <IonTabButton
              tab="community"
              selected={segment === 'community'}
              onClick={() => handleSegmentChange('community')}
            >
              <Icon ionIcon={peopleOutline} />
              <IonLabel>Community</IonLabel>
            </IonTabButton>
          </IonTabBar>
        </IonFooter>
      </>
    );
  }

  return (
    <>
      <IonContent className="icon-sets-page-content">
        <IconSetsToolbar
          segment={segment}
          sortBy={sortBy}
          selectedIconSet={selectedIconSet}
          isPremium={subscriptionService.isPremium()}
          onSortChange={(sort) => {
            setLoading(true);
            setSortBy(sort);
          }}
          onCreate={handleCreate}
          onEdit={handleEdit}
          onDelete={handleDelete}
          onPublish={handlePublish}
          onDownload={handleDownload}
          onRevoke={handleRevoke}
          onOpenGridSettings={openGridSettings ?? undefined}
          onOpen={selectedIconSet ? () => handleOpenIconSet(selectedIconSet) : undefined}
          onToggleLike={selectedIconSet ? () => handleToggleLike(selectedIconSet) : undefined}
          onToggleBookmark={selectedIconSet ? () => handleToggleBookmark(selectedIconSet) : undefined}
          rowCount={itemsToDisplay.length}
        />

        {/* Grid or Empty State */}
        {isWaitingForConsent ? (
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
          <div
            className="ion-padding ion-text-center"
            style={{ marginTop: '40px' }}
          >
            <DelayedSpinner delay={300} />
          </div>
        ) : itemsToDisplay.length === 0 ? (
          /* Empty state with filter counts */
          (() => {
            const hasSearchFilter = searchQuery.trim().length > 0;
            const hasBookmarkFilter =
              sortBy === 'bookmarked' && segment === 'community';
            const iconSetsBeforeSearch = iconSets?.length ?? 0;

            if (hasSearchFilter && hasBookmarkFilter) {
              // Both filters active (community only)
              return (
                <EmptyListMessage
                  listName="Results"
                  description={`0 of ${totalCommunityCount} icon sets match your filter.`}
                  showToolbarTip={false}
                />
              );
            } else if (hasSearchFilter && segment === 'my') {
              // Search filter on My segment
              return (
                <EmptyListMessage
                  listName="Results"
                  description={`0 of ${iconSetsBeforeSearch} icon sets match your search.`}
                  showToolbarTip={false}
                />
              );
            } else if (hasSearchFilter) {
              // Search filter on Community segment
              return (
                <EmptyListMessage
                  listName="Results"
                  description={`0 of ${iconSetsBeforeSearch} icon sets match your search.`}
                  showToolbarTip={false}
                />
              );
            } else if (hasBookmarkFilter) {
              // Only bookmark filter (community only)
              return (
                <EmptyListMessage
                  listName="Results"
                  description="You haven't bookmarked any icon sets yet."
                  showToolbarTip={false}
                />
              );
            } else if (segment === 'my') {
              return <EmptyListMessage listName="Icon Sets" description="" />;
            } else {
              return (
                <EmptyListMessage
                  listName="Icon Sets"
                  description="No community icon sets found. Be the first to publish an icon set!"
                  showToolbarTip={false}
                />
              );
            }
          })()
        ) : (
          <div
            className="grid-container"
            style={{ flex: 1, overflow: 'hidden' }}
          >
            <IconSetsGrid
              iconSets={itemsToDisplay}
              selectedIconSet={selectedIconSet}
              segment={segment}
              onRowClick={handleRowClick}
              onRowDoubleClick={handleRowDoubleClick}
              onSettingsReady={(openFn) => setOpenGridSettings(() => openFn)}
            />
          </div>
        )}
      </IonContent>

      <IonFooter>
        <IonTabBar slot="bottom" selectedTab={segment}>
          <IonTabButton
            tab="my"
            selected={segment === 'my'}
            onClick={() => handleSegmentChange('my')}
          >
            <Icon ionIcon={personOutline} />
            <IonLabel>My Icons</IonLabel>
          </IonTabButton>
          <IonTabButton
            tab="community"
            selected={segment === 'community'}
            onClick={() => handleSegmentChange('community')}
          >
            <Icon ionIcon={peopleOutline} />
            <IonLabel>Community</IonLabel>
          </IonTabButton>
        </IonTabBar>
      </IonFooter>

      {/* Edit Modal */}
      {editingIconSetId && (() => {
        // Look up icon set by editingIconSetId (important for iOS where selection may not be updated yet)
        const editingIconSet = iconSets?.find(is => is.id === editingIconSetId);
        return (
          <IconSetEditModal
            isOpen={!!editingIconSetId}
            iconSetId={isCreating ? null : editingIconSetId}
            initialData={
              !isCreating && editingIconSet
                ? {
                    nm: editingIconSet.nm,
                    icnStyle: editingIconSet.icnStyle,
                    lineThk: editingIconSet.lineThk,
                    cornerSmoothing: editingIconSet.cornerSmoothing,
                    useDef: editingIconSet.useDef,
                  }
                : undefined
            }
            readOnly={
              !isCreating && (segment !== 'my' || !!editingIconSet?.revoked)
            }
            onClose={handleModalClose}
            onSave={handleSave}
          />
        );
      })()}

      {/* Usage Warning Modal */}
      {selectedIconSet && usageData && (
        <UsageWarningModal
          isOpen={showUsageWarning}
          onDismiss={handleUsageWarningDismiss}
          resourceType="icon set"
          resourceName={selectedIconSet.nm}
          usage={usageData}
          onBackup={handleDownloadFromUsageWarning}
          onForceDelete={handleForceDelete}
        />
      )}

      {/* Revoke Confirmation Modal */}
      {selectedIconSet && (
        <RevokeConfirmationModal
          isOpen={showRevokeModal}
          onDismiss={() => setShowRevokeModal(false)}
          resourceType="icon set"
          resourceName={selectedIconSet.nm}
          onRevoke={handleRevokeConfirm}
        />
      )}

      {/* Publish Confirmation Modal */}
      {selectedIconSet && (
        <PublishConfirmationModal
          isOpen={showPublishModal}
          onDismiss={() => setShowPublishModal(false)}
          resourceType="icon set"
          resourceName={selectedIconSet.nm}
          onPublish={handlePublishConfirm}
          username={username}
          isRevoked={selectedIconSet.revoked}
          iconCount={selectedIconSet.icnCnt}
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

export default IconSetsPage;
