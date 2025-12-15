/**
 * ProfilePage - Public creator profile page
 *
 * Features:
 * - View a creator's public profile
 * - Display profile info (avatar, bio)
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
  IonIcon,
  IonLabel,
  IonButton,
  IonToolbar,
  IonButtons,
  IonSelect,
  IonSelectOption,
  useIonToast,
} from '@ionic/react';
import { useParams, useHistory } from 'react-router-dom';
import {
  imagesOutline,
  colorPaletteOutline,
  arrowBack,
  pencilOutline,
  personCircleOutline,
  cloudDownloadOutline,
  star,
  starOutline,
} from 'ionicons/icons';
import { useAppHeaderConfig } from '@/core/components/AppHeader/AppHeaderContext';
import EmptyListMessage from '@/core/components/EmptyListMessage';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import { ProfileApiService } from '@/services/api/entities/ProfileApiService';
import { IconSetApiService } from '@/services/api/entities/IconSetApiService';
import { ROUTES } from '@/core/features/app/Routes';
import { useCurrentUserProfile } from '@/core/features/user-account/hooks/useCurrentUserProfile';
import { ProfileEditModal } from '@/core/features/user-account/components/ProfileEditModal';
import { IconSetDownloadService } from '@/services/IconSetDownloadService';
import { ThemeBackupRestoreService } from '@/services/ThemeBackupRestoreService';
import { ThemeApiService } from '@/services/api/entities/ThemeApiService';
import IconSetsGrid from '../components/IconSetsGrid';
import ThemesGrid from '../components/ThemesGrid';
import type {
  IconSetListItem,
  ThemeListItem,
} from '@my-eb-app/shared/schemas/budget-tracker';
import './ProfilePage.scss';

type ProfileSegment = 'iconSets' | 'themes';

interface ProfileIconSet extends IconSetListItem {
  isLiked?: boolean;
  dlCnt?: number;
}

type ProfileTheme = ThemeListItem;

interface ProfileInfo {
  username: string;
  displayName: string | null;
  bio: string | null;
  avatar: string | null;
}

const ProfilePage: React.FC = () => {
  const { username } = useParams<{ username: string }>();
  const history = useHistory();
  const { setConfig } = useAppHeaderConfig();
  const [presentToast] = useIonToast();

  const profileApi = ProfileApiService.getInstance();

  // Current user's profile (for checking if viewing own profile)
  const currentUserProfile = useCurrentUserProfile();

  // Check if this is the user's own profile
  const isOwnProfile = useMemo(() => {
    if (!currentUserProfile.profile?.username || !username) return false;
    return (
      currentUserProfile.profile.username.toLowerCase() ===
      username.toLowerCase()
    );
  }, [currentUserProfile.profile?.username, username]);

  // API services
  const iconSetApi = IconSetApiService.getInstance();
  const themeApi = ThemeApiService.getInstance();

  // State
  const [segment, setSegment] = useState<ProfileSegment>('themes');
  const [iconSets, setIconSets] = useState<ProfileIconSet[]>([]);
  const [themes, setThemes] = useState<ProfileTheme[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedIconSet, setSelectedIconSet] = useState<ProfileIconSet | null>(
    null,
  );
  const [selectedTheme, setSelectedTheme] = useState<ProfileTheme | null>(null);
  const [profileInfo, setProfileInfo] = useState<ProfileInfo | null>(null);
  const [showBookmarkedOnly, setShowBookmarkedOnly] = useState(false);
  const [sortBy, setSortBy] = useState<'recent' | 'likes'>('recent');

  // Edit modal state
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);

  // Configure header with edit button if own profile
  useEffect(() => {
    setConfig({
      featureName: 'Profile',
      contextName: `@${username}`,
      onSearch: undefined,
      extraButtons: isOwnProfile ? (
        <IonButton
          onClick={() => setIsEditModalOpen(true)}
          aria-label="Edit profile"
          title="Edit profile"
        >
          <IonIcon slot="icon-only" icon={pencilOutline} />
        </IonButton>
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
        displayName: response.displayName,
        bio: response.bio,
        avatar: response.avatar,
      });
      setIconSets(response.iconSets);
      setThemes(response.themes);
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

  // Handle profile edit close - refresh data if own profile
  const handleEditModalClose = useCallback(() => {
    setIsEditModalOpen(false);
    if (isOwnProfile) {
      loadProfile();
      currentUserProfile.refresh();
    }
  }, [isOwnProfile, loadProfile, currentUserProfile]);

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
        setIconSets((prev) =>
          prev.map((item) =>
            item.id === iconSet.id
              ? {
                  ...item,
                  isLiked: !item.isLiked,
                  likeCnt: item.isLiked
                    ? (item.likeCnt || 1) - 1
                    : (item.likeCnt || 0) + 1,
                }
              : item,
          ),
        );
      } catch {
        presentToast({
          message: 'Failed to update like',
          duration: 2000,
          color: 'danger',
        });
      }
    },
    [username, profileApi, presentToast],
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
        setThemes((prev) =>
          prev.map((item) =>
            item.id === theme.id
              ? {
                  ...item,
                  isLiked: !item.isLiked,
                  likeCnt: item.isLiked
                    ? (item.likeCnt || 1) - 1
                    : (item.likeCnt || 0) + 1,
                }
              : item,
          ),
        );
      } catch {
        presentToast({
          message: 'Failed to update like',
          duration: 2000,
          color: 'danger',
        });
      }
    },
    [username, profileApi, presentToast],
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
      } catch {
        presentToast({
          message: 'Failed to update bookmark',
          duration: 2000,
          color: 'danger',
        });
      }
    },
    [iconSetApi, presentToast],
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
      } catch {
        presentToast({
          message: 'Failed to update bookmark',
          duration: 2000,
          color: 'danger',
        });
      }
    },
    [themeApi, presentToast],
  );

  // Navigate to icon set detail
  const handleOpenIconSet = useCallback(
    (iconSet: ProfileIconSet) => {
      history.push(ROUTES.ICON_SET_DETAIL.replace(':iconSetId', iconSet.id));
    },
    [history],
  );

  // Download handlers
  const handleDownloadTheme = useCallback(async () => {
    if (!selectedTheme) return;
    try {
      const themeApi = ThemeApiService.getInstance();
      const response = await themeApi.get(selectedTheme.id);
      const backupService = new ThemeBackupRestoreService();
      await backupService.createBackup(response.theme);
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
  }, [selectedTheme, presentToast]);

  const handleDownloadIconSet = useCallback(async () => {
    if (!selectedIconSet) return;
    try {
      const downloadService = new IconSetDownloadService();
      await downloadService.download(selectedIconSet.id);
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
  }, [selectedIconSet, presentToast]);

  // Filter items based on bookmark filter
  const filteredIconSets = useMemo(() => {
    if (!showBookmarkedOnly) return iconSets;
    return iconSets.filter((item) => item.isBookmarked);
  }, [iconSets, showBookmarkedOnly]);

  const filteredThemes = useMemo(() => {
    if (!showBookmarkedOnly) return themes;
    return themes.filter((item) => item.isBookmarked);
  }, [themes, showBookmarkedOnly]);

  // Render profile header
  const renderProfileHeader = () => {
    if (!profileInfo) return null;

    return (
      <div className="profile-page__header">
        <div className="profile-page__avatar">
          {profileInfo.avatar ? (
            <img
              src={profileInfo.avatar}
              alt={`${profileInfo.username}'s avatar`}
            />
          ) : (
            <IonIcon icon={personCircleOutline} />
          )}
        </div>
        <div className="profile-page__info">
          <h2 className="profile-page__username">@{profileInfo.username}</h2>
          {profileInfo.displayName && (
            <p className="profile-page__display-name">
              {profileInfo.displayName}
            </p>
          )}
          {profileInfo.bio && (
            <p className="profile-page__bio">{profileInfo.bio}</p>
          )}
        </div>
      </div>
    );
  };

  // Render toolbar based on segment (matches community toolbar style)
  const renderToolbar = () => {
    const items = segment === 'iconSets' ? iconSets : themes;
    if (items.length === 0) return null;

    const downloadHandler = segment === 'iconSets' ? handleDownloadIconSet : handleDownloadTheme;
    const selectedItem = segment === 'iconSets' ? selectedIconSet : selectedTheme;

    return (
      <IonToolbar>
        <IonButtons slot="start">
          <IonButton
            onClick={downloadHandler}
            disabled={!selectedItem}
            title={segment === 'iconSets' ? 'Download Icon Set' : 'Download Theme'}
            aria-label={segment === 'iconSets' ? 'Download Icon Set' : 'Download Theme'}
          >
            <IonIcon slot="icon-only" icon={cloudDownloadOutline} />
          </IonButton>
          <IonButton
            onClick={() => setShowBookmarkedOnly(!showBookmarkedOnly)}
            color={showBookmarkedOnly ? 'warning' : undefined}
            title={showBookmarkedOnly ? 'Show All' : 'Show Bookmarked Only'}
          >
            <IonIcon slot="icon-only" icon={showBookmarkedOnly ? star : starOutline} />
          </IonButton>
          <IonSelect
            value={sortBy}
            onIonChange={(e) => setSortBy(e.detail.value)}
            interface="popover"
            className="sort-select"
          >
            <IonSelectOption value="recent">Most Recent</IonSelectOption>
            <IonSelectOption value="likes">Most Liked</IonSelectOption>
          </IonSelect>
        </IonButtons>
      </IonToolbar>
    );
  };

  // Render grid content using reusable grid components
  const renderGridContent = () => {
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

      if (filteredIconSets.length === 0 && showBookmarkedOnly) {
        return (
          <EmptyListMessage
            listName="Results"
            description={`0 of ${iconSets.length} icon sets are bookmarked.`}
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
          onRowDoubleClick={handleOpenIconSet}
          onOpenIconSet={handleOpenIconSet}
          onToggleBookmark={handleToggleIconSetBookmark}
          onToggleLike={handleToggleIconSetLike}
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

    if (filteredThemes.length === 0 && showBookmarkedOnly) {
      return (
        <EmptyListMessage
          listName="Results"
          description={`0 of ${themes.length} themes are bookmarked.`}
          showToolbarTip={false}
        />
      );
    }

    return (
      <ThemesGrid
        themes={filteredThemes}
        selectedTheme={selectedTheme}
        segment="community"
        onRowClick={(theme) => setSelectedTheme(theme)}
        onRowDoubleClick={() => {}} // Themes don't have a detail page
        onOpenTheme={() => {}} // Themes don't have a detail page
        onToggleBookmark={handleToggleThemeBookmark}
        onToggleLike={handleToggleThemeLike}
      />
    );
  };

  // Render content
  const renderContent = () => {
    if (loading) {
      return <DelayedSpinner delay={200} />;
    }

    if (error) {
      return (
        <>
          <EmptyListMessage
            listName="Profile"
            description={
              error === 'Profile not found'
                ? 'Profile not found'
                : 'Error loading profile'
            }
            showToolbarTip={false}
          />
          <div className="ion-padding ion-text-center">
            <IonButton onClick={() => history.goBack()}>
              <IonIcon slot="start" icon={arrowBack} />
              Go Back
            </IonButton>
          </div>
        </>
      );
    }

    return (
      <>
        {renderProfileHeader()}
        {renderToolbar()}
        <div className="profile-page__grid">{renderGridContent()}</div>
      </>
    );
  };

  return (
    <>
      <IonContent className="profile-page">
        <div className="profile-page__content">{renderContent()}</div>
      </IonContent>

      <IonFooter>
        <IonTabBar>
          <IonTabButton
            tab="themes"
            selected={segment === 'themes'}
            onClick={() => setSegment('themes')}
          >
            <IonIcon icon={colorPaletteOutline} />
            <IonLabel>Themes ({themes.length})</IonLabel>
          </IonTabButton>
          <IonTabButton
            tab="iconSets"
            selected={segment === 'iconSets'}
            onClick={() => setSegment('iconSets')}
          >
            <IonIcon icon={imagesOutline} />
            <IonLabel>Icon Sets ({iconSets.length})</IonLabel>
          </IonTabButton>
        </IonTabBar>
      </IonFooter>

      {/* Profile Edit Modal - only for own profile */}
      {isOwnProfile && currentUserProfile.profile && (
        <ProfileEditModal
          isOpen={isEditModalOpen}
          onClose={handleEditModalClose}
          profile={currentUserProfile.profile}
          onSave={currentUserProfile.updateProfile}
          onUploadAvatar={currentUserProfile.uploadAvatar}
          onDeleteAvatar={currentUserProfile.deleteAvatar}
        />
      )}

    </>
  );
};

export default ProfilePage;
