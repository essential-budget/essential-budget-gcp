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
  IonPopover,
  IonCheckbox,
} from '@ionic/react';
import { heart, heartOutline, star, starOutline, filterOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import { IconButton } from '@/core/components/IconButton';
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
  const [filters, setFilters] = useState<string[]>([]);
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
          bookmarkedOnly: filters.includes('bookmarked') || undefined,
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
  }, [isOpen, segment, searchQuery, filters]);

  // Reset state when modal opens
  useEffect(() => {
    if (isOpen) {
      setSegment('my');
      setSearchQuery('');
      setFilters([]);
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
          <div style={{ display: 'flex', alignItems: 'center', padding: '0 12px', gap: '8px' }}>
            <IonSearchbar
              value={searchQuery}
              onIonInput={(e) => setSearchQuery(e.detail.value || '')}
              placeholder="Search themes..."
              debounce={0}
              style={{ padding: 0, margin: 0, flex: 1, '--box-shadow': 'none' } as React.CSSProperties}
            />
            <IconButton
              id="theme-filter-button"
              ionIcon={filterOutline}
              ariaLabel="Filter"
              badgeCount={filters.length}
            />
            <IonPopover trigger="theme-filter-button" triggerAction="click">
              <IonList>
                <IonItem>
                  <IonCheckbox
                    checked={filters.includes('bookmarked')}
                    onIonChange={(e) => {
                      if (e.detail.checked) {
                        setFilters([...filters, 'bookmarked']);
                      } else {
                        setFilters(filters.filter((f) => f !== 'bookmarked'));
                      }
                    }}
                  >
                    Bookmarked
                  </IonCheckbox>
                </IonItem>
                <IonItem>
                  <IonCheckbox
                    checked={filters.includes('liked')}
                    onIonChange={(e) => {
                      if (e.detail.checked) {
                        setFilters([...filters, 'liked']);
                      } else {
                        setFilters(filters.filter((f) => f !== 'liked'));
                      }
                    }}
                  >
                    Liked
                  </IonCheckbox>
                </IonItem>
              </IonList>
            </IonPopover>
          </div>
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
            <IonRadioGroup value={selectedId || 'default'}>
              {/* Default Theme Option */}
              <IonItem button onClick={() => handleSelect(null, null)}>
                <IonRadio slot="start" value="default" />
                <IonLabel>
                  <h2>Default Theme</h2>
                  <p>Use the system default theme</p>
                </IonLabel>
              </IonItem>

              {/* Theme Options */}
              {currentThemes.map((theme) => (
                <IonItem
                  key={theme.id}
                  button
                  onClick={() => handleSelect(theme.id, theme.nm)}
                >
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
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          cursor: 'pointer',
                        }}
                        onClick={(e) => handleToggleBookmark(e, theme)}
                      >
                        <Icon
                          ionIcon={theme.isBookmarked ? star : starOutline}
                          color={
                            theme.isBookmarked
                              ? 'var(--ion-color-warning)'
                              : 'var(--ion-color-medium)'
                          }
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
                        <Icon
                          ionIcon={theme.isLiked ? heart : heartOutline}
                          color={
                            theme.isLiked
                              ? 'var(--ion-color-danger)'
                              : 'var(--ion-color-medium)'
                          }
                          style={{ fontSize: '1.2em' }}
                        />
                        <span
                          style={{
                            fontSize: '0.85em',
                            color: 'var(--ion-color-medium)',
                          }}
                        >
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
                      ? 'No personal themes yet. Browse the Community tab or select Default Theme above.'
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
