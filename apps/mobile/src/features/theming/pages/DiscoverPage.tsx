/**
 * DiscoverPage - Featured community icons, icon sets, and themes
 *
 * Sections organized by content type, each with 4 time periods:
 * - Icons: Today, This Week, This Month, This Year
 * - Icon Sets: Today, This Week, This Month, This Year
 * - Themes: Today, This Week, This Month, This Year
 */

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { IonContent, IonSpinner, IonCard, IonCardContent } from '@ionic/react';
import { useNavigation } from '@/core/hooks/useNavigation';
import { useAppHeaderConfig } from '@/core/components/AppHeader/AppHeaderContext';
import EmptyListMessage from '@/core/components/EmptyListMessage';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import { IconSetApiService } from '@/services/api/entities/IconSetApiService';
import { ThemeApiService } from '@/services/api/entities/ThemeApiService';
import { useAuth } from '@/core/features/user-account/contexts/AuthContext';
import { UGCConsentInline } from '@/core/components/UGCConsentInline';
import { ugcConsentApi } from '@/services/api/entities/UGCConsentApiService';
import { ROUTES } from '@/core/features/app/Routes';
import type {
  FeaturedIcon,
  FeaturedIconSet,
  FeaturedTheme,
  TimePeriod,
} from '@my-eb-app/shared/schemas/budget-tracker';
import './DiscoverPage.scss';

const PERIODS: { key: TimePeriod; label: string }[] = [
  { key: 'day', label: 'Today' },
  { key: 'week', label: 'This Week' },
  { key: 'month', label: 'This Month' },
  { key: 'year', label: 'This Year' },
];

interface FeaturedSectionProps<T> {
  title: string;
  items: T[];
  loading: boolean;
  renderItem: (item: T) => React.ReactNode;
}

function FeaturedSection<T extends { id: string }>({
  title,
  items,
  loading,
  renderItem,
}: FeaturedSectionProps<T>) {
  if (loading) {
    return (
      <div className="discover-section">
        <h2 className="discover-section-title">{title}</h2>
        <div className="discover-section-loading">
          <IonSpinner name="crescent" />
        </div>
      </div>
    );
  }

  if (items.length === 0) {
    return null; // Don't show empty sections
  }

  return (
    <div className="discover-section">
      <h2 className="discover-section-title">{title}</h2>
      <div className="discover-section-scroll">
        {items.map((item) => (
          <React.Fragment key={item.id}>{renderItem(item)}</React.Fragment>
        ))}
      </div>
    </div>
  );
}

