/**
 * ProfilePage - Public creator profile page
 *
 * Features:
 * - View a creator's public profile
 * - Display profile info (avatar, bio)
 * - Tab with icon collections they've contributed to
 * - Tab with themes they've published
 * - Like icon sets and themes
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
} from 'ionicons/icons';
import { useAppHeaderConfig } from '@/core/components/AppHeader/AppHeaderContext';
import EmptyListMessage from '@/core/components/EmptyListMessage';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import { DataGrid, DataGridColumn } from '@/core/components/DataGrid';
import { ProfileApiService } from '@/services/api/entities/ProfileApiService';
import { ROUTES } from '@/core/features/app/Routes';
import { useCurrentUserProfile } from '@/core/features/user-account/hooks/useCurrentUserProfile';
import { ProfileEditModal } from '@/core/features/user-account/components/ProfileEditModal';
import { IconSetDownloadService } from '@/services/IconSetDownloadService';
import { ThemeBackupRestoreService } from '@/services/ThemeBackupRestoreService';
import { ThemeApiService } from '@/services/api/entities/ThemeApiService';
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

interface ProfileTheme extends ThemeListItem {
  creatorUn?: string;
  isLiked?: boolean;
}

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

  // Icon set grid columns
  const iconSetColumns: DataGridColumn[] = useMemo(
    () => [
      {
        key: 'nm',
        field: 'nm',
        headerName: 'Name',
        minWidth: 150,
        flex: 1,
      },
      {
        key: 'icnStyle',
        field: 'icnStyle',
        headerName: 'Style',
        minWidth: 100,
        width: 300,
      },
      {
        key: 'icnCnt',
        field: 'icnCnt',
        headerName: 'Icons',
        width: 80,
        align: 'right',
      },
      {
        key: 'likeCnt',
        field: 'likeCnt',
        headerName: 'Likes',
        width: 80,
        align: 'right',
      },
      {
        key: 'dlCnt',
        field: 'dlCnt',
        headerName: 'Downloads',
        width: 120,
        align: 'right',
      },
      {
        key: 'actions',
        width: 100,
        cellRenderer: 'ProfileActionsCellRenderer',
        cellRendererParams: {
          onToggleLike: (row: Record<string, unknown>) =>
            handleToggleIconSetLike(row as unknown as ProfileIconSet),
          onNavigate: (row: Record<string, unknown>) =>
            handleOpenIconSet(row as unknown as ProfileIconSet),
          isLikedField: 'isLiked',
          showNavigate: true,
        },
      },
    ],
    [handleToggleIconSetLike, handleOpenIconSet],
  );

  // Theme grid columns
  const themeColumns: DataGridColumn[] = useMemo(
    () => [
      {
        key: 'nm',
        field: 'nm',
        headerName: 'Name',
        minWidth: 150,
        flex: 1,
      },
      {
        key: 'desc',
        field: 'desc',
        headerName: 'Description',
        minWidth: 150,
        flex: 1,
      },
      {
        key: 'likeCnt',
        field: 'likeCnt',
        headerName: 'Likes',
        width: 80,
        align: 'right',
      },
      {
        key: 'dlCnt',
        field: 'dlCnt',
        headerName: 'Downloads',
        width: 120,
        align: 'right',
      },
      {
        key: 'actions',
        width: 60,
        cellRenderer: 'ProfileActionsCellRenderer',
        cellRendererParams: {
          onToggleLike: (row: Record<string, unknown>) =>
            handleToggleThemeLike(row as unknown as ProfileTheme),
          isLikedField: 'isLiked',
          showNavigate: false,
        },
      },
    ],
    [handleToggleThemeLike],
  );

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

  // Render toolbar based on segment
  const renderToolbar = () => {
    if (segment === 'iconSets' && iconSets.length > 0) {
      return (
        <IonToolbar>
          <IonButtons slot="start">
            <IonButton
              onClick={handleDownloadIconSet}
              disabled={!selectedIconSet}
              title="Download Icon Set"
              aria-label="Download Icon Set"
            >
              <IonIcon slot="icon-only" icon={cloudDownloadOutline} />
            </IonButton>
          </IonButtons>
        </IonToolbar>
      );
    }

    if (segment === 'themes' && themes.length > 0) {
      return (
        <IonToolbar>
          <IonButtons slot="start">
            <IonButton
              onClick={handleDownloadTheme}
              disabled={!selectedTheme}
              title="Download Theme"
              aria-label="Download Theme"
            >
              <IonIcon slot="icon-only" icon={cloudDownloadOutline} />
            </IonButton>
          </IonButtons>
        </IonToolbar>
      );
    }

    return null;
  };

  // Render grid content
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

      return (
        <DataGrid
          columns={iconSetColumns}
          rows={iconSets}
          selectedRow={selectedIconSet}
          onRowClick={(row) =>
            setSelectedIconSet(row as unknown as ProfileIconSet | null)
          }
          onRowDoubleClick={(row) =>
            handleOpenIconSet(row as unknown as ProfileIconSet)
          }
          disableDragging
          gridId="profile-icon-sets-grid"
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
      <DataGrid
        columns={themeColumns}
        rows={themes}
        selectedRow={selectedTheme}
        onRowClick={(row) =>
          setSelectedTheme(row as unknown as ProfileTheme | null)
        }
        disableDragging
        gridId="profile-themes-grid"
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
