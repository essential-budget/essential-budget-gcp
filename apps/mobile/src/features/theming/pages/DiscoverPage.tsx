/**
 * DiscoverPage - Featured community icons, icon sets, and themes.
 *
 * Three groups, each with a four-period segmented control:
 *   - Top Icons: Today | This Week | This Month | This Year
 *   - Top Icon Sets: same
 *   - Top Themes: same
 *
 * On first paint, only the default period (week) for each group is fetched.
 * Switching to a different period within a group lazy-fetches that period
 * if not already loaded; results are cached per (group, period).
 *
 * A group whose active period is empty shows an inline "no featured X
 * this <period>" line. A group whose every period has been fetched and
 * is empty hides itself entirely. The all-empty page state still shows
 * when all three groups end up hidden.
 */

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { SafeSvg } from '@/core/components/SafeSvg';
import {
  IonButton,
  IonContent,
  IonSpinner,
  IonCard,
  IonCardContent,
  IonSegment,
  IonSegmentButton,
  IonLabel,
} from '@ionic/react';
import type { SegmentChangeEventDetail } from '@ionic/core';
import { useNavigation } from '@/core/hooks/useNavigation';
import { useAppHeaderConfig } from '@/core/components/AppHeader/AppHeaderContext';
import EmptyListMessage from '@/core/components/EmptyListMessage';
import { IconSetApiService } from '@/services/api/entities/IconSetApiService';
import { ThemeApiService } from '@/services/api/entities/ThemeApiService';
import { UGCConsentBoundary } from '@/core/components/UGCConsentBoundary';
import { useUGCConsent } from '@/core/hooks/useUGCConsent';
import { ROUTES } from '@/core/features/app/Routes';
import {
  getFontFamily,
  loadGoogleFont,
} from '@/features/theming/utils/google-fonts-loader';
import type {
  FeaturedIcon,
  FeaturedIconSet,
  FeaturedTheme,
  TimePeriod,
} from '@my-eb-app/shared/schemas/budget-tracker';
import './DiscoverPage.scss';

export const PERIODS: { key: TimePeriod; label: string; emptyLabel: string }[] =
  [
    { key: 'day', label: 'Today', emptyLabel: 'today' },
    { key: 'week', label: 'This Week', emptyLabel: 'this week' },
    { key: 'month', label: 'This Month', emptyLabel: 'this month' },
    { key: 'year', label: 'This Year', emptyLabel: 'this year' },
  ];

const DEFAULT_PERIOD: TimePeriod = 'week';

export type PeriodMap<T> = Partial<Record<TimePeriod, T[]>>;

/**
 * Pure visibility decision for a Discover group (KEEP 4).
 *
 * Hide the group as soon as we have fetched evidence that it is empty
 * (at least one period fetched and no fetched period has any items).
 * Until then -- still loading, no period fetched yet, or any fetched
 * period has data -- the group renders.
 *
 * Once a group has been hidden by this rule (the default period came
 * back empty), the user can't surface it via the segmented control.
 * That's intentional: the product treats an empty default-period view
 * as an empty group rather than expecting users to hunt through tabs.
 * If the bank of content fills up later, the next page load will fetch
 * non-empty data and reveal the group.
 */
export function shouldHideGroup<T>(
  data: PeriodMap<T>,
  loading: boolean,
): boolean {
  if (loading) return false;
  const fetched = PERIODS.filter((p) => data[p.key] !== undefined);
  if (fetched.length === 0) return false;
  return fetched.every((p) => (data[p.key] ?? []).length === 0);
}

/**
 * Pure visibility decision for the page-level empty state (KEEP 4).
 *
 * Fire whenever every group satisfies `shouldHideGroup`. This keeps
 * the page-level "No featured content yet" message in sync with the
 * group-level hide rule: if all three groups would hide themselves,
 * we replace them with a single explanatory message instead of leaving
 * the user staring at a blank IonContent (the original blank-page bug).
 *
 * History: an earlier attempt required all four periods of every group
 * to be fetched and empty before firing, which combined with an over-
 * eager group-level hide produced the blank-page regression. A
 * follow-up dropped the group-level hide entirely, which then surfaced
 * the inverse complaint -- empty sections cluttering the page even
 * when the product surface had nothing to show. The current pair is:
 * groups self-hide as soon as their fetched periods are empty, and
 * the page-level message fires when all three groups would hide.
 */
