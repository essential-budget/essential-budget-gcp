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
  IonButton,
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
import { bookmark, bookmarkOutline, filterOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import { IconButton } from '@/core/components/IconButton';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { UGCConsentBoundary } from '@/core/components/UGCConsentBoundary';
import { useAppToast } from '@/core/hooks/useAppToast';
import { useUGCConsent } from '@/core/hooks/useUGCConsent';
import { ThemeApiService } from '@/services/api/entities/ThemeApiService';
import type { ThemeListItem } from '@my-eb-app/shared/schemas/budget-tracker';
import { getFontFamily, loadGoogleFont } from '../utils/google-fonts-loader';
import { LikeButton } from './LikeButton';
import './ThemePickerModal.scss';

interface ThemePickerModalProps {
  isOpen: boolean;
  selectedId: string | null;
  onSelect: (themeId: string | null, themeName: string | null) => void;
  onClose: () => void;
  /** Initial segment to show when modal opens. Defaults to 'my'. */
  initialSegment?: Segment;
}

type Segment = 'my' | 'community';

export function ThemePickerModal({
  isOpen,
  selectedId,
  onSelect,
  onClose,
  initialSegment = 'my',
}: ThemePickerModalProps) {
  const themeApi = useRef(ThemeApiService.getInstance());
  const { presentApiError } = useAppToast();
  const { status: ugcConsentStatus, retry: retryUGCConsent } = useUGCConsent();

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
        presentApiError(error, 'load themes');
      } finally {
        setLoading(false);
      }
    };

    loadMyThemes();
  }, [isOpen]);

  // Load community themes when switching to community tab or searching.
  // Gated on UGC consent: without it the backend rejects the request, so we
  // show the consent panel instead of fetching (see render below).
  useEffect(() => {
    if (!isOpen || segment !== 'community' || ugcConsentStatus !== 'accepted')
      return;

    const loadCommunityThemes = async () => {
      setSearchLoading(true);
      try {
        const response = await themeApi.current.community({
          search: searchQuery || undefined,
          sortBy: 'popular',
          limit: 50,
          bookmarkedOnly: filters.includes('bookmarked') || undefined,
          likedOnly: filters.includes('liked') || undefined,
        });
        setCommunityThemes(response.themes);
      } catch (error) {
        console.error('Error loading community themes:', error);
        presentApiError(error, 'load community themes');
      } finally {
        setSearchLoading(false);
      }
    };

    // Debounce search
    const timeoutId = setTimeout(loadCommunityThemes, searchQuery ? 300 : 0);
    return () => clearTimeout(timeoutId);
  }, [isOpen, segment, searchQuery, filters, ugcConsentStatus]);

  // Reset state when modal opens
  useEffect(() => {
    if (isOpen) {
      setSegment(initialSegment);
      setSearchQuery('');
      setFilters([]);
    }
  }, [isOpen, initialSegment]);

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
        presentApiError(error, 'like theme');
      }
    },
    [presentApiError],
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
        presentApiError(error, 'bookmark theme');
      }
    },
    [presentApiError],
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

        {/* Search Bar and Filters (Community only, once consent is granted) */}
        {segment === 'community' && ugcConsentStatus === 'accepted' && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              padding: '0 12px',
              gap: '8px',
            }}
          >
            <IonSearchbar
              value={searchQuery}
              onIonInput={(e) => setSearchQuery(e.detail.value || '')}
              placeholder="Search themes..."
              debounce={0}
              style={
                {
                  padding: 0,
                  margin: 0,
                  flex: 1,
                  '--box-shadow': 'none',
                } as React.CSSProperties
              }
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

        {/* Theme List (community requires UGC consent; accepting unlocks it in place) */}
        {segment === 'community' && ugcConsentStatus !== 'accepted' ? (
          <UGCConsentBoundary
            status={ugcConsentStatus}
            onRetry={retryUGCConsent}
          />
        ) : isLoading ? (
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
          <IonList key={segment} lines="full" style={{ padding: '0 16px' }}>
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
              {currentThemes.map((theme) => {
                // Preview the theme's actual look: name in its heading font,
                // description in its body font, palette swatches beneath.
                // loadGoogleFont is idempotent (dedupes by name) and async;
                // getFontFamily supplies the fallback stack while it loads.
                // Same approach as the Discover cards.
                if (theme.headingFont) loadGoogleFont(theme.headingFont);
                if (theme.bodyFont) loadGoogleFont(theme.bodyFont);
                return (
                  <IonItem
                    key={theme.id}
                    button
                    onClick={() => handleSelect(theme.id, theme.nm)}
                  >
                    <IonRadio slot="start" value={theme.id} />
                    <IonLabel>
                      <h2
                        style={
                          theme.headingFont
                            ? { fontFamily: getFontFamily(theme.headingFont) }
                            : undefined
                        }
                      >
                        {theme.nm}
                      </h2>
                      {theme.desc && (
                        <p
                          style={
                            theme.bodyFont
                              ? { fontFamily: getFontFamily(theme.bodyFont) }
                              : undefined
                          }
                        >
                          {theme.desc}
                        </p>
                      )}
                      {theme.palette && theme.palette.length > 0 && (
                        <div
                          className="theme-picker__palette-row"
                          aria-hidden="true"
                        >
                          {theme.palette.map((color, idx) => (
                            <div
                              key={`${color}-${idx}`}
                              className="theme-picker__palette-swatch"
                              style={{ backgroundColor: color }}
                            />
                          ))}
                        </div>
                      )}
                    </IonLabel>
                    {segment === 'community' && (
                      <div
                        slot="end"
                        style={{
                          display: 'flex',
                          alignItems: 'stretch',
                          alignSelf: 'stretch',
                        }}
                      >
                        {/* Bookmark toggle */}
                        <IonButton
                          fill="clear"
                          onClick={(e) => handleToggleBookmark(e, theme)}
                          style={{ width: '50px', margin: 0 }}
                        >
                          <Icon
                            ionIcon={
                              theme.isBookmarked ? bookmark : bookmarkOutline
                            }
                            color={
                              theme.isBookmarked
                                ? 'var(--ion-color-primary)'
                                : 'var(--ion-color-medium)'
                            }
                            style={{ fontSize: '22px' }}
                          />
                        </IonButton>
                        <LikeButton
                          likeCount={theme.likeCnt || 0}
                          isLiked={theme.isLiked || false}
                          onClick={(e) => handleToggleLike(e, theme)}
                        />
                      </div>
                    )}
                  </IonItem>
                );
              })}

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
