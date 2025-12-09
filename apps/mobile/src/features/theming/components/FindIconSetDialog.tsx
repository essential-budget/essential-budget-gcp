/**
 * FindIconSetDialog - Dialog for discovering published icon sets
 *
 * Features:
 * - Search icon sets
 * - Sort by popular/recent/likes
 * - Preview icon sets
 * - Select icon set for use in theme
 */

import { useState, useCallback } from 'react';
import {
  IonModal,
  IonHeader,
  IonToolbar,
  IonTitle,
  IonButtons,
  IonButton,
  IonIcon,
  IonContent,
  IonSearchbar,
  IonSelect,
  IonSelectOption,
  IonItem,
  IonLabel,
  IonList,
  IonSpinner,
  IonChip,
} from '@ionic/react';
import { closeOutline, heartOutline, copyOutline } from 'ionicons/icons';
import { usePublishedIconSets } from '../hooks/usePublishedIconSets';
import type { IconSetListItem } from '@my-eb-app/shared/schemas/budget-tracker';
import './FindIconSetDialog.scss';

interface FindIconSetDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onSelect: (iconSetId: string) => void;
}

type SortOption = 'popular' | 'recent' | 'likes';

export function FindIconSetDialog({
  isOpen,
  onClose,
  onSelect,
}: FindIconSetDialogProps) {
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<SortOption>('popular');

  const { iconSets, loading, discover, loadMore, hasMore } = usePublishedIconSets({
    search,
    sort,
  });

  const handleSelect = useCallback(
    async (iconSet: IconSetListItem) => {
      // Discover the icon set (add to user's discovered list)
      await discover(iconSet.id);
      onSelect(iconSet.id);
    },
    [discover, onSelect],
  );

  const handleSearchChange = useCallback((value: string) => {
    setSearch(value);
  }, []);

  const handleClose = useCallback(() => {
    setSearch('');
    onClose();
  }, [onClose]);

  return (
    <IonModal isOpen={isOpen} onDidDismiss={handleClose}>
      <IonHeader>
        <IonToolbar>
          <IonTitle>Find Icon Sets</IonTitle>
          <IonButtons slot="end">
            <IonButton onClick={handleClose}>
              <IonIcon slot="icon-only" icon={closeOutline} />
            </IonButton>
          </IonButtons>
        </IonToolbar>
      </IonHeader>

      <IonContent className="find-icon-set-content">
        {/* Search bar */}
        <IonSearchbar
          value={search}
          onIonInput={(e) => handleSearchChange(e.detail.value || '')}
          placeholder="Search icon sets..."
          debounce={300}
        />

        {/* Sort selector */}
        <IonItem lines="none" className="sort-selector">
          <IonLabel>Sort by</IonLabel>
          <IonSelect
            value={sort}
            onIonChange={(e) => setSort(e.detail.value as SortOption)}
            interface="popover"
          >
            <IonSelectOption value="popular">Popular</IonSelectOption>
            <IonSelectOption value="recent">Recent</IonSelectOption>
            <IonSelectOption value="likes">Most Liked</IonSelectOption>
          </IonSelect>
        </IonItem>

        {/* Results list */}
        {loading && iconSets.length === 0 ? (
          <div className="loading-container">
            <IonSpinner name="crescent" />
          </div>
        ) : iconSets.length === 0 ? (
          <div className="empty-container">
            <p>No icon sets found</p>
          </div>
        ) : (
          <IonList className="icon-set-list">
            {iconSets.map((iconSet) => (
              <IonItem
                key={iconSet.id}
                button
                onClick={() => handleSelect(iconSet)}
                className="icon-set-item"
              >
                <div className="icon-set-info">
                  <div className="icon-set-header">
                    <span className="icon-set-name">{iconSet.nm}</span>
                    {iconSet.creatorUn && (
                      <span className="icon-set-creator">by @{iconSet.creatorUn}</span>
                    )}
                  </div>
                  {iconSet.desc && (
                    <p className="icon-set-description">{iconSet.desc}</p>
                  )}
                  <div className="icon-set-meta">
                    <IonChip outline>
                      <IonLabel>{iconSet.icnCnt} icons</IonLabel>
                    </IonChip>
                    <IonChip outline>
                      <IonIcon icon={heartOutline} />
                      <IonLabel>{iconSet.likeCnt}</IonLabel>
                    </IonChip>
                    <IonChip outline>
                      <IonIcon icon={copyOutline} />
                      <IonLabel>{iconSet.cpCnt}</IonLabel>
                    </IonChip>
                  </div>
                </div>
              </IonItem>
            ))}

            {/* Load more button */}
            {hasMore && (
              <IonItem button onClick={loadMore} disabled={loading} className="load-more">
                <IonLabel className="ion-text-center">
                  {loading ? <IonSpinner name="crescent" /> : 'Load More'}
                </IonLabel>
              </IonItem>
            )}
          </IonList>
        )}
      </IonContent>
    </IonModal>
  );
}