export function shouldShowPageEmpty<I, S, T>(
  icons: PeriodMap<I>,
  iconsLoading: boolean,
  iconSets: PeriodMap<S>,
  iconSetsLoading: boolean,
  themes: PeriodMap<T>,
  themesLoading: boolean,
): boolean {
  return (
    shouldHideGroup(icons, iconsLoading) &&
    shouldHideGroup(iconSets, iconSetsLoading) &&
    shouldHideGroup(themes, themesLoading)
  );
}

interface GroupCardProps<T> {
  title: string;
  emptyNoun: string;
  data: PeriodMap<T>;
  activePeriod: TimePeriod;
  loading: boolean;
  /** The active period's fetch failed (no data cached), so "no featured X" would be a lie. */
  error: boolean;
  onPeriodChange: (period: TimePeriod) => void;
  onRetry: () => void;
  renderItem: (item: T) => React.ReactNode;
  itemKey: (item: T) => string;
}

function Group<T>({
  title,
  emptyNoun,
  data,
  activePeriod,
  loading,
  error,
  onPeriodChange,
  onRetry,
  renderItem,
  itemKey,
}: GroupCardProps<T>) {
  const items = data[activePeriod] ?? [];

  if (shouldHideGroup(data, loading)) {
    return null;
  }

  const activePeriodLabel = PERIODS.find((p) => p.key === activePeriod);

  return (
    <section className="discover-group">
      <h2 className="discover-group-title">{title}</h2>

      <IonSegment
        className="discover-period-segment"
        value={activePeriod}
        onIonChange={(e: CustomEvent<SegmentChangeEventDetail>) => {
          const next = e.detail.value as TimePeriod | undefined;
          if (next && next !== activePeriod) {
            onPeriodChange(next);
          }
        }}
      >
        {PERIODS.map((p) => (
          <IonSegmentButton key={p.key} value={p.key}>
            <IonLabel>{p.label}</IonLabel>
          </IonSegmentButton>
        ))}
      </IonSegment>

      {loading ? (
        <div className="discover-group-loading">
          <IonSpinner name="crescent" />
        </div>
      ) : error && items.length === 0 ? (
        <div className="discover-group-error">
          <p className="discover-group-empty">
            Couldn&apos;t load featured {emptyNoun}. Check your connection and
            try again.
          </p>
          <IonButton fill="outline" size="small" onClick={onRetry}>
            Try again
          </IonButton>
        </div>
      ) : items.length === 0 ? (
        <p className="discover-group-empty">
          No featured {emptyNoun} {activePeriodLabel?.emptyLabel ?? 'yet'}.
        </p>
      ) : (
        <div className="discover-group-scroll">
          {items.map((item) => (
            <React.Fragment key={itemKey(item)}>
              {renderItem(item)}
            </React.Fragment>
          ))}
        </div>
      )}
    </section>
  );
}

