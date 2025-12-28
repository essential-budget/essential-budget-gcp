/**
 * ThemesToolbar - Toolbar for the themes page
 *
 * Features:
 * - Add theme button (triggers method selector)
 * - Edit/Delete buttons for selected theme
 * - Sort selector for community themes
 */

import React, { useState, useEffect } from 'react';
import {
  IonToolbar,
  IonButtons,
  IonButton,
  IonIcon,
} from '@ionic/react';
import { add, cloudDownloadOutline, cloudUploadOutline, eyeOutline, globeOutline, heart, heartOutline, reorderFourSharp, star, starOutline } from 'ionicons/icons';
import type { ThemeListItem } from '@my-eb-app/shared/schemas/budget-tracker';
import CommunitySortSelect, { CommunitySortOption } from './CommunitySortSelect';

type ThemeSegment = 'my' | 'community';
type SortOption = CommunitySortOption;

interface ThemesToolbarProps {
  segment: ThemeSegment;
  sortBy: SortOption;
  selectedTheme: ThemeListItem | null;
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
  /** Open grid settings dialog */
  onOpenGridSettings?: () => void;
  /** Toggle like on selected theme (community only) */
  onToggleLike?: () => void;
  /** Toggle bookmark on selected theme (community only) */
  onToggleBookmark?: () => void;
}

const ThemesToolbar: React.FC<ThemesToolbarProps> = ({
  segment,
  sortBy,
  selectedTheme,
  onSortChange,
  onShowMethodSelector,
  onEdit,
  onDelete,
  onBackup,
  onRestore,
  onPublish,
  onRevoke,
  onView,
  onOpenGridSettings,
  onToggleLike,
  onToggleBookmark,
}) => {
  const [isSmallPhone, setIsSmallPhone] = useState(
    typeof window !== 'undefined' && window.innerWidth < 480,
  );

  useEffect(() => {
    const handleResize = () => {
      setIsSmallPhone(window.innerWidth < 480);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const isPublished = selectedTheme?.pub ?? false;
  const isRevoked = selectedTheme?.revoked ?? false;
  const isLiked = selectedTheme?.isLiked ?? false;
  const isBookmarked = selectedTheme?.isBookmarked ?? false;

  const startButtons = (
    <>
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
      {segment === 'community' && (
        <CommunitySortSelect
          value={sortBy}
          onChange={onSortChange}
        />
      )}
    </>
  );

  const endButtons = (
    <>
      {segment === 'community' && (
        <>
          <IonButton
            onClick={onToggleLike}
            disabled={!selectedTheme}
            color={isLiked ? 'danger' : undefined}
            title={isLiked ? 'Unlike' : 'Like'}
            aria-label={isLiked ? 'Unlike' : 'Like'}
          >
            <IonIcon slot="icon-only" icon={isLiked ? heart : heartOutline} />
          </IonButton>
          <IonButton
            onClick={onToggleBookmark}
            disabled={!selectedTheme}
            color={isBookmarked ? 'warning' : undefined}
            title={isBookmarked ? 'Remove Bookmark' : 'Add Bookmark'}
            aria-label={isBookmarked ? 'Remove Bookmark' : 'Add Bookmark'}
          >
            <IonIcon slot="icon-only" icon={isBookmarked ? star : starOutline} />
          </IonButton>
        </>
      )}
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
    </>
  );

  // Small phone: Two compact toolbar rows with centered icons (My Themes only)
  if (isSmallPhone && segment === 'my') {
    return (
      <React.Fragment key="two-row">
        <IonToolbar className="compact-toolbar-row">
          <IonButtons>{startButtons}</IonButtons>
        </IonToolbar>
        <IonToolbar className="compact-toolbar-row">
          <IonButtons>{endButtons}</IonButtons>
        </IonToolbar>
      </React.Fragment>
    );
  }

  // Larger screens or community: Single toolbar
  return (
    <IonToolbar key="single-row">
      <IonButtons slot="start">{startButtons}</IonButtons>
      <IonButtons slot="end">{endButtons}</IonButtons>
    </IonToolbar>
  );
};

export default ThemesToolbar;