const DiscoverPage: React.FC = () => {
  const { setConfig } = useAppHeaderConfig();
  const { navigate } = useNavigation();
  const { user } = useAuth();
  const iconSetApi = useMemo(() => IconSetApiService.getInstance(), []);
  const themeApi = useMemo(() => ThemeApiService.getInstance(), []);

  // UGC consent state
  const [hasUGCConsent, setHasUGCConsent] = useState<boolean | null>(null);

  // Icons by period
  const [iconsByPeriod, setIconsByPeriod] = useState<Record<TimePeriod, FeaturedIcon[]>>({
    day: [],
    week: [],
    month: [],
    year: [],
  });
  const [loadingIcons, setLoadingIcons] = useState<Record<TimePeriod, boolean>>({
    day: true,
    week: true,
    month: true,
    year: true,
  });

  // Icon Sets by period
  const [iconSetsByPeriod, setIconSetsByPeriod] = useState<Record<TimePeriod, FeaturedIconSet[]>>({
    day: [],
    week: [],
    month: [],
    year: [],
  });
  const [loadingIconSets, setLoadingIconSets] = useState<Record<TimePeriod, boolean>>({
    day: true,
    week: true,
    month: true,
    year: true,
  });

  // Themes by period
  const [themesByPeriod, setThemesByPeriod] = useState<Record<TimePeriod, FeaturedTheme[]>>({
    day: [],
    week: [],
    month: [],
    year: [],
  });
  const [loadingThemes, setLoadingThemes] = useState<Record<TimePeriod, boolean>>({
    day: true,
    week: true,
    month: true,
    year: true,
  });

  // Check UGC consent
  useEffect(() => {
    if (hasUGCConsent === null && user) {
      const checkConsent = async () => {
        try {
          const hasConsent = await ugcConsentApi.checkConsent();
          setHasUGCConsent(hasConsent);
        } catch (err) {
          console.error('Error checking UGC consent:', err);
          setHasUGCConsent(false);
        }
      };
      checkConsent();
    }
  }, [hasUGCConsent, user]);

  // Configure AppHeader
  useEffect(() => {
    setConfig({ featureName: 'Discover' });
    return () => setConfig({});
  }, [setConfig]);

  // Fetch all featured content when consent is confirmed
  useEffect(() => {
    if (hasUGCConsent !== true) return;

    const fetchAllContent = async () => {
      // Fetch all periods for all content types in parallel
      const fetchPromises: Promise<void>[] = [];

      for (const { key: period } of PERIODS) {
        // Icons
        fetchPromises.push(
          iconSetApi.getTopIcons(period, 10).then((result) => {
            setIconsByPeriod((prev) => ({ ...prev, [period]: result.icons }));
            setLoadingIcons((prev) => ({ ...prev, [period]: false }));
          }).catch((err) => {
            console.error(`Error fetching icons for ${period}:`, err);
            setLoadingIcons((prev) => ({ ...prev, [period]: false }));
          })
        );

        // Icon Sets
        fetchPromises.push(
          iconSetApi.getTopIconSets(period, 10).then((result) => {
            setIconSetsByPeriod((prev) => ({ ...prev, [period]: result.iconSets }));
            setLoadingIconSets((prev) => ({ ...prev, [period]: false }));
          }).catch((err) => {
            console.error(`Error fetching icon sets for ${period}:`, err);
            setLoadingIconSets((prev) => ({ ...prev, [period]: false }));
          })
        );

        // Themes
        fetchPromises.push(
          themeApi.getTopThemes(period, 10).then((result) => {
            setThemesByPeriod((prev) => ({ ...prev, [period]: result.themes }));
            setLoadingThemes((prev) => ({ ...prev, [period]: false }));
          }).catch((err) => {
            console.error(`Error fetching themes for ${period}:`, err);
            setLoadingThemes((prev) => ({ ...prev, [period]: false }));
          })
        );
      }

      await Promise.allSettled(fetchPromises);
    };

    fetchAllContent();
  }, [hasUGCConsent, iconSetApi, themeApi]);

  // Navigate to icon set
  const handleIconSetClick = useCallback(
    (iconSetId: string) => {
      navigate(ROUTES.ICON_SET_DETAIL.replace(':iconSetId', iconSetId));
    },
    [navigate]
  );

  // Navigate to themes community page
  const handleThemeClick = useCallback(
    (_themeId: string) => {
      navigate(ROUTES.THEMES_COMMUNITY);
    },
    [navigate]
  );

  // Render icon card
  const renderIconCard = useCallback(
    (icon: FeaturedIcon) => (
      <IonCard
        className="discover-icon-card"
        onClick={() => handleIconSetClick(icon.iconSetId)}
      >
        <IonCardContent>
          <div className="discover-icon-preview">
            {icon.svg ? (
              <div
                className="discover-icon-svg"
                dangerouslySetInnerHTML={{ __html: icon.svg }}
              />
            ) : (
              <div className="discover-icon-placeholder" />
            )}
          </div>
          <div className="discover-icon-info">
            <span className="discover-icon-name">{icon.name}</span>
            <span className="discover-icon-set">{icon.iconSetName}</span>
            {icon.creatorUn && (
              <span className="discover-icon-creator">by @{icon.creatorUn}</span>
            )}
          </div>
        </IonCardContent>
      </IonCard>
    ),
    [handleIconSetClick]
  );

  // Render icon set card
  const renderIconSetCard = useCallback(
    (iconSet: FeaturedIconSet) => (
      <IonCard
        className="discover-set-card"
        onClick={() => handleIconSetClick(iconSet.id)}
      >
        <IonCardContent>
          <div className="discover-set-info">
            <span className="discover-set-name">{iconSet.name}</span>
            {iconSet.description && (
              <span className="discover-set-desc">{iconSet.description}</span>
            )}
            <span className="discover-set-meta">
              {iconSet.iconCount} icons
              {iconSet.creatorUn && ` \u2022 by @${iconSet.creatorUn}`}
            </span>
          </div>
        </IonCardContent>
      </IonCard>
    ),
    [handleIconSetClick]
  );

  // Render theme card
  const renderThemeCard = useCallback(
    (theme: FeaturedTheme) => (
      <IonCard
        className="discover-theme-card"
        onClick={() => handleThemeClick(theme.id)}
      >
        <IonCardContent>
          <div className="discover-theme-info">
            <span className="discover-theme-name">{theme.name}</span>
            {theme.description && (
              <span className="discover-theme-desc">{theme.description}</span>
            )}
            {theme.creatorUn && (
              <span className="discover-theme-creator">by @{theme.creatorUn}</span>
            )}
          </div>
        </IonCardContent>
      </IonCard>
    ),
    [handleThemeClick]
  );

  // Show consent screen if not yet consented
  if (hasUGCConsent === null) {
    return <DelayedSpinner delay={300} />;
  }

  if (hasUGCConsent === false) {
    return (
      <IonContent>
        <UGCConsentInline onAccept={() => setHasUGCConsent(true)} />
      </IonContent>
    );
  }

  // Check if all sections are done loading
  const allLoaded =
    Object.values(loadingIcons).every((l) => !l) &&
    Object.values(loadingIconSets).every((l) => !l) &&
    Object.values(loadingThemes).every((l) => !l);

  // Check if all sections are empty
  const allEmpty =
    Object.values(iconsByPeriod).every((arr) => arr.length === 0) &&
    Object.values(iconSetsByPeriod).every((arr) => arr.length === 0) &&
    Object.values(themesByPeriod).every((arr) => arr.length === 0);

  // Show single loading spinner until initial data loads
  if (!allLoaded) {
    return <DelayedSpinner delay={300} />;
  }

  if (allEmpty) {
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
    <IonContent className="discover-page-content">
      {/* Icons Section */}
      <div className="discover-content-group">
        <h1 className="discover-group-title">Top Icons</h1>
        <div className="discover-sections-container">
          {PERIODS.map(({ key: period, label }) => (
            <FeaturedSection
              key={`icons-${period}`}
              title={label}
              items={iconsByPeriod[period]}
              loading={loadingIcons[period]}
              renderItem={renderIconCard}
            />
          ))}
        </div>
      </div>

      {/* Icon Sets Section */}
      <div className="discover-content-group">
        <h1 className="discover-group-title">Top Icon Sets</h1>
        <div className="discover-sections-container">
          {PERIODS.map(({ key: period, label }) => (
            <FeaturedSection
              key={`sets-${period}`}
              title={label}
              items={iconSetsByPeriod[period]}
              loading={loadingIconSets[period]}
              renderItem={renderIconSetCard}
            />
          ))}
        </div>
      </div>

      {/* Themes Section */}
      <div className="discover-content-group">
        <h1 className="discover-group-title">Top Themes</h1>
        <div className="discover-sections-container">
          {PERIODS.map(({ key: period, label }) => (
            <FeaturedSection
              key={`themes-${period}`}
              title={label}
              items={themesByPeriod[period]}
              loading={loadingThemes[period]}
              renderItem={renderThemeCard}
            />
          ))}
        </div>
      </div>
    </IonContent>
  );
};

export default DiscoverPage;
