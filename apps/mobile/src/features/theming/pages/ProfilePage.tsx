/**
 * ProfilePage - Public creator profile page
 *
 * Features:
 * - View a creator's public profile
 * - Display profile info (avatar)
 * - Tab with icon collections they've contributed to
 * - Tab with themes they've published
 * - Like/bookmark icon sets and themes
 * - See stats (likes, copies, downloads)
 * - Edit own profile via pencil icon
 */

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  IonContent,
  IonFooter,
  IonTabBar,
  IonTabButton,
  IonLabel,
} from '@ionic/react';
import { Icon } from '@/core/components/Icon';
import { IconButton } from '@/core/components/IconButton';
import { EBToolbar, type EBToolbarItem } from '@/core/components/EBToolbar';
import { useAppToast } from '@/core/hooks/useAppToast';
import { useParams } from 'react-router-dom';
import { useNavigation } from '@/core/hooks/useNavigation';
import { useTheme } from '@/core/contexts/ThemeContext';
import {
  imagesOutline,
  colorPaletteOutline,
  walletOutline,
  cloudDownloadOutline,
  reorderFourSharp,
  bookmark,
  bookmarkOutline,
  heart,
  heartOutline,
  openOutline,
  eyeOutline,
  globeOutline,
} from 'ionicons/icons';
import MyPublishedList from '@/features/publishing/components/MyPublishedList';
import { useAppHeaderConfig } from '@/core/components/AppHeader/AppHeaderContext';
import EmptyListMessage from '@/core/components/EmptyListMessage';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import {
  ProfileApiService,
  ProfileBudgetItem,
} from '@/services/api/entities/ProfileApiService';
import { IconSetApiService } from '@/services/api/entities/IconSetApiService';
import { ROUTES } from '@/core/features/app/Routes';
import { useCurrentUserProfile } from '@/core/features/user-account/hooks/useCurrentUserProfile';
import { ProfileEditModal } from '@/core/features/user-account/components/ProfileEditModal';
import { IconSetDownloadService } from '@/services/IconSetDownloadService';
import { ThemeBackupRestoreService } from '@/services/ThemeBackupRestoreService';
import { ThemeApiService } from '@/services/api/entities/ThemeApiService';
import IconSetsGrid from '../components/IconSetsGrid';
import ThemesGrid from '../components/ThemesGrid';
import PublicBudgetsGrid from '../components/PublicBudgetsGrid';
import { ThemeEditModal } from '../components/ThemeEditModal';
import { IconSetEditModal } from '../components/IconSetEditModal';
import CommunitySortSelect, {
  CommunitySortOption,
} from '../components/CommunitySortSelect';
import { UGCConsentInline } from '@/core/components/UGCConsentInline';
import { ugcConsentApi } from '@/services/api/entities/UGCConsentApiService';
import { useAuth } from '@/core/features/user-account/contexts/AuthContext';
import type {
  IconSetListItem,
  ThemeListItem,
} from '@my-eb-app/shared/schemas/budget-tracker';
import './ProfilePage.scss';

type ProfileSegment = 'budgets' | 'iconSets' | 'themes' | 'lists';

interface ProfileIconSet extends IconSetListItem {
  isLiked?: boolean;
  dlCnt?: number;
}

type ProfileTheme = ThemeListItem;

type ProfileBudget = ProfileBudgetItem;

interface ProfileInfo {
  username: string;
  profileVisible: boolean;
  isOwnProfile: boolean;
  visThemes: boolean;
  visIconSets: boolean;
  visBudgets: boolean;
}