const DiscoverPage: React.FC = () => {
  const { setConfig } = useAppHeaderConfig();
  const { navigate } = useNavigation();
  const { status: ugcConsentStatus, retry: retryUGCConsent } = useUGCConsent();
  const iconSetApi = useMemo(() => IconSetApiService.getInstance(), []);
  const themeApi = useMemo(() => ThemeApiService.getInstance(), []);

  const [icons, setIcons] = useState<PeriodMap<FeaturedIcon>>({});
  const [iconSets, setIconSets] = useState<PeriodMap<FeaturedIconSet>>({});
  const [themes, setThemes] = useState<PeriodMap<FeaturedTheme>>({});

  const [iconsPeriod, setIconsPeriod] = useState<TimePeriod>(DEFAULT_PERIOD);
  const [iconSetsPeriod, setIconSetsPeriod] =
    useState<TimePeriod>(DEFAULT_PERIOD);
  const [themesPeriod, setThemesPeriod] = useState<TimePeriod>(DEFAULT_PERIOD);

  const [loadingIcons, setLoadingIcons] = useState<Set<TimePeriod>>(
    new Set([DEFAULT_PERIOD]),
  );
  const [loadingIconSets, setLoadingIconSets] = useState<Set<TimePeriod>>(
    new Set([DEFAULT_PERIOD]),
  );
  const [loadingThemes, setLoadingThemes] = useState<Set<TimePeriod>>(
    new Set([DEFAULT_PERIOD]),
  );

  // Periods whose fetch failed. A failed period keeps its data entry
  // undefined (so re-selecting it refetches) and renders an honest
  // "couldn't load" line instead of the empty-state message.
  const [errorIcons, setErrorIcons] = useState<Set<TimePeriod>>(new Set());
  const [errorIconSets, setErrorIconSets] = useState<Set<TimePeriod>>(
    new Set(),
  );
  const [errorThemes, setErrorThemes] = useState<Set<TimePeriod>>(new Set());

  // Configure AppHeader
  useEffect(() => {
    setConfig({ featureName: 'Discover' });
    return () => setConfig({});
  }, [setConfig]);

  const fetchIcons = useCallback(
    (period: TimePeriod) => {
      setLoadingIcons((prev) => {
        const next = new Set(prev);
        next.add(period);
        return next;
      });
      setErrorIcons((prev) => {
        const next = new Set(prev);
        next.delete(period);
        return next;
      });
      iconSetApi
        .getTopIcons(period, 10)
        .then((result) => {
          setIcons((prev) => ({ ...prev, [period]: result.icons }));
        })
        .catch((err) => {
          console.error(`Error fetching icons for ${period}:`, err);
          setErrorIcons((prev) => new Set(prev).add(period));
        })
        .finally(() => {
          setLoadingIcons((prev) => {
            const next = new Set(prev);
            next.delete(period);
            return next;
          });
        });
    },
    [iconSetApi],
  );

  const fetchIconSets = useCallback(
    (period: TimePeriod) => {
      setLoadingIconSets((prev) => {
        const next = new Set(prev);
        next.add(period);
        return next;
      });
      setErrorIconSets((prev) => {
        const next = new Set(prev);
        next.delete(period);
        return next;
      });
      iconSetApi
        .getTopIconSets(period, 10)
        .then((result) => {
          setIconSets((prev) => ({ ...prev, [period]: result.iconSets }));
        })
        .catch((err) => {
          console.error(`Error fetching icon sets for ${period}:`, err);
          setErrorIconSets((prev) => new Set(prev).add(period));
        })
        .finally(() => {
          setLoadingIconSets((prev) => {
            const next = new Set(prev);
            next.delete(period);
            return next;
          });
        });
    },
    [iconSetApi],
  );

  const fetchThemes = useCallback(
    (period: TimePeriod) => {
      setLoadingThemes((prev) => {
        const next = new Set(prev);
        next.add(period);
        return next;
      });
      setErrorThemes((prev) => {
        const next = new Set(prev);
        next.delete(period);
        return next;
      });
      themeApi
        .getTopThemes(period, 10)
        .then((result) => {
          setThemes((prev) => ({ ...prev, [period]: result.themes }));
        })
        .catch((err) => {
          console.error(`Error fetching themes for ${period}:`, err);
          setErrorThemes((prev) => new Set(prev).add(period));
        })
        .finally(() => {
          setLoadingThemes((prev) => {
            const next = new Set(prev);
            next.delete(period);
            return next;
          });
        });
    },
    [themeApi],
  );

  // Initial fetch (default period for all three groups, in parallel)
  useEffect(() => {
    if (ugcConsentStatus !== 'accepted') return;
    fetchIcons(DEFAULT_PERIOD);
    fetchIconSets(DEFAULT_PERIOD);
    fetchThemes(DEFAULT_PERIOD);
  }, [ugcConsentStatus, fetchIcons, fetchIconSets, fetchThemes]);

  const handleIconsPeriodChange = useCallback(
    (period: TimePeriod) => {
      setIconsPeriod(period);
      if (icons[period] === undefined) {
        fetchIcons(period);
      }
    },
    [icons, fetchIcons],
  );

  const handleIconSetsPeriodChange = useCallback(
    (period: TimePeriod) => {
      setIconSetsPeriod(period);
      if (iconSets[period] === undefined) {
        fetchIconSets(period);
      }
    },
    [iconSets, fetchIconSets],
  );

  const handleThemesPeriodChange = useCallback(
    (period: TimePeriod) => {
      setThemesPeriod(period);
      if (themes[period] === undefined) {
        fetchThemes(period);
      }
    },
    [themes, fetchThemes],
  );

  const handleIconSetClick = useCallback(
    (iconSetId: string) => {
      navigate(ROUTES.ICON_SET_DETAIL.replace(':iconSetId', iconSetId));
    },
    [navigate],
  );

  const handleThemeClick = useCallback(
    (themeId: string) => {
      // ThemesPage reads these params on mount. ?selected=<id> highlights
      // the theme in the toolbar and applies it as a live preview;
      // &view=1 additionally opens the View / Edit modal, mirroring the
      // double-click-on-row behaviour. Themes have no dedicated detail
      // page, so this is the closest analog.
      navigate(`${ROUTES.THEMES_COMMUNITY}?selected=${themeId}&view=1`);
    },
    [navigate],
  );

  const renderIconCard = useCallback(
    (icon: FeaturedIcon) => (
      // Icon cards are display-only on Discover (no click handler). The set
      // they belong to is reachable via the Top Icon Sets row below.
      <IonCard className="discover-card discover-card--icon">
        <IonCardContent>
          <div className="discover-card__preview discover-card__preview--icon">
            {icon.svg ? (
              <SafeSvg className="discover-card__svg" svg={icon.svg} />
            ) : (
              <div className="discover-card__placeholder" />
            )}
          </div>
          <div className="discover-card__body">
            <span className="discover-card__title">{icon.name}</span>
            <span className="discover-card__subtitle">{icon.iconSetName}</span>
            {icon.creatorUn && (
              <span className="discover-card__creator">
                by @{icon.creatorUn}
              </span>
            )}
          </div>
        </IonCardContent>
      </IonCard>
    ),
    [],
  );

  const renderIconSetCard = useCallback(
    (iconSet: FeaturedIconSet) => (
      <IonCard
        className="discover-card discover-card--set"
        onClick={() => handleIconSetClick(iconSet.id)}
      >
        <IonCardContent>
          <div className="discover-card__body">
            <span className="discover-card__title">{iconSet.name}</span>
            {iconSet.description && (
              <span className="discover-card__subtitle">
                {iconSet.description}
              </span>
            )}
            <div className="discover-card__meta">
              {iconSet.iconCount > 0 && (
                <span className="discover-card__chip">
                  {iconSet.iconCount} icons
                </span>
              )}
              {iconSet.creatorUn && (
                <span className="discover-card__creator">
                  by @{iconSet.creatorUn}
                </span>
              )}
            </div>
          </div>
          {iconSet.previewIcons && iconSet.previewIcons.length > 0 && (
            <div className="discover-card__preview-row">
              {iconSet.previewIcons.map((icon) => (
                <SafeSvg
                  key={icon.id}
                  className="discover-card__preview-icon"
                  svg={icon.svg}
                />
              ))}
              {/* Pad to a fixed 5 slots so cards line up regardless of how
                  many real icons the set has. */}
              {Array.from({
                length: Math.max(0, 5 - iconSet.previewIcons.length),
              }).map((_, idx) => (
                <div
                  key={`placeholder-${idx}`}
                  className="discover-card__preview-icon discover-card__preview-icon--placeholder"
                  aria-hidden="true"
                />
              ))}
            </div>
          )}
        </IonCardContent>
      </IonCard>
    ),
    [handleIconSetClick],
  );

  const renderThemeCard = useCallback(
    (theme: FeaturedTheme) => {
      // Render the card title in the theme's heading font and the
      // description / creator in the body font, so the card previews
      // the theme's actual look. `loadGoogleFont` is idempotent (it
      // dedupes by name) and async (returns immediately, link tag is
      // injected; if the font is unavailable the fallback stack kicks
      // in via getFontFamily).
      if (theme.headingFont) loadGoogleFont(theme.headingFont);
      if (theme.bodyFont) loadGoogleFont(theme.bodyFont);
      const headingFontFamily = theme.headingFont
        ? getFontFamily(theme.headingFont)
        : undefined;
      const bodyFontFamily = theme.bodyFont
        ? getFontFamily(theme.bodyFont)
        : undefined;
      return (
        <IonCard
          className="discover-card discover-card--theme"
          onClick={() => handleThemeClick(theme.id)}
        >
          <IonCardContent>
            <div className="discover-card__body">
              <span
                className="discover-card__title"
                style={
                  headingFontFamily
                    ? { fontFamily: headingFontFamily }
                    : undefined
                }
              >
                {theme.name}
              </span>
              {theme.description && (
                <span
                  className="discover-card__subtitle"
                  style={
                    bodyFontFamily ? { fontFamily: bodyFontFamily } : undefined
                  }
                >
                  {theme.description}
                </span>
              )}
              {theme.creatorUn && (
                <span
                  className="discover-card__creator"
                  style={
                    bodyFontFamily ? { fontFamily: bodyFontFamily } : undefined
                  }
                >
                  by @{theme.creatorUn}
                </span>
              )}
            </div>
            {theme.palette && theme.palette.length > 0 && (
              <div className="discover-card__palette-row">
                {theme.palette.map((color, idx) => (
                  <div
                    key={`${color}-${idx}`}
                    className="discover-card__palette-swatch"
                    style={{ backgroundColor: color }}
                    aria-hidden="true"
                  />
                ))}
              </div>
            )}
          </IonCardContent>
        </IonCard>
      );
    },
    [handleThemeClick],
  );

  if (ugcConsentStatus !== 'accepted') {
    return (
      <IonContent>
        <UGCConsentBoundary
          status={ugcConsentStatus}
          onRetry={retryUGCConsent}
        />
      </IonContent>
    );
  }

  // Page-level empty: fires when every group would self-hide. Keeps the
  // user from staring at a blank IonContent when all three groups had
  // empty default-period responses (the original blank-page bug).
  const iconsLoading =
    loadingIcons.has(iconsPeriod) && icons[iconsPeriod] === undefined;
  const iconSetsLoading =
    loadingIconSets.has(iconSetsPeriod) &&
    iconSets[iconSetsPeriod] === undefined;
  const themesLoading =
    loadingThemes.has(themesPeriod) && themes[themesPeriod] === undefined;
  const allGroupsEmpty = shouldShowPageEmpty(
    icons,
    iconsLoading,
    iconSets,
    iconSetsLoading,
    themes,
    themesLoading,
  );

  if (allGroupsEmpty) {
    return (
      <IonContent>
        <EmptyListMessage
          listName="Featured Content"
          description="No featured content yet. Be the first to create and share!"
          showToolbarTip={false}
        />
      </IonContent>
    );
  }

  return (
    <IonContent className="discover-page">
      <Group<FeaturedIcon>
        title="Top Icons"
        emptyNoun="icons"
        data={icons}
        activePeriod={iconsPeriod}
        loading={
          loadingIcons.has(iconsPeriod) && icons[iconsPeriod] === undefined
        }
        error={errorIcons.has(iconsPeriod)}
        onPeriodChange={handleIconsPeriodChange}
        onRetry={() => fetchIcons(iconsPeriod)}
        renderItem={renderIconCard}
        itemKey={(icon) => icon.id}
      />
      <Group<FeaturedIconSet>
        title="Top Icon Sets"
        emptyNoun="icon sets"
        data={iconSets}
        activePeriod={iconSetsPeriod}
        loading={
          loadingIconSets.has(iconSetsPeriod) &&
          iconSets[iconSetsPeriod] === undefined
        }
        error={errorIconSets.has(iconSetsPeriod)}
        onPeriodChange={handleIconSetsPeriodChange}
        onRetry={() => fetchIconSets(iconSetsPeriod)}
        renderItem={renderIconSetCard}
        itemKey={(set) => set.id}
      />
      <Group<FeaturedTheme>
        title="Top Themes"
        emptyNoun="themes"
        data={themes}
        activePeriod={themesPeriod}
        loading={
          loadingThemes.has(themesPeriod) && themes[themesPeriod] === undefined
        }
        error={errorThemes.has(themesPeriod)}
        onPeriodChange={handleThemesPeriodChange}
        onRetry={() => fetchThemes(themesPeriod)}
        renderItem={renderThemeCard}
        itemKey={(theme) => theme.id}
      />
    </IonContent>
  );
};

export default DiscoverPage;
