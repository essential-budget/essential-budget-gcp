/**
 * IconSetPickerModal - Select an icon set from user's sets or community
 *
 * Features:
 * - Tabs: "My" (user's icon sets) and "Community" (public icon sets)
 * - Search bar for community icon sets
 * - Radio selection with current icon set pre-selected
 * - "Default Icons" option to use system default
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
import {
  bookmark,
  bookmarkOutline,
  lockClosed,
  filterOutline,
} from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import { IconButton } from '@/core/components/IconButton';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { UGCConsentBoundary } from '@/core/components/UGCConsentBoundary';
import { useUGCConsent } from '@/core/hooks/useUGCConsent';
import { SafeSvg } from '@/core/components/SafeSvg';
import { IconSetApiService } from '@/services/api/entities/IconSetApiService';
import './IconSetPickerModal.scss';
import type {
  IconSetListItem,
  IconSet,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { LikeButton } from './LikeButton';

interface IconSetPickerModalProps {
  isOpen: boolean;
  selectedId: string | null;
  onSelect: (iconSetId: string | null, iconSetName: string | null) => void;
  onClose: () => void;
  /** Initial segment to show when modal opens. Defaults to 'my'. */
  initialSegment?: 'my' | 'community';
}

type Segment = 'my' | 'community';

