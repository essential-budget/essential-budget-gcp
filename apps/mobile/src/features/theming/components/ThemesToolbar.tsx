/**
 * ThemesToolbar - Toolbar for the themes page
 *
 * Features:
 * - Add theme button (triggers method selector)
 * - Edit/Delete buttons for selected theme
 * - Sort selector for community themes
 */

import React from 'react';
import {
  IonToolbar,
  IonButtons,
  IonButton,
  IonIcon,
  IonSpinner,
  IonSelect,
  IonSelectOption,
} from '@ionic/react';
import { add, cloudDownloadOutline, cloudUploadOutline } from 'ionicons/icons';
import type { ThemeListItem } from '@my-eb-app/shared/schemas/budget-tracker';

type ThemeSegment = 'my' | 'templates' | 'community';
type SortOption = 'popular' | 'copies' | 'likes' | 'recent';

interface ThemesToolbarProps {
  segment: ThemeSegment;
  sortBy: SortOption;
  loading: boolean;
  selectedTheme: ThemeListItem | null;
  onSortChange: (sort: SortOption) => void;
  onShowMethodSelector: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onBackup: () => void;
  onRestore: () => void;
}

const ThemesToolbar: React.FC<ThemesToolbarProps> = ({
  segment,
  sortBy,
  loading,
  selectedTheme,
  onSortChange,
  onShowMethodSelector,
  onEdit,
  onDelete,
  onBackup,
  onRestore,
}) => {
  return (
    <IonToolbar>
      {segment === 'my' && (
        <IonButtons slot="start">
          <IonButton
            onClick={onBackup}
            disabled={!selectedTheme}
            title="Backup Theme"
            aria-label="Backup Theme"
          >
            <IonIcon slot="icon-only" icon={cloudDownloadOutline} />
          </IonButton>
          <IonButton
            onClick={onRestore}
            title="Restore Theme"
            aria-label="Restore Theme"
          >
            <IonIcon slot="icon-only" icon={cloudUploadOutline} />
          </IonButton>
        </IonButtons>
      )}
      {segment === 'community' && (
        <IonButtons slot="start">
          <IonSelect
            value={sortBy}
            onIonChange={(e) => onSortChange(e.detail.value)}
            interface="popover"
            className="sort-select"
          >
            <IonSelectOption value="popular">Most Popular</IonSelectOption>
            <IonSelectOption value="recent">Most Recent</IonSelectOption>
            <IonSelectOption value="likes">Most Liked</IonSelectOption>
            <IonSelectOption value="copies">Most Copied</IonSelectOption>
          </IonSelect>
        </IonButtons>
      )}
      {loading && (
        <IonButtons slot="start">
          <IonSpinner name="crescent" />
        </IonButtons>
      )}
      <IonButtons slot="end">
        {segment === 'my' && (
          <>
            <IonButton onClick={onShowMethodSelector} title="New Theme">
              <IonIcon slot="icon-only" icon={add} />
            </IonButton>
            <IonButton
              onClick={onEdit}
              disabled={!selectedTheme}
              title="Edit Theme"
              aria-label="Edit Theme"
            >
              <IonIcon
                className="lucide-icon"
                slot="icon-only"
                src="/assets/icons/pencil.svg"
              />
            </IonButton>
            <IonButton
              onClick={onDelete}
              disabled={!selectedTheme}
              title="Delete Theme"
              aria-label="Delete Theme"
            >
              <IonIcon
                className="lucide-icon"
                slot="icon-only"
                src="/assets/icons/trash.svg"
              />
            </IonButton>
          </>
        )}
      </IonButtons>
    </IonToolbar>
  );
};

export default ThemesToolbar;
