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
} from '@ionic/react';
import { add, cloudDownloadOutline, cloudUploadOutline, eyeOutline, globeOutline, reorderFourSharp, star, starOutline } from 'ionicons/icons';
import type { ThemeListItem } from '@my-eb-app/shared/schemas/budget-tracker';
import CommunitySortSelect, { CommunitySortOption } from './CommunitySortSelect';

type ThemeSegment = 'my' | 'community';
type SortOption = CommunitySortOption;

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
  /** View theme (for community themes - read-only) */
  onView?: () => void;
  /** Toggle bookmark filter (show only bookmarked items) */
  onToggleBookmarkFilter?: () => void;
  /** Open grid settings dialog */
  onOpenGridSettings?: () => void;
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
  onView,
  onToggleBookmarkFilter,
  onOpenGridSettings,
}) => {
  const isPublished = selectedTheme?.pub ?? false;
  const isRevoked = selectedTheme?.revoked ?? false;
  return (
    <IonToolbar>
      <IonButtons slot="start">
        <IonButton onClick={onOpenGridSettings} title="Grid Settings" aria-label="Grid Settings">
          <IonIcon
            slot="icon-only"
            icon={reorderFourSharp}
            style={{ transform: 'rotate(90deg)' }}
          />
        </IonButton>
        <IonButton
          onClick={onBackup}
          disabled={!selectedTheme}
          title="Download Theme"
          aria-label="Download Theme"
        >
          <IonIcon slot="icon-only" icon={cloudDownloadOutline} />
        </IonButton>
        {segment === 'community' && onView && (
          <IonButton
            onClick={onView}
            disabled={!selectedTheme}
            title="View Theme"
            aria-label="View Theme"
          >
            <IonIcon slot="icon-only" icon={eyeOutline} />
          </IonButton>
        )}
        {segment === 'my' && (
          <IonButton
            onClick={onRestore}
            title="Restore Theme"
            aria-label="Restore Theme"
          >
            <IonIcon slot="icon-only" icon={cloudUploadOutline} />
          </IonButton>
        )}
      </IonButtons>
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
          <CommunitySortSelect
            value={sortBy}
            onChange={onSortChange}
            disabled={itemCount === 0}
          />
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
                disabled={!selectedTheme || isPublished}
                title={isPublished ? 'Already published' : 'Publish Theme'}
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