const ProfilePage: React.FC = () => {
  const { username } = useParams<{ username: string }>();
  const { navigate, replace, location } = useNavigation();
  const { setConfig } = useAppHeaderConfig();
  const { presentSuccess, presentApiError } = useAppToast();
  const { applyCustomTheme, clearCustomTheme } = useTheme();

  const profileApi = ProfileApiService.getInstance();

  // Current user's profile (for edit modal and save functionality)
  const currentUserProfile = useCurrentUserProfile();

  // API services
  const iconSetApi = IconSetApiService.getInstance();
  const themeApi = ThemeApiService.getInstance();

  // Derive segment from URL for proper history support (Ionic caches pages)
  const segment: ProfileSegment = useMemo(() => {
    if (location.pathname.includes('/themes')) return 'themes';
    if (location.pathname.includes('/icon-sets')) return 'iconSets';
    if (location.pathname.includes('/lists')) return 'lists';
    return 'budgets'; // Default to budgets (includes /budgets and base profile URL)
  }, [location.pathname]);
  const [iconSets, setIconSets] = useState<ProfileIconSet[]>([]);
  const [themes, setThemes] = useState<ProfileTheme[]>([]);
  const [budgets, setBudgets] = useState<ProfileBudget[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedIconSet, setSelectedIconSet] = useState<ProfileIconSet | null>(
    null,
  );
  const [selectedTheme, setSelectedTheme] = useState<ProfileTheme | null>(null);
  const [selectedBudget, setSelectedBudget] = useState<ProfileBudget | null>(
    null,
  );
  const [profileInfo, setProfileInfo] = useState<ProfileInfo | null>(null);
  const [sortBy, setSortBy] = useState<CommunitySortOption>('popular');

  // Edit modal state
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);

  // Theme view modal state
  const [viewingThemeId, setViewingThemeId] = useState<string | null>(null);

  // Icon set view modal state
  const [viewingIconSetId, setViewingIconSetId] = useState<string | null>(null);

  // UGC consent state (for viewing other users' profiles)
  // null = not checked yet, true = has consent, false = needs consent
  const [hasUGCConsent, setHasUGCConsent] = useState<boolean | null>(null);
  const { user } = useAuth();

  // Grid settings state (single state since only one grid is visible at a time)
  const [openGridSettings, setOpenGridSettings] = useState<(() => void) | null>(
    null,
  );

  // Check if this is the user's own profile (from API response)
  const isOwnProfile = profileInfo?.isOwnProfile ?? false;

  // Configure header
  useEffect(() => {
    setConfig({
      featureName: 'Profile',
      contextName: `@${username}`,
      onSearch: undefined,
      contextActionButton: isOwnProfile ? (
        <button
          onClick={() => setIsEditModalOpen(true)}
          className="context-action-link"
          aria-label="Edit Profile"
        >
          Edit
        </button>
      ) : undefined,
    });

    return () => {
      setConfig({});
    };
  }, [username, setConfig, isOwnProfile]);

  // Load profile data
  const loadProfile = useCallback(async () => {
    if (!username) return;

    try {
      setLoading(true);
      setError(null);

      const response = await profileApi.getProfile(username);
      setProfileInfo({
        username: response.username,
        profileVisible: response.profileVisible,
        isOwnProfile: response.isOwnProfile,
        visThemes: response.visThemes,
        visIconSets: response.visIconSets,
        visBudgets: response.visBudgets,
      });
      setIconSets(response.iconSets);
      setThemes(response.themes);
      setBudgets(response.budgets);

      // Redirect to first visible tab if current segment's tab is hidden
      const currentSegmentVisible =
        (segment === 'budgets' && response.visBudgets) ||
        (segment === 'themes' && response.visThemes) ||
        (segment === 'iconSets' && response.visIconSets) ||
        // The "lists" tab is an owner-only management surface, not a public
        // visibility flag, so it is always valid for the owner.
        (segment === 'lists' && response.isOwnProfile);

      if (!currentSegmentVisible) {
        // Redirect to first visible tab (use replace since this is URL normalization)
        if (response.visBudgets) {
          replace(ROUTES.PROFILE_BUDGETS.replace(':username', username));
        } else if (response.visThemes) {
          replace(ROUTES.PROFILE_THEMES.replace(':username', username));
        } else if (response.visIconSets) {
          replace(ROUTES.PROFILE_ICON_SETS.replace(':username', username));
        }
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to load profile';
      setError(message);
    } finally {
      setLoading(false);
    }
  }, [username, profileApi]);

  useEffect(() => {
    loadProfile();
  }, [loadProfile]);

  // Check UGC consent when viewing another user's profile (not own profile)
  useEffect(() => {
    if (!isOwnProfile && profileInfo && hasUGCConsent === null && user) {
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
  }, [isOwnProfile, profileInfo, hasUGCConsent, user]);

  // Handle profile edit close - just close the modal, don't reload
  const handleEditModalClose = useCallback(() => {
    setIsEditModalOpen(false);
  }, []);

  // UGC consent handler
  const handleUGCConsentAccepted = useCallback(() => {
    setHasUGCConsent(true);
  }, []);

  // Handle profile save - refresh data after successful save
  const handleProfileSave = useCallback(
    async (updates: Parameters<typeof currentUserProfile.updateProfile>[0]) => {
      const result = await currentUserProfile.updateProfile(updates);
      if (result.success) {
        // Refresh profile data after successful save
        loadProfile();
        currentUserProfile.refresh();
      }
      return result;
    },
    [currentUserProfile, loadProfile],
  );

  // Handle icon set like toggle
  const handleToggleIconSetLike = useCallback(
    async (iconSet: ProfileIconSet) => {
      try {
        if (iconSet.isLiked) {
          await profileApi.unlikeIconSet(username, iconSet.id);
        } else {
          await profileApi.likeIconSet(username, iconSet.id);
        }

        // Update local state
        const newIsLiked = !iconSet.isLiked;
        const newLikeCnt = iconSet.isLiked
          ? (iconSet.likeCnt || 1) - 1
          : (iconSet.likeCnt || 0) + 1;
        setIconSets((prev) =>
          prev.map((item) =>
            item.id === iconSet.id
              ? { ...item, isLiked: newIsLiked, likeCnt: newLikeCnt }
              : item,
          ),
        );
        // Update selected icon set if this was the selected one
        setSelectedIconSet((prev) =>
          prev && prev.id === iconSet.id
            ? { ...prev, isLiked: newIsLiked, likeCnt: newLikeCnt }
            : prev,
        );
      } catch (err) {
        presentApiError(err, 'update like');
      }
    },
    [username, profileApi, presentApiError],
  );

  // Handle theme like toggle
  const handleToggleThemeLike = useCallback(
    async (theme: ProfileTheme) => {
      try {
        if (theme.isLiked) {
          await profileApi.unlikeTheme(username, theme.id);
        } else {
          await profileApi.likeTheme(username, theme.id);
        }

        // Update local state
        const newIsLiked = !theme.isLiked;
        const newLikeCnt = theme.isLiked
          ? (theme.likeCnt || 1) - 1
          : (theme.likeCnt || 0) + 1;
        setThemes((prev) =>
          prev.map((item) =>
            item.id === theme.id
              ? { ...item, isLiked: newIsLiked, likeCnt: newLikeCnt }
              : item,
          ),
        );
        // Update selected theme if this was the selected one
        setSelectedTheme((prev) =>
          prev && prev.id === theme.id
            ? { ...prev, isLiked: newIsLiked, likeCnt: newLikeCnt }
            : prev,
        );
      } catch (err) {
        presentApiError(err, 'update like');
      }
    },
    [username, profileApi, presentApiError],
  );

  // Handle icon set bookmark toggle
  const handleToggleIconSetBookmark = useCallback(
    async (iconSet: ProfileIconSet) => {
      try {
        const result = await iconSetApi.toggleBookmark(iconSet.id);
        // Update local state
        setIconSets((prev) =>
          prev.map((item) =>
            item.id === iconSet.id
              ? { ...item, isBookmarked: result.isBookmarked }
              : item,
          ),
        );
        // Update selected icon set if this was the selected one
        setSelectedIconSet((prev) =>
          prev && prev.id === iconSet.id
            ? { ...prev, isBookmarked: result.isBookmarked }
            : prev,
        );
      } catch (err) {
        presentApiError(err, 'update bookmark');
      }
    },
    [iconSetApi, presentApiError],
  );

  // Handle theme bookmark toggle
  const handleToggleThemeBookmark = useCallback(
    async (theme: ProfileTheme) => {
      try {
        const result = await themeApi.toggleBookmark(theme.id);
        // Update local state
        setThemes((prev) =>
          prev.map((item) =>
            item.id === theme.id
              ? { ...item, isBookmarked: result.isBookmarked }
              : item,
          ),
        );
        // Update selected theme if this was the selected one
        setSelectedTheme((prev) =>
          prev && prev.id === theme.id
            ? { ...prev, isBookmarked: result.isBookmarked }
            : prev,
        );
      } catch (err) {
        presentApiError(err, 'update bookmark');
      }
    },
    [themeApi, presentApiError],
  );

  // Handle budget bookmark toggle
  const handleToggleBudgetBookmark = useCallback(
    async (budget: ProfileBudget) => {
      try {
        if (budget.isBookmarked) {
          await profileApi.unbookmarkBudget(budget.id);
        } else {
          await profileApi.bookmarkBudget(budget.id);
        }

        // Update local state
        setBudgets((prev) =>
          prev.map((item) =>
            item.id === budget.id
              ? { ...item, isBookmarked: !item.isBookmarked }
              : item,
          ),
        );
        // Update selected budget if this was the selected one
        setSelectedBudget((prev) =>
          prev && prev.id === budget.id
            ? { ...prev, isBookmarked: !prev.isBookmarked }
            : prev,
        );
      } catch (err) {
        presentApiError(err, 'update bookmark');
      }
    },
    [profileApi, presentApiError],
  );

  // Handle budget like toggle
  const handleToggleBudgetLike = useCallback(
    async (budget: ProfileBudget) => {
      try {
        if (budget.isLiked) {
          await profileApi.unlikeBudget(username, budget.id);
        } else {
          await profileApi.likeBudget(username, budget.id);
        }

        // Update local state
        const newIsLiked = !budget.isLiked;
        const newLikeCnt = budget.isLiked
          ? (budget.likeCnt || 1) - 1
          : (budget.likeCnt || 0) + 1;
        setBudgets((prev) =>
          prev.map((item) =>
            item.id === budget.id
              ? { ...item, isLiked: newIsLiked, likeCnt: newLikeCnt }
              : item,
          ),
        );
        // Update selected budget if this was the selected one
        setSelectedBudget((prev) =>
          prev && prev.id === budget.id
            ? { ...prev, isLiked: newIsLiked, likeCnt: newLikeCnt }
            : prev,
        );
      } catch (err) {
        presentApiError(err, 'update like');
      }
    },
    [username, profileApi, presentApiError],
  );

  // Navigate to icon set detail
  const handleOpenIconSet = useCallback(
    (iconSet: ProfileIconSet) => {
      navigate(ROUTES.ICON_SET_DETAIL.replace(':iconSetId', iconSet.id));
    },
    [navigate],
  );

  // Download handlers
  const handleDownloadTheme = useCallback(async () => {
    if (!selectedTheme) return;
    try {
      const themeId = selectedTheme.id;
      const response = await themeApi.get(themeId);
      const backupService = new ThemeBackupRestoreService();
      // Profile page shows community content, so include CC license
      await backupService.createBackup(response.theme, { source: 'community' });
      // Optimistic update - increment count immediately
      setThemes((prev) =>
        prev.map((t) =>
          t.id === themeId ? { ...t, dlCnt: (t.dlCnt ?? 0) + 1 } : t,
        ),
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
      presentSuccess(`Theme "${selectedTheme.nm}" downloaded`);
    } catch (err) {
      console.error('Error downloading theme:', err);
      presentApiError(err, 'download theme');
    }
  }, [selectedTheme, themeApi, presentSuccess, presentApiError]);

  const handleDownloadIconSet = useCallback(async () => {
    if (!selectedIconSet) return;
    try {
      const iconSetId = selectedIconSet.id;
      const downloadService = new IconSetDownloadService();
      // Profile page shows community content, so include CC license
      await downloadService.download(iconSetId, { source: 'community' });
      // Optimistic update - increment count immediately (backend already incremented)
      setIconSets((prev) =>
        prev.map((s) =>
          s.id === iconSetId ? { ...s, dlCnt: (s.dlCnt ?? 0) + 1 } : s,
        ),
      );
      setSelectedIconSet((prev) =>
        prev && prev.id === iconSetId
          ? { ...prev, dlCnt: (prev.dlCnt ?? 0) + 1 }
          : prev,
      );
      presentSuccess(`Icon set "${selectedIconSet.nm}" downloaded`);
    } catch (err) {
      console.error('Error downloading icon set:', err);
      presentApiError(err, 'download icon set');
    }
  }, [selectedIconSet, presentSuccess, presentApiError]);

  // Handle theme row click with preview
  const handleThemeRowClick = useCallback(
    async (theme: ProfileTheme | null) => {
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
    },
    [themeApi, applyCustomTheme, clearCustomTheme],
  );

  // Sort helper for community items
  // Uses crt (themes/icon sets) or madePublicAt (budgets) for date sorting
  const sortItems = useCallback(
    <
      T extends {
        likeCnt?: number;
        dlCnt?: number;
        crt?: string;
        madePublicAt?: string | null;
      },
    >(
      items: T[],
      sort: CommunitySortOption,
    ): T[] => {
      return [...items].sort((a, b) => {
        switch (sort) {
          case 'popular':
            return (
              (b.dlCnt ?? 0) +
              (b.likeCnt ?? 0) -
              ((a.dlCnt ?? 0) + (a.likeCnt ?? 0))
            );
          case 'downloads':
            return (b.dlCnt ?? 0) - (a.dlCnt ?? 0);
          case 'likes':
            return (b.likeCnt ?? 0) - (a.likeCnt ?? 0);
          case 'recent':
          default: {
            const dateA = a.crt ?? a.madePublicAt ?? '';
            const dateB = b.crt ?? b.madePublicAt ?? '';
            return new Date(dateB).getTime() - new Date(dateA).getTime();
          }
        }
      });
    },
    [],
  );

  // Sort items
  const filteredIconSets = useMemo(
    () => sortItems(iconSets, sortBy),
    [iconSets, sortBy, sortItems],
  );

  const filteredThemes = useMemo(
    () => sortItems(themes, sortBy),
    [themes, sortBy, sortItems],
  );

  const filteredBudgets = useMemo(
    () => sortItems(budgets, sortBy),
    [budgets, sortBy, sortItems],
  );

  // Check if all tabs are hidden (show "user not found")
  const allTabsHidden = useMemo(() => {
    if (!profileInfo) return false;
    return (
      !profileInfo.visBudgets &&
      !profileInfo.visThemes &&
      !profileInfo.visIconSets
    );
  }, [profileInfo]);

  // Render toolbar based on segment (matches community toolbar style)
  const renderToolbar = () => {
    // The owner-only "lists" tab renders its own self-contained surface and
    // needs no profile toolbar.
    if (segment === 'lists') return null;
    const items =
      segment === 'iconSets'
        ? iconSets
        : segment === 'themes'
          ? themes
          : budgets;
    const downloadHandler =
      segment === 'iconSets' ? handleDownloadIconSet : handleDownloadTheme;
    const selectedItem =
      segment === 'iconSets'
        ? selectedIconSet
        : segment === 'themes'
          ? selectedTheme
          : selectedBudget;

    // If no items, no toolbar needed (edit button is in header)
    if (items.length === 0) {
      return null;
    }

    // Budgets don't have a download feature (yet)
    const showDownload = segment !== 'budgets';

    // Get like/bookmark state for selected icon set
    const isIconSetLiked = selectedIconSet?.isLiked ?? false;
    const isIconSetBookmarked = selectedIconSet?.isBookmarked ?? false;

    // Get like/bookmark state for selected theme
    const isThemeLiked = selectedTheme?.isLiked ?? false;
    const isThemeBookmarked = selectedTheme?.isBookmarked ?? false;

    // Build left items (grid-settings moved to leftContent for fixed positioning)
    const leftItems: EBToolbarItem[] = [];

    if (showDownload) {
      leftItems.push({
        id: 'download',
        icon: cloudDownloadOutline,
        label: segment === 'iconSets' ? 'Download Icon Set' : 'Download Theme',
        onClick: downloadHandler,
        disabled: !selectedItem,
      });
    }

    if (segment === 'themes') {
      leftItems.push({
        id: 'view-theme',
        icon: eyeOutline,
        label: 'View Theme',
        onClick: () => selectedTheme && setViewingThemeId(selectedTheme.id),
        disabled: !selectedTheme,
      });
    }

    // Build right items based on segment
    const rightItems: EBToolbarItem[] = [];

    if (segment === 'iconSets') {
      rightItems.push(
        {
          id: 'open-iconset',
          icon: openOutline,
          label: 'Open Icon Set',
          onClick: () => selectedIconSet && handleOpenIconSet(selectedIconSet),
          disabled: !selectedIconSet,
        },
        {
          id: 'like-iconset',
          icon: isIconSetLiked ? heart : heartOutline,
          label: isIconSetLiked ? 'Unlike' : 'Like',
          onClick: () =>
            selectedIconSet && handleToggleIconSetLike(selectedIconSet),
          disabled: !selectedIconSet,
        },
        {
          id: 'bookmark-iconset',
          icon: isIconSetBookmarked ? bookmark : bookmarkOutline,
          label: isIconSetBookmarked ? 'Remove Bookmark' : 'Add Bookmark',
          onClick: () =>
            selectedIconSet && handleToggleIconSetBookmark(selectedIconSet),
          disabled: !selectedIconSet,
        },
      );
    }

    if (segment === 'themes') {
      rightItems.push(
        {
          id: 'like-theme',
          icon: isThemeLiked ? heart : heartOutline,
          label: isThemeLiked ? 'Unlike' : 'Like',
          onClick: () => selectedTheme && handleToggleThemeLike(selectedTheme),
          disabled: !selectedTheme,
        },
        {
          id: 'bookmark-theme',
          icon: isThemeBookmarked ? bookmark : bookmarkOutline,
          label: isThemeBookmarked ? 'Remove Bookmark' : 'Add Bookmark',
          onClick: () =>
            selectedTheme && handleToggleThemeBookmark(selectedTheme),
          disabled: !selectedTheme,
        },
      );
    }

    if (segment === 'budgets') {
      rightItems.push({
        id: 'open-budget',
        icon: openOutline,
        label: 'Open Budget',
        onClick: () =>
          selectedBudget &&
          navigate(
            ROUTES.BUDGET_TRACKER_PLANNER.replace(
              ':budgetId',
              selectedBudget.id,
            ),
          ),
        disabled: !selectedBudget,
      });
    }

    return (
      <EBToolbar
        leftContent={
          <>
            <IconButton
              ionIcon={reorderFourSharp}
              onClick={openGridSettings ?? undefined}
              ariaLabel="Grid Settings"
              iconStyle={{ transform: 'rotate(90deg)' }}
            />
            <CommunitySortSelect value={sortBy} onChange={setSortBy} />
          </>
        }
        leftItems={leftItems}
        rightItems={rightItems}
      />
    );
  };

  // Render grid content using reusable grid components
  const renderGridContent = () => {
    // Budgets tab
    if (segment === 'budgets') {
      if (budgets.length === 0) {
        return (
          <EmptyListMessage
            listName="Budgets"
            description={`@${username} hasn't published any public budgets yet. When they do, you'll find them here!`}
            showToolbarTip={false}
          />
        );
      }

      return (
        <PublicBudgetsGrid
          budgets={filteredBudgets}
          selectedBudget={selectedBudget}
          onRowClick={(budget) => setSelectedBudget(budget)}
          onRowDoubleClick={(budget) => {
            // Navigate directly to budget planner
            navigate(
              ROUTES.BUDGET_TRACKER_PLANNER.replace(':budgetId', budget.id),
            );
          }}
          onToggleBookmark={handleToggleBudgetBookmark}
          onToggleLike={isOwnProfile ? undefined : handleToggleBudgetLike}
          onNavigate={(budget) => {
            // Navigate directly to budget planner
            navigate(
              ROUTES.BUDGET_TRACKER_PLANNER.replace(':budgetId', budget.id),
            );
          }}
          hideActions={isOwnProfile}
          onSettingsReady={(openFn) => setOpenGridSettings(() => openFn)}
        />
      );
    }

    // Icon Sets tab
    if (segment === 'iconSets') {
      if (iconSets.length === 0) {
        return (
          <EmptyListMessage
            listName="Icon Sets"
            description={`@${username} hasn't published any icon sets to the community yet. When they do, you'll find them here!`}
            showToolbarTip={false}
          />
        );
      }

      return (
        <IconSetsGrid
          iconSets={filteredIconSets}
          selectedIconSet={selectedIconSet}
          segment="community"
          onRowClick={(iconSet) => setSelectedIconSet(iconSet)}
          onRowDoubleClick={(iconSet) => setViewingIconSetId(iconSet.id)}
          onSettingsReady={(openFn) => setOpenGridSettings(() => openFn)}
        />
      );
    }

    // Themes tab
    if (themes.length === 0) {
      return (
        <EmptyListMessage
          listName="Themes"
          description={`@${username} hasn't published any themes to the community yet. When they do, you'll find them here!`}
          showToolbarTip={false}
        />
      );
    }

    return (
      <ThemesGrid
        themes={filteredThemes}
        selectedTheme={selectedTheme}
        segment="community"
        onRowClick={handleThemeRowClick}
        onRowDoubleClick={(theme) => setViewingThemeId(theme.id)}
        onOpenTheme={(theme) => setViewingThemeId(theme.id)}
        onToggleBookmark={handleToggleThemeBookmark}
        onToggleLike={handleToggleThemeLike}
        onSettingsReady={(openFn) => setOpenGridSettings(() => openFn)}
      />
    );
  };

  // Render content
  const renderContent = () => {
    if (loading) {
      return <DelayedSpinner delay={200} />;
    }

    // For other users' profiles, check UGC consent status
    if (!isOwnProfile && profileInfo) {
      // Still checking consent - show spinner
      if (hasUGCConsent === null) {
        return <DelayedSpinner delay={200} />;
      }
      // Needs consent - show inline consent in place of content
      if (hasUGCConsent === false) {
        return <UGCConsentInline onAccept={handleUGCConsentAccepted} />;
      }
    }

    // Handle error for other users' profiles (e.g., 404 from hidden profile)
    if (error) {
      return (
        <EmptyListMessage
          listName="Profile"
          description=""
          showToolbarTip={false}
        />
      );
    }

    // Owner-only "my published lists & recipes" tab. Self-contained (own fetch +
    // unpublish/share), so it bypasses the public grid machinery below.
    if (segment === 'lists' && isOwnProfile) {
      return <MyPublishedList />;
    }

    // Own profile that's hidden (backend returns data with profileVisible=false for owner)
    if (profileInfo && !profileInfo.profileVisible && isOwnProfile) {
      return (
        <EmptyListMessage
          listName="Profile"
          title="Your Profile is Hidden"
          description="Your profile is currently hidden from other users."
          userInstructions={
            <>
              Tap the
              <Icon
                className="lucide-icon icon-sample"
                src="/assets/icons/pencil.svg"
              />
              button above to change your visibility settings.
            </>
          }
        />
      );
    }

    // Own profile with all tabs hidden (but profile itself is visible)
    if (allTabsHidden && isOwnProfile) {
      return (
        <EmptyListMessage
          listName="Sections"
          title="All Sections Hidden"
          description="All profile sections are currently hidden."
          userInstructions={
            <>
              Tap the
              <Icon
                className="lucide-icon icon-sample"
                src="/assets/icons/pencil.svg"
              />
              button above to change your visibility settings.
            </>
          }
        />
      );
    }

    // If all tabs are hidden, show user not found (for other users - shouldn't happen as backend returns 404)
    if (allTabsHidden && !isOwnProfile) {
      return (
        <EmptyListMessage
          listName="Profile"
          description=""
          showToolbarTip={false}
        />
      );
    }

    return (
      <>
        <div className="profile-page__grid">{renderGridContent()}</div>
      </>
    );
  };

  return (
    <>
      <div
        className="page-layout"
        style={{ height: '100%', display: 'flex', flexDirection: 'column' }}
      >
        {/* Toolbar directly below app header */}
        {/* Show toolbar normally when profile is visible with tabs, or show edit-only toolbar for own hidden profile */}
        {!loading &&
          !error &&
          profileInfo?.profileVisible &&
          !allTabsHidden &&
          renderToolbar()}

        <IonContent className="profile-page">
          <div className="profile-page__content">{renderContent()}</div>
        </IonContent>
      </div>

      {/* Only show footer when profile is visible and at least one tab is visible */}
      {profileInfo?.profileVisible && !allTabsHidden && (
        <IonFooter>
          <IonTabBar slot="bottom" selectedTab={segment}>
            {profileInfo?.visBudgets && (
              <IonTabButton
                tab="budgets"
                selected={segment === 'budgets'}
                onClick={() =>
                  navigate(
                    ROUTES.PROFILE_BUDGETS.replace(':username', username),
                  )
                }
              >
                <Icon ionIcon={walletOutline} />
                <IonLabel>Budgets</IonLabel>
              </IonTabButton>
            )}
            {profileInfo?.visThemes && (
              <IonTabButton
                tab="themes"
                selected={segment === 'themes'}
                onClick={() =>
                  navigate(ROUTES.PROFILE_THEMES.replace(':username', username))
                }
              >
                <Icon ionIcon={colorPaletteOutline} />
                <IonLabel>Themes</IonLabel>
              </IonTabButton>
            )}
            {profileInfo?.visIconSets && (
              <IonTabButton
                tab="iconSets"
                selected={segment === 'iconSets'}
                onClick={() =>
                  navigate(
                    ROUTES.PROFILE_ICON_SETS.replace(':username', username),
                  )
                }
              >
                <Icon ionIcon={imagesOutline} />
                <IonLabel>Icon Sets</IonLabel>
              </IonTabButton>
            )}
            {isOwnProfile && (
              <IonTabButton
                tab="lists"
                selected={segment === 'lists'}
                onClick={() =>
                  navigate(ROUTES.PROFILE_LISTS.replace(':username', username))
                }
              >
                <Icon ionIcon={globeOutline} />
                <IonLabel>Published</IonLabel>
              </IonTabButton>
            )}
          </IonTabBar>
        </IonFooter>
      )}

      {/* Profile Edit Modal - only for own profile */}
      {isOwnProfile && currentUserProfile.profile && (
        <ProfileEditModal
          isOpen={isEditModalOpen}
          onClose={handleEditModalClose}
          profile={currentUserProfile.profile}
          onSave={handleProfileSave}
        />
      )}

      {/* Theme View Modal - read-only view of theme */}
      {viewingThemeId && (
        <ThemeEditModal
          isOpen={!!viewingThemeId}
          themeId={viewingThemeId}
          isOwner={false}
          onClose={() => setViewingThemeId(null)}
          onSave={async () => {}}
        />
      )}

      {/* Icon Set View Modal - read-only view of icon set */}
      {viewingIconSetId &&
        (() => {
          const viewingIconSet = iconSets.find(
            (is) => is.id === viewingIconSetId,
          );
          return (
            <IconSetEditModal
              isOpen={!!viewingIconSetId}
              iconSetId={viewingIconSetId}
              initialData={
                viewingIconSet
                  ? {
                      nm: viewingIconSet.nm,
                      icnStyle: viewingIconSet.icnStyle,
                      lineThk: viewingIconSet.lineThk,
                      cornerSmoothing: viewingIconSet.cornerSmoothing,
                    }
                  : undefined
              }
              readOnly={true}
              onClose={() => setViewingIconSetId(null)}
              onSave={async () => {}}
            />
          );
        })()}
    </>
  );
};

export default ProfilePage;
