/**
 * ProfilePage - Public creator profile page
 *
 * Features:
 * - View a creator's public profile
 * - Tab with icon collections they've contributed to
 * - Tab with themes they've published
 * - Like icon sets and themes
 * - See stats (likes, copies, downloads)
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
  useIonToast,
} from '@ionic/react';
import { useParams, useHistory } from 'react-router-dom';
import { imagesOutline, colorPaletteOutline, arrowBack } from 'ionicons/icons';
import { useAppHeaderConfig } from '@/core/components/AppHeader/AppHeaderContext';
import EmptyListMessage from '@/core/components/EmptyListMessage';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import { DataGrid, DataGridColumn } from '@/core/components/DataGrid';
import { ProfileApiService } from '@/services/api/entities/ProfileApiService';
import { ROUTES } from '@/core/features/app/Routes';
import type { IconSetListItem, ThemeListItem } from '@my-eb-app/shared/schemas/budget-tracker';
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

const ProfilePage: React.FC = () => {
  const { username } = useParams<{ username: string }>();
  const history = useHistory();
  const { setConfig } = useAppHeaderConfig();
  const [presentToast] = useIonToast();

  const profileApi = ProfileApiService.getInstance();

  // State
  const [segment, setSegment] = useState<ProfileSegment>('themes');
  const [iconSets, setIconSets] = useState<ProfileIconSet[]>([]);
  const [themes, setThemes] = useState<ProfileTheme[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedIconSet, setSelectedIconSet] = useState<ProfileIconSet | null>(null);
  const [selectedTheme, setSelectedTheme] = useState<ProfileTheme | null>(null);

  // Configure header
  useEffect(() => {
    setConfig({
      featureName: 'Profile',
      contextName: `@${username}`,
      onSearch: undefined,
    });

    return () => {
      setConfig({});
    };
  }, [username, setConfig]);

  // Load profile data
  const loadProfile = useCallback(async () => {
    if (!username) return;

    try {
      setLoading(true);
      setError(null);

      const response = await profileApi.getProfile(username);
      setIconSets(response.iconSets);
      setThemes(response.themes);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to load profile';
      setError(message);
    } finally {
      setLoading(false);
    }
  }, [username, profileApi]);

  useEffect(() => {
    loadProfile();
  }, [loadProfile]);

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
                  likeCnt: item.isLiked ? (item.likeCnt || 1) - 1 : (item.likeCnt || 0) + 1,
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
                  likeCnt: item.isLiked ? (item.likeCnt || 1) - 1 : (item.likeCnt || 0) + 1,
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
        key: 'cpCnt',
        field: 'cpCnt',
        headerName: 'Copies',
        width: 80,
        align: 'right',
      },
      {
        key: 'dlCnt',
        field: 'dlCnt',
        headerName: 'Downloads',
        width: 100,
        align: 'right',
      },
      {
        key: 'like-button',
        width: 60,
        cellRenderer: 'ButtonCellRenderer',
        cellRendererParams: {
          iconFunction: (row: Record<string, unknown>) =>
            (row as unknown as ProfileIconSet).isLiked ? 'heart' : 'heart-outline',
          ariaLabel: 'Toggle like',
          onClick: (row: Record<string, unknown>) =>
            handleToggleIconSetLike(row as unknown as ProfileIconSet),
        },
      },
    ],
    [handleToggleIconSetLike],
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
        key: 'cpCnt',
        field: 'cpCnt',
        headerName: 'Copies',
        width: 80,
        align: 'right',
      },
      {
        key: 'like-button',
        width: 60,
        cellRenderer: 'ButtonCellRenderer',
        cellRendererParams: {
          iconFunction: (row: Record<string, unknown>) =>
            (row as unknown as ProfileTheme).isLiked ? 'heart' : 'heart-outline',
          ariaLabel: 'Toggle like',
          onClick: (row: Record<string, unknown>) =>
            handleToggleThemeLike(row as unknown as ProfileTheme),
        },
      },
    ],
    [handleToggleThemeLike],
  );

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
            description={error === 'Profile not found' ? 'Profile not found' : 'Error loading profile'}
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
          onRowClick={(row) => setSelectedIconSet(row as unknown as ProfileIconSet | null)}
          onRowDoubleClick={(row) => handleOpenIconSet(row as unknown as ProfileIconSet)}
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
        onRowClick={(row) => setSelectedTheme(row as unknown as ProfileTheme | null)}
        disableDragging
        gridId="profile-themes-grid"
      />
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
    </>
  );
};

export default ProfilePage;
