/**
 * ThemesPage - Manage user themes
 *
 * Features:
 * - List user's themes, templates, and community themes
 * - Create new themes
 * - Edit existing themes
 * - Copy community/template themes
 * - Visual theme cards for community browsing
 */

import React, { useState, useCallback, useEffect, useMemo } from 'react';
import {
  IonContent,
  IonSegment,
  IonSegmentButton,
  IonLabel,
  IonToolbar,
  IonButton,
  IonIcon,
  useIonToast,
} from '@ionic/react';
import { refreshOutline } from 'ionicons/icons';
import { useAppHeaderConfig } from '@/core/components/AppHeader/AppHeaderContext';
import { DataGrid, DataGridColumn } from '@/core/components/DataGrid/DataGrid';
import EmptyListMessage from '@/core/components/EmptyListMessage';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import { useSearch } from '@/core/hooks/useSearch';
import { ThemeApiService } from '@/services/api/entities/ThemeApiService';
import { ThemeEditModal } from '../components/ThemeEditModal';
import { ThemeCard } from '../components/ThemeCard';
import ThemesToolbar from '../components/ThemesToolbar';
import type { ThemeListItem } from '@my-eb-app/shared/schemas/budget-tracker';
import './ThemesPage.scss';

type ThemeSegment = 'my' | 'templates' | 'community';

type SortOption = 'popular' | 'copies' | 'likes' | 'recent';

