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
  IonSelect,
  IonSelectOption,
} from '@ionic/react';
import { add, cloudDownloadOutline, cloudUploadOutline, globeOutline, star, starOutline } from 'ionicons/icons';
import type { ThemeListItem } from '@my-eb-app/shared/schemas/budget-tracker';

type ThemeSegment = 'my' | 'community';
type SortOption = 'popular' | 'likes' | 'recent';

interface ThemesToolbarProps {
  segment: ThemeSegment;
  sortBy: SortOption;
  itemCount: number;
  selectedTheme: ThemeListItem | null;
  showBookmarkedOnly: boolean;
  onSortChange: (sort: SortOption) => void;
  onShowMethodSelector: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onBackup: () => void;
  onRestore: () => void;
  onPublish?: () => void;
  onRevoke?: () => void;
  /** Toggle bookmark filter (show only bookmarked items) */
  onToggleBookmarkFilter?: () => void;
}

const ThemesToolbar: React.FC<ThemesToolbarProps> = ({
  segment,
  sortBy,
  itemCount,
  selectedTheme,
  showBookmarkedOnly,
  onSortChange,
  onShowMethodSelector,
  onEdit,
  onDelete,
  onBackup,
  onRestore,
  onPublish,
  onRevoke,
  onToggleBookmarkFilter,
}) => {
  const isPublished = selectedTheme?.pub ?? false;
  const isRevoked = selectedTheme?.revoked ?? false;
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
          {onToggleBookmarkFilter && (
            <IonButton
              onClick={onToggleBookmarkFilter}
              color={showBookmarkedOnly ? 'warning' : undefined}
              title={showBookmarkedOnly ? 'Show All' : 'Show Bookmarked Only'}
            >
              <IonIcon slot="icon-only" icon={showBookmarkedOnly ? star : starOutline} />
            </IonButton>
          )}
          <IonSelect
            value={sortBy}
            onIonChange={(e) => onSortChange(e.detail.value)}
            interface="popover"
            className="sort-select"
            disabled={itemCount === 0}
          >
            <IonSelectOption value="popular">Most Popular</IonSelectOption>
            <IonSelectOption value="recent">Most Recent</IonSelectOption>
            <IonSelectOption value="likes">Most Liked</IonSelectOption>
          </IonSelect>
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
              disabled={!selectedTheme || isRevoked}
              title={isRevoked ? 'Cannot edit revoked theme' : 'Edit Theme'}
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
              disabled={!selectedTheme || isRevoked}
              title={isRevoked ? 'Cannot delete revoked theme' : 'Delete Theme'}
              aria-label="Delete Theme"
            >
              <IonIcon
                className="lucide-icon"
                slot="icon-only"
                src="/assets/icons/trash.svg"
              />
            </IonButton>
            {onPublish && (
              <IonButton
                onClick={onPublish}
                disabled={!selectedTheme || isPublished || isRevoked}
                title={isRevoked ? 'Cannot publish revoked theme' : isPublished ? 'Already published' : 'Publish Theme'}
                aria-label="Publish Theme"
              >
                <IonIcon
                  className="lucide-icon"
                  slot="icon-only"
                  icon={globeOutline}
                />
              </IonButton>
            )}
            {onRevoke && (
              <IonButton
                onClick={onRevoke}
                disabled={!selectedTheme || isRevoked || isPublished}
                title={isRevoked ? 'Already revoked' : isPublished ? 'Cannot revoke published theme' : 'Revoke Theme'}
                aria-label="Revoke Theme"
              >
                <IonIcon className="lucide-icon" slot="icon-only" src="/assets/icons/user-lock.svg" />
              </IonButton>
            )}
          </>
        )}
      </IonButtons>
    </IonToolbar>
  );
};

export default ThemesToolbar;
