/**
 * IconSetsPage - Manage custom icon sets (Premium only)
 *
 * Features:
 * - List user's icon sets
 * - Create new icon sets (name/description only)
 * - Navigate to detail page for icon management
 * - Publish icon sets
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
  useIonAlert,
  useIonToast,
} from '@ionic/react';
import { refreshOutline } from 'ionicons/icons';
import { useHistory } from 'react-router';
import { useAppHeaderConfig } from '@/core/components/AppHeader/AppHeaderContext';
import EmptyListMessage from '@/core/components/EmptyListMessage';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import { useSearch } from '@/core/hooks/useSearch';
import { IconSetApiService } from '@/services/api/entities/IconSetApiService';
import { IconSetEditModal } from '../components/IconSetEditModal';
import IconSetsToolbar from '../components/IconSetsToolbar';
import IconSetsGrid from '../components/IconSetsGrid';
import { ROUTES } from '@/core/features/app/Routes';
import type { IconSetListItem } from '@my-eb-app/shared/schemas/budget-tracker';
import './IconSetsPage.scss';

type IconSetSegment = 'my' | 'community';

const IconSetsPage: React.FC = () => {
  const { setConfig } = useAppHeaderConfig();
  const history = useHistory();
  const iconSetApi = IconSetApiService.getInstance();
  const [presentAlert] = useIonAlert();
  const [presentToast] = useIonToast();

  // State
  const [segment, setSegment] = useState<IconSetSegment>('my');
  const [iconSets, setIconSets] = useState<IconSetListItem[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedIconSet, setSelectedIconSet] = useState<IconSetListItem | null>(null);
  const [editingIconSetId, setEditingIconSetId] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);

  // Fetch icon sets based on segment
  const fetchIconSets = useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      let result: IconSetListItem[];

      switch (segment) {
        case 'my': {
          const myResponse = await iconSetApi.list();
          result = myResponse.iconSets;
          break;
        }
        case 'community': {
          const communityResponse = await iconSetApi.community({});
          result = communityResponse.iconSets;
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
  }, [segment, iconSetApi]);

  // Load icon sets on mount and segment change
  useEffect(() => {
    fetchIconSets();
  }, [fetchIconSets]);

  // Search functionality
  const { searchQuery, handleSearch, itemsToDisplay, filteredCount } = useSearch({
    items: iconSets || [],
    searchFields: [{ field: 'nm' }, { field: 'desc' }],
  });

  // Segment control for AppHeader
  const segmentControl = useMemo(
    () => (
      <IonToolbar>
        <IonSegment
          value={segment}
          onIonChange={(e) => setSegment(e.detail.value as IconSetSegment)}
        >
          <IonSegmentButton value="my">
            <IonLabel>My Icon Sets</IonLabel>
          </IonSegmentButton>
          <IonSegmentButton value="community">
            <IonLabel>Community</IonLabel>
          </IonSegmentButton>
        </IonSegment>
      </IonToolbar>
    ),
    [segment],
  );

  // Configure AppHeader with search, segment control, and selected icon set name
  useEffect(() => {
    setConfig({
      onSearch: handleSearch,
      searchQuery,
      filteredCount,
      additionalToolbar: segmentControl,
      contextName: selectedIconSet?.nm,
    });
  }, [handleSearch, searchQuery, filteredCount, segmentControl, setConfig, selectedIconSet?.nm]);

  // Clear config on unmount
  useEffect(() => {
    return () => {
      setConfig({});
    };
  }, [setConfig]);

  // Navigate to icon set detail page
  const handleOpenIconSet = useCallback(
    (iconSet: IconSetListItem) => {
      history.push(ROUTES.ICON_SET_DETAIL.replace(':iconSetId', iconSet.id));
    },
    [history],
  );

  // Handlers
  const handleRowClick = useCallback((iconSet: IconSetListItem | null) => {
    setSelectedIconSet(iconSet);
  }, []);

  const handleRowDoubleClick = useCallback((iconSet: IconSetListItem) => {
    setEditingIconSetId(iconSet.id);
  }, []);

  const handleCreate = useCallback(() => {
    setIsCreating(true);
    setEditingIconSetId('new');
  }, []);

  const handleModalClose = useCallback(() => {
    setEditingIconSetId(null);
    setIsCreating(false);
    fetchIconSets();
  }, [fetchIconSets]);

  const handleIconSetCreated = useCallback(
    (iconSetId: string) => {
      // Navigate to the newly created icon set's detail page
      history.push(ROUTES.ICON_SET_DETAIL.replace(':iconSetId', iconSetId));
    },
    [history],
  );

  // Delete handler with confirmation
  const handleDelete = useCallback(async () => {
    if (!selectedIconSet) return;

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
  }, [selectedIconSet, iconSetApi, fetchIconSets, presentAlert, presentToast]);

  // Edit handler
  const handleEdit = useCallback(() => {
    if (!selectedIconSet) return;
    setEditingIconSetId(selectedIconSet.id);
  }, [selectedIconSet]);

  // Publish/unpublish handler
  const handlePublish = useCallback(async () => {
    if (!selectedIconSet) return;

    const isPublished = selectedIconSet.pub;
    const action = isPublished ? 'unpublish' : 'publish';

    await presentAlert({
      header: isPublished ? 'Unpublish Icon Set' : 'Publish Icon Set',
      message: isPublished
        ? `Are you sure you want to unpublish "${selectedIconSet.nm}"? It will no longer be visible in the community.`
        : `Are you sure you want to publish "${selectedIconSet.nm}"? It will be visible to all users in the community.`,
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        {
          text: isPublished ? 'Unpublish' : 'Publish',
          handler: async () => {
            try {
              await iconSetApi.setPublished(selectedIconSet.id, !isPublished);
              await fetchIconSets();
              await presentToast({
                message: `Icon set ${action}ed successfully`,
                color: 'success',
                duration: 2000,
              });
            } catch (error) {
              console.error(`Error ${action}ing icon set:`, error);
              await presentToast({
                message: `Failed to ${action} icon set: ${error instanceof Error ? error.message : 'Unknown error'}`,
                color: 'danger',
                duration: 3000,
              });
            }
          },
        },
      ],
    });
  }, [selectedIconSet, iconSetApi, fetchIconSets, presentAlert, presentToast]);

  // Loading state
  if (loading && !iconSets) {
    return <DelayedSpinner delay={500} />;
  }

  // Error state
  if (error) {
    return (
      <IonContent>
        <EmptyListMessage
          listName="Icon Sets"
          description={error}
        />
        <div className="ion-padding ion-text-center">
          <IonButton onClick={fetchIconSets}>
            <IonIcon slot="start" icon={refreshOutline} />
            Retry
          </IonButton>
        </div>
      </IonContent>
    );
  }

  return (
    <>
      <div
        className="page-layout"
        style={{ height: '100%', display: 'flex', flexDirection: 'column' }}
      >
        <IconSetsToolbar
          segment={segment}
          loading={loading}
          selectedIconSet={selectedIconSet}
          onCreate={handleCreate}
          onEdit={handleEdit}
          onDelete={handleDelete}
          onPublish={handlePublish}
        />

        {/* Grid or Empty State */}
        {itemsToDisplay.length === 0 ? (
          searchQuery.trim() ? (
            <EmptyListMessage
              listName="Results"
              description="No icon sets match your search query."
            />
          ) : (
            <EmptyListMessage
              listName="Icon Sets"
              description={
                segment === 'my'
                  ? 'Create your first icon set to customize icons.'
                  : 'No community icon sets found.'
              }
            />
          )
        ) : (
          <div className="grid-container" style={{ flex: 1, overflow: 'hidden' }}>
            <IconSetsGrid
              iconSets={itemsToDisplay}
              selectedIconSet={selectedIconSet}
              onRowClick={handleRowClick}
              onRowDoubleClick={handleRowDoubleClick}
              onOpenIconSet={handleOpenIconSet}
            />
          </div>
        )}
      </div>

      {/* Edit Modal */}
      {editingIconSetId && (
        <IconSetEditModal
          isOpen={!!editingIconSetId}
          iconSetId={isCreating ? null : editingIconSetId}
          onClose={handleModalClose}
          onCreated={handleIconSetCreated}
        />
      )}
    </>
  );
};

export default IconSetsPage;
