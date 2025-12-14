/**
 * ThemePickerModal - Select a theme from user's themes or community
 *
 * Features:
 * - Tabs: "My" (user's themes) and "Community" (public themes)
 * - Search bar for community themes
 * - Radio selection with current theme pre-selected
 * - "Default Theme" option to use system default
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import {
  IonContent,
  IonSegment,
  IonSegmentButton,
  IonLabel,
  IonSearchbar,
  IonList,
  IonItem,
  IonRadioGroup,
  IonRadio,
  IonSpinner,
  IonIcon,
  IonButton,
  IonButtons,
  IonToolbar,
} from '@ionic/react';
import { heart, heartOutline, star, starOutline } from 'ionicons/icons';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { ThemeApiService } from '@/services/api/entities/ThemeApiService';
import type { ThemeListItem } from '@my-eb-app/shared/schemas/budget-tracker';

interface ThemePickerModalProps {
  isOpen: boolean;
  selectedId: string | null;
  onSelect: (themeId: string | null, themeName: string | null) => void;
  onClose: () => void;
}

type Segment = 'my' | 'community';

export function ThemePickerModal({
  isOpen,
  selectedId,
  onSelect,
  onClose,
}: ThemePickerModalProps) {
  const themeApi = useRef(ThemeApiService.getInstance());

  const [segment, setSegment] = useState<Segment>('my');
  const [searchQuery, setSearchQuery] = useState('');
  const [showBookmarkedOnly, setShowBookmarkedOnly] = useState(false);
  const [myThemes, setMyThemes] = useState<ThemeListItem[]>([]);
  const [communityThemes, setCommunityThemes] = useState<ThemeListItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchLoading, setSearchLoading] = useState(false);

  // Load user's themes on mount
  useEffect(() => {
    if (!isOpen) return;

    const loadMyThemes = async () => {
      setLoading(true);
      try {
        const response = await themeApi.current.list();
        setMyThemes(response.themes);
      } catch (error) {
        console.error('Error loading themes:', error);
      } finally {
        setLoading(false);
      }
    };

    loadMyThemes();
  }, [isOpen]);

  // Load community themes when switching to community tab or searching
  useEffect(() => {
    if (!isOpen || segment !== 'community') return;

    const loadCommunityThemes = async () => {
      setSearchLoading(true);
      try {
        const response = await themeApi.current.community({
          search: searchQuery || undefined,
          sortBy: 'popular',
          limit: 50,
          bookmarkedOnly: showBookmarkedOnly || undefined,
        });
        setCommunityThemes(response.themes);
      } catch (error) {
        console.error('Error loading community themes:', error);
      } finally {
        setSearchLoading(false);
      }
    };

    // Debounce search
    const timeoutId = setTimeout(loadCommunityThemes, searchQuery ? 300 : 0);
    return () => clearTimeout(timeoutId);
  }, [isOpen, segment, searchQuery, showBookmarkedOnly]);

  // Reset state when modal opens
  useEffect(() => {
    if (isOpen) {
      setSegment('my');
      setSearchQuery('');
      setShowBookmarkedOnly(false);
    }
  }, [isOpen]);

  const handleSelect = useCallback(
    (themeId: string | null, themeName: string | null) => {
      onSelect(themeId, themeName);
      onClose();
    },
    [onSelect, onClose],
  );

  // Handle like toggle
  const handleToggleLike = useCallback(
    async (e: React.MouseEvent, theme: ThemeListItem) => {
      e.stopPropagation(); // Prevent radio selection
      try {
        const result = await themeApi.current.toggleLike(theme.id);
        // Update the theme in the community list
        setCommunityThemes((prev) =>
          prev.map((t) =>
            t.id === theme.id
              ? { ...t, isLiked: result.isLiked, likeCnt: result.likeCount }
              : t,
          ),
        );
      } catch (error) {
        console.error('Error toggling like:', error);
      }
    },
    [],
  );

  // Handle bookmark toggle
  const handleToggleBookmark = useCallback(
    async (e: React.MouseEvent, theme: ThemeListItem) => {
      e.stopPropagation(); // Prevent radio selection
      try {
        const result = await themeApi.current.toggleBookmark(theme.id);
        // Update the theme in the community list
        setCommunityThemes((prev) =>
          prev.map((t) =>
            t.id === theme.id ? { ...t, isBookmarked: result.isBookmarked } : t,
          ),
        );
      } catch (error) {
        console.error('Error toggling bookmark:', error);
      }
    },
    [],
  );

  const currentThemes = segment === 'my' ? myThemes : communityThemes;
  const isLoading = segment === 'my' ? loading : searchLoading;

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title="Select Theme"
      hideSave
    >
      <IonContent>
        {/* Segment Tabs */}
        <IonSegment
          value={segment}
          onIonChange={(e) => setSegment(e.detail.value as Segment)}
          style={{ padding: '8px 16px' }}
        >
          <IonSegmentButton value="my">
            <IonLabel>My Themes</IonLabel>
          </IonSegmentButton>
          <IonSegmentButton value="community">
            <IonLabel>Community</IonLabel>
          </IonSegmentButton>
        </IonSegment>

        {/* Search Bar and Filters (Community only) */}
        {segment === 'community' && (
          <>
            <IonToolbar>
              <IonSearchbar
                value={searchQuery}
                onIonInput={(e) => setSearchQuery(e.detail.value || '')}
                placeholder="Search community themes..."
                debounce={0}
                style={{ padding: '0', flex: 1 }}
              />
              <IonButtons slot="end">
                <IonButton
                  onClick={() => setShowBookmarkedOnly(!showBookmarkedOnly)}
                  color={showBookmarkedOnly ? 'warning' : undefined}
                  title={showBookmarkedOnly ? 'Show All' : 'Show Bookmarked Only'}
                >
                  <IonIcon
                    slot="icon-only"
                    icon={showBookmarkedOnly ? star : starOutline}
                  />
                </IonButton>
              </IonButtons>
            </IonToolbar>
          </>
        )}

        {/* Theme List */}
        {isLoading ? (
          <div
            style={{
              display: 'flex',
              justifyContent: 'center',
              alignItems: 'center',
              padding: '32px',
            }}
          >
            <IonSpinner name="crescent" />
          </div>
        ) : (
          <IonList key={segment}>
            <IonRadioGroup
              value={selectedId || 'default'}
              onIonChange={(e) => {
                const value = e.detail.value;
                if (value === 'default') {
                  handleSelect(null, null);
                } else {
                  const theme = currentThemes.find((t) => t.id === value);
                  handleSelect(value, theme?.nm ?? null);
                }
              }}
            >
              {/* Default Theme Option */}
              <IonItem>
                <IonRadio slot="start" value="default" />
                <IonLabel>
                  <h2>Default Theme</h2>
                  <p>Use the system default theme</p>
                </IonLabel>
              </IonItem>

              {/* Theme Options */}
              {currentThemes.map((theme) => (
                <IonItem key={theme.id}>
                  <IonRadio slot="start" value={theme.id} />
                  <IonLabel>
                    <h2>{theme.nm}</h2>
                    {theme.desc && <p>{theme.desc}</p>}
                  </IonLabel>
                  {segment === 'community' && (
                    <div
                      slot="end"
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '12px',
                      }}
                    >
                      {/* Bookmark toggle */}
                      <div
                        style={{ display: 'flex', alignItems: 'center', cursor: 'pointer' }}
                        onClick={(e) => handleToggleBookmark(e, theme)}
                      >
                        <IonIcon
                          icon={theme.isBookmarked ? star : starOutline}
                          color={theme.isBookmarked ? 'warning' : 'medium'}
                          style={{ fontSize: '1.2em' }}
                        />
                      </div>
                      {/* Like toggle */}
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '4px',
                          cursor: 'pointer',
                        }}
                        onClick={(e) => handleToggleLike(e, theme)}
                      >
                        <IonIcon
                          icon={theme.isLiked ? heart : heartOutline}
                          color={theme.isLiked ? 'danger' : 'medium'}
                          style={{ fontSize: '1.2em' }}
                        />
                        <span style={{ fontSize: '0.85em', color: 'var(--ion-color-medium)' }}>
                          {theme.likeCnt || 0}
                        </span>
                      </div>
                    </div>
                  )}
                </IonItem>
              ))}

              {/* Empty State */}
              {currentThemes.length === 0 && (
                <IonItem>
                  <IonLabel color="medium" className="ion-text-center">
                    {segment === 'my'
                      ? 'No themes yet. Create one in Settings → Themes.'
                      : searchQuery
                        ? 'No themes found matching your search.'
                        : 'No community themes available.'}
                  </IonLabel>
                </IonItem>
              )}
            </IonRadioGroup>
          </IonList>
        )}
      </IonContent>
    </StandardModalLayout>
  );
}

export default ThemePickerModal;