export function IconSetPickerModal({
  isOpen,
  selectedId,
  onSelect,
  onClose,
  initialSegment = 'my',
}: IconSetPickerModalProps) {
  const iconSetApi = useRef(IconSetApiService.getInstance());
  const { status: ugcConsentStatus, retry: retryUGCConsent } = useUGCConsent();

  const [segment, setSegment] = useState<Segment>('my');
  const [searchQuery, setSearchQuery] = useState('');
  const [filters, setFilters] = useState<string[]>([]);
  const [myIconSets, setMyIconSets] = useState<IconSetListItem[]>([]);
  const [communityIconSets, setCommunityIconSets] = useState<IconSetListItem[]>(
    [],
  );
  const [loading, setLoading] = useState(false);
  const [searchLoading, setSearchLoading] = useState(false);
  // For showing icon sets the user doesn't own but has access to via shared budgets
  const [unavailableSelectedSet, setUnavailableSelectedSet] =
    useState<IconSet | null>(null);

  // Load user's icon sets on mount
  useEffect(() => {
    if (!isOpen) return;

    const loadMyIconSets = async () => {
      setLoading(true);
      try {
        const response = await iconSetApi.current.list();
        setMyIconSets(response.iconSets);

        // Check if selectedId is in the user's list
        // If not, fetch its metadata (user may have access via shared budget)
        if (selectedId && !response.iconSets.some((s) => s.id === selectedId)) {
          try {
            const metaResponse =
              await iconSetApi.current.getMetadata(selectedId);
            setUnavailableSelectedSet(metaResponse.iconSet);
          } catch {
            // Icon set not accessible - user doesn't have access
            setUnavailableSelectedSet(null);
          }
        } else {
          setUnavailableSelectedSet(null);
        }
      } catch (error) {
        console.error('Error loading icon sets:', error);
      } finally {
        setLoading(false);
      }
    };

    loadMyIconSets();
  }, [isOpen, selectedId]);

  // Load community icon sets when switching to community tab or searching.
  // Gated on UGC consent: without it the backend rejects the request, so we
  // show the consent panel instead of fetching (see render below).
  useEffect(() => {
    if (!isOpen || segment !== 'community' || ugcConsentStatus !== 'accepted')
      return;

    const loadCommunityIconSets = async () => {
      setSearchLoading(true);
      try {
        const response = await iconSetApi.current.community({
          search: searchQuery || undefined,
          sortBy: 'popular',
          limit: 50,
          bookmarkedOnly: filters.includes('bookmarked') || undefined,
          likedOnly: filters.includes('liked') || undefined,
        });
        setCommunityIconSets(response.iconSets);
      } catch (error) {
        console.error('Error loading community icon sets:', error);
      } finally {
        setSearchLoading(false);
      }
    };

    // Debounce search
    const timeoutId = setTimeout(loadCommunityIconSets, searchQuery ? 300 : 0);
    return () => clearTimeout(timeoutId);
  }, [isOpen, segment, searchQuery, filters, ugcConsentStatus]);

  // Reset state when modal opens
  useEffect(() => {
    if (isOpen) {
      setSegment(initialSegment);
      setSearchQuery('');
      setFilters([]);
      setUnavailableSelectedSet(null);
    }
  }, [isOpen, initialSegment]);

  const handleSelect = useCallback(
    (iconSetId: string | null, iconSetName: string | null) => {
      onSelect(iconSetId, iconSetName);
      onClose();
    },
    [onSelect, onClose],
  );

  // Handle like toggle
  const handleToggleLike = useCallback(
    async (e: React.MouseEvent, iconSet: IconSetListItem) => {
      e.stopPropagation(); // Prevent radio selection
      try {
        const isCurrentlyLiked = iconSet.isLiked;
        if (isCurrentlyLiked) {
          await iconSetApi.current.unlike(iconSet.id);
        } else {
          await iconSetApi.current.like(iconSet.id);
        }
        // Update the icon set in the community list
        setCommunityIconSets((prev) =>
          prev.map((s) =>
            s.id === iconSet.id
              ? {
                  ...s,
                  isLiked: !isCurrentlyLiked,
                  likeCnt: isCurrentlyLiked
                    ? (s.likeCnt || 1) - 1
                    : (s.likeCnt || 0) + 1,
                }
              : s,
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
    async (e: React.MouseEvent, iconSet: IconSetListItem) => {
      e.stopPropagation(); // Prevent radio selection
      try {
        const result = await iconSetApi.current.toggleBookmark(iconSet.id);
        // Update the icon set in the community list
        setCommunityIconSets((prev) =>
          prev.map((s) =>
            s.id === iconSet.id
              ? { ...s, isBookmarked: result.isBookmarked }
              : s,
          ),
        );
      } catch (error) {
        console.error('Error toggling bookmark:', error);
      }
    },
    [],
  );

  const currentIconSets = segment === 'my' ? myIconSets : communityIconSets;
  const isLoading = segment === 'my' ? loading : searchLoading;

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title="Select Icon Set"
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
            <IonLabel>My Icons</IonLabel>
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
              placeholder="Search icon sets..."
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
              id="iconset-filter-button"
              ionIcon={filterOutline}
              ariaLabel="Filter"
              badgeCount={filters.length}
            />
            <IonPopover trigger="iconset-filter-button" triggerAction="click">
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

        {/* Icon Set List (community requires UGC consent; accepting unlocks it in place) */}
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
              {/* Default Icons Option */}
              <IonItem button onClick={() => handleSelect(null, null)}>
                <IonRadio slot="start" value="default" />
                <IonLabel>
                  <h2>Default Icons</h2>
                  <p>Use the system default icons</p>
                </IonLabel>
              </IonItem>

              {/* Unavailable Selected Icon Set (from shared budget) */}
              {segment === 'my' && unavailableSelectedSet && (
                <IonItem disabled style={{ opacity: 0.6 }}>
                  <IonRadio
                    slot="start"
                    value={unavailableSelectedSet.id}
                    disabled
                  />
                  <IonLabel>
                    <h2
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px',
                      }}
                    >
                      {unavailableSelectedSet.nm}
                      <Icon
                        ionIcon={lockClosed}
                        style={{ fontSize: '0.85em' }}
                      />
                    </h2>
                    <p>
                      Private icon set by{' '}
                      {unavailableSelectedSet.creatorUn
                        ? `@${unavailableSelectedSet.creatorUn}`
                        : 'Unknown User'}
                    </p>
                  </IonLabel>
                </IonItem>
              )}

              {/* Icon Set Options */}
              {currentIconSets.map((iconSet) => (
                <IonItem
                  key={iconSet.id}
                  button
                  onClick={() => handleSelect(iconSet.id, iconSet.nm)}
                >
                  <IonRadio slot="start" value={iconSet.id} />
                  <IonLabel>
                    <h2>{iconSet.nm}</h2>
                    {iconSet.desc && <p>{iconSet.desc}</p>}
                    {/* Preview the set's actual icons, same treatment as the
                        Discover cards. Community SVG renders through SafeSvg
                        (sanitized), never raw. */}
                    {iconSet.previewIcons &&
                      iconSet.previewIcons.length > 0 && (
                        <div
                          className="icon-set-picker__preview-row"
                          aria-hidden="true"
                        >
                          {iconSet.previewIcons.map((icon) => (
                            <div
                              key={icon.id}
                              className="icon-set-picker__preview-icon"
                            >
                              <SafeSvg svg={icon.svg} />
                            </div>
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
                        onClick={(e) => handleToggleBookmark(e, iconSet)}
                        style={{ width: '50px', margin: 0 }}
                      >
                        <Icon
                          ionIcon={
                            iconSet.isBookmarked ? bookmark : bookmarkOutline
                          }
                          color={
                            iconSet.isBookmarked
                              ? 'var(--ion-color-primary)'
                              : 'var(--ion-color-medium)'
                          }
                          style={{ fontSize: '22px' }}
                        />
                      </IonButton>
                      <LikeButton
                        likeCount={iconSet.likeCnt || 0}
                        isLiked={iconSet.isLiked || false}
                        onClick={(e) => handleToggleLike(e, iconSet)}
                      />
                    </div>
                  )}
                </IonItem>
              ))}

              {/* Empty State */}
              {currentIconSets.length === 0 && (
                <IonItem>
                  <IonLabel color="medium" className="ion-text-center">
                    {segment === 'my'
                      ? 'No personal icon sets yet. Browse the Community tab or select Default Icons above.'
                      : searchQuery
                        ? 'No icon sets found matching your search.'
                        : 'No community icon sets available.'}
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

export default IconSetPickerModal;