const ThemesPage: React.FC = () => {
  const { setConfig } = useAppHeaderConfig();
  const themeApi = ThemeApiService.getInstance();
  const [presentToast] = useIonToast();

  // State
  const [segment, setSegment] = useState<ThemeSegment>('my');
  const [themes, setThemes] = useState<ThemeListItem[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedTheme, setSelectedTheme] = useState<ThemeListItem | null>(null);
  const [editingThemeId, setEditingThemeId] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [sortBy, setSortBy] = useState<SortOption>('popular');
  const [likedThemes, setLikedThemes] = useState<Set<string>>(new Set());

  // Fetch themes based on segment
  const fetchThemes = useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      let result: ThemeListItem[];

      switch (segment) {
        case 'my': {
          const myResponse = await themeApi.list();
          result = myResponse.themes;
          break;
        }
        case 'templates': {
          const templateResponse = await themeApi.templates();
          result = templateResponse.templates;
          break;
        }
        case 'community': {
          const communityResponse = await themeApi.community({ sortBy });
          result = communityResponse.themes;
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

  // Load themes on mount and segment change
  useEffect(() => {
    fetchThemes();
  }, [fetchThemes]);

  // Search functionality
  const { searchQuery, handleSearch, itemsToDisplay, filteredCount } = useSearch({
    items: themes || [],
    searchFields: [{ field: 'nm' }, { field: 'desc' }],
  });

  // Segment control for AppHeader
  const segmentControl = useMemo(
    () => (
      <IonToolbar>
        <IonSegment
          value={segment}
          onIonChange={(e) => setSegment(e.detail.value as ThemeSegment)}
        >
          <IonSegmentButton value="my">
            <IonLabel>My Themes</IonLabel>
          </IonSegmentButton>
          <IonSegmentButton value="templates">
            <IonLabel>Templates</IonLabel>
          </IonSegmentButton>
          <IonSegmentButton value="community">
            <IonLabel>Community</IonLabel>
          </IonSegmentButton>
        </IonSegment>
      </IonToolbar>
    ),
    [segment],
  );

  // Configure AppHeader with search and segment control
  useEffect(() => {
    setConfig({
      onSearch: handleSearch,
      searchQuery,
      filteredCount,
      additionalToolbar: segmentControl,
    });
  }, [handleSearch, searchQuery, filteredCount, segmentControl, setConfig]);

  // Clear config on unmount
  useEffect(() => {
    return () => {
      setConfig({});
    };
  }, [setConfig]);

  // Grid columns
  const columns: DataGridColumn[] = useMemo(
    () => [
      {
        key: 'nm',
        field: 'nm',
        headerName: 'Name',
        flex: 2,
      },
      {
        key: 'desc',
        field: 'desc',
        headerName: 'Description',
        flex: 2,
      },
      {
        key: 'ai',
        field: 'ai',
        headerName: 'AI',
        width: 60,
        valueFormatter: (params) => (params.value ? 'Yes' : ''),
      },
      {
        key: 'pub',
        field: 'pub',
        headerName: 'Published',
        width: 90,
        valueFormatter: (params) => (params.value ? 'Yes' : ''),
      },
      {
        key: 'likeCnt',
        field: 'likeCnt',
        headerName: 'Likes',
        width: 70,
        align: 'right',
      },
    ],
    [],
  );

  // Handlers
  const handleRowClick = useCallback((row: Record<string, unknown> | null) => {
    setSelectedTheme(row as ThemeListItem | null);
  }, []);

  const handleRowDoubleClick = useCallback((row: Record<string, unknown>) => {
    const theme = row as ThemeListItem;
    setEditingThemeId(theme.id);
  }, []);

  const handleCreate = useCallback(() => {
    setIsCreating(true);
    setEditingThemeId('new');
  }, []);

  const handleModalClose = useCallback(() => {
    setEditingThemeId(null);
    setIsCreating(false);
    fetchThemes();
  }, [fetchThemes]);

  // Copy a community theme
  const handleCopyTheme = useCallback(
    async (themeId: string) => {
      try {
        await themeApi.copy(themeId);
        presentToast({
          message: 'Theme copied to your collection',
          duration: 2000,
          color: 'success',
        });
        // Refresh if on my themes tab
        if (segment === 'my') {
          fetchThemes();
        }
      } catch (err) {
        console.error('Error copying theme:', err);
        presentToast({
          message: 'Failed to copy theme',
          duration: 2000,
          color: 'danger',
        });
      }
    },
    [themeApi, presentToast, segment, fetchThemes],
  );

  // Like/unlike a theme
  const handleLikeTheme = useCallback(
    async (themeId: string, shouldLike: boolean) => {
      try {
        if (shouldLike) {
          await themeApi.toggleLike(themeId);
          setLikedThemes((prev) => new Set([...prev, themeId]));
        } else {
          await themeApi.toggleLike(themeId);
          setLikedThemes((prev) => {
            const next = new Set(prev);
            next.delete(themeId);
            return next;
          });
        }
      } catch (err) {
        console.error('Error toggling like:', err);
        presentToast({
          message: 'Failed to update like',
          duration: 2000,
          color: 'danger',
        });
      }
    },
    [themeApi, presentToast],
  );

  // Handle card click - open for editing/viewing
  const handleCardClick = useCallback((theme: ThemeListItem) => {
    setEditingThemeId(theme.id);
  }, []);

  // Loading state
  if (loading && !themes) {
    return <DelayedSpinner delay={500} />;
  }

  // Error state
  if (error) {
    return (
      <IonContent>
        <EmptyListMessage
          listName="Themes"
          description={error}
        />
        <div className="ion-padding ion-text-center">
          <IonButton onClick={fetchThemes}>
            <IonIcon slot="start" icon={refreshOutline} />
            Retry
          </IonButton>
        </div>
      </IonContent>
    );
  }

  const isOwner = segment === 'my';

  return (
    <>
      <div
        className="page-layout"
        style={{ height: '100%', display: 'flex', flexDirection: 'column' }}
      >
        <ThemesToolbar
          segment={segment}
          sortBy={sortBy}
          loading={loading}
          onSortChange={setSortBy}
          onRefresh={fetchThemes}
          onCreate={handleCreate}
        />

        {/* Grid or Empty State */}
        {itemsToDisplay.length === 0 ? (
          searchQuery.trim() ? (
            <EmptyListMessage
              listName="Results"
              description="No themes match your search query."
            />
          ) : (
            <EmptyListMessage
              listName="Themes"
              description={
                segment === 'my'
                  ? 'Create your first theme to customize the app appearance.'
                  : segment === 'templates'
                    ? 'No templates available yet.'
                    : 'No community themes found. Be the first to publish a theme!'
              }
            />
          )
        ) : segment === 'community' || segment === 'templates' ? (
          // Use visual cards for community and templates
          <div className="theme-cards-grid" style={{ flex: 1, overflow: 'auto' }}>
            {itemsToDisplay.map((theme) => (
              <ThemeCard
                key={theme.id}
                theme={theme}
                isOwner={false}
                isLiked={likedThemes.has(theme.id)}
                onCopy={handleCopyTheme}
                onLike={handleLikeTheme}
                onClick={handleCardClick}
              />
            ))}
          </div>
        ) : (
          // Use data grid for user's own themes
          <div className="grid-container" style={{ flex: 1, overflow: 'hidden' }}>
            <DataGrid
              columns={columns}
              rows={itemsToDisplay}
              selectedRow={selectedTheme}
              onRowClick={handleRowClick}
              onRowDoubleClick={handleRowDoubleClick}
              disableDragging
              gridId="themes-grid"
            />
          </div>
        )}
      </div>

      {/* Edit Modal */}
      {editingThemeId && (
        <ThemeEditModal
          isOpen={!!editingThemeId}
          themeId={isCreating ? null : editingThemeId}
          isOwner={isOwner}
          onClose={handleModalClose}
        />
      )}
    </>
  );
};

export default ThemesPage;
