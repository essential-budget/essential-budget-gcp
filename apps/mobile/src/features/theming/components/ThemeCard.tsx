/**
 * ThemeCard - Visual preview card for theme browsing
 *
 * Displays a theme with:
 * - Color swatches preview
 * - Name and description
 * - Like count and AI badge
 * - Copy button for community themes
 */

import React, { useCallback, useMemo, useState } from 'react';
import {
  IonCard,
  IonCardHeader,
  IonCardTitle,
  IonCardSubtitle,
  IonCardContent,
  IonButton,
  IonIcon,
  IonChip,
  IonSpinner,
} from '@ionic/react';
import { heart, heartOutline, copy, sparkles } from 'ionicons/icons';
import type { ThemeListItem, ThemeData } from '@my-eb-app/shared/schemas/budget-tracker';
import { useTheme } from '@/core/contexts/ThemeContext';
import './ThemeCard.scss';

interface ThemeCardProps {
  theme: ThemeListItem;
  themeData?: ThemeData | null;
  isOwner?: boolean;
  isLiked?: boolean;
  onCopy?: (themeId: string) => void;
  onLike?: (themeId: string, isLiked: boolean) => void;
  onClick?: (theme: ThemeListItem) => void;
  onPreview?: (theme: ThemeListItem) => void;
}

export const ThemeCard: React.FC<ThemeCardProps> = ({
  theme,
  themeData,
  isOwner = false,
  isLiked = false,
  onCopy,
  onLike,
  onClick,
  onPreview,
}) => {
  const { isDark } = useTheme();
  const [copying, setCopying] = useState(false);
  const [liking, setLiking] = useState(false);

  // Get colors for the preview swatches
  const swatchColors = useMemo(() => {
    if (!themeData) {
      // Fallback colors if theme data not loaded
      return ['#3880ff', '#5260ff', '#2dd36f', '#ffc409', '#eb445a'];
    }

    const variant = isDark ? themeData.dark : themeData.light;
    return [
      variant.colors.primary,
      variant.colors.secondary,
      variant.colors.tertiary,
      variant.colors.success,
      variant.colors.danger,
    ];
  }, [themeData, isDark]);

  const handleCopy = useCallback(
    async (e: React.MouseEvent) => {
      e.stopPropagation();
      if (!onCopy || copying) return;

      setCopying(true);
      try {
        await onCopy(theme.id);
      } finally {
        setCopying(false);
      }
    },
    [onCopy, theme.id, copying],
  );

  const handleLike = useCallback(
    async (e: React.MouseEvent) => {
      e.stopPropagation();
      if (!onLike || liking) return;

      setLiking(true);
      try {
        await onLike(theme.id, !isLiked);
      } finally {
        setLiking(false);
      }
    },
    [onLike, theme.id, isLiked, liking],
  );

  const handleClick = useCallback(() => {
    onClick?.(theme);
  }, [onClick, theme]);

  const handlePreview = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      onPreview?.(theme);
    },
    [onPreview, theme],
  );

  return (
    <IonCard className="theme-card" button onClick={handleClick}>
      {/* Color Swatches Preview */}
      <div className="theme-card__swatches">
        {swatchColors.map((color, index) => (
          <div
            key={index}
            className="theme-card__swatch"
            style={{ backgroundColor: color }}
          />
        ))}
      </div>

      <IonCardHeader>
        <IonCardTitle className="theme-card__title">
          {theme.nm}
          {theme.ai && (
            <IonIcon icon={sparkles} className="theme-card__ai-badge" />
          )}
        </IonCardTitle>
        {theme.desc && (
          <IonCardSubtitle className="theme-card__description">
            {theme.desc}
          </IonCardSubtitle>
        )}
      </IonCardHeader>

      <IonCardContent className="theme-card__content">
        <div className="theme-card__stats">
          {/* Like count */}
          <IonChip
            outline
            className={`theme-card__like-chip ${isLiked ? 'liked' : ''}`}
            onClick={handleLike}
          >
            {liking ? (
              <IonSpinner name="dots" />
            ) : (
              <>
                <IonIcon icon={isLiked ? heart : heartOutline} />
                <span>{theme.likeCnt ?? 0}</span>
              </>
            )}
          </IonChip>

          {/* Copy count if available */}
          {theme.cpCnt !== undefined && theme.cpCnt > 0 && (
            <IonChip outline className="theme-card__copy-count">
              <IonIcon icon={copy} />
              <span>{theme.cpCnt}</span>
            </IonChip>
          )}
        </div>

        <div className="theme-card__actions">
          {/* Preview button */}
          {onPreview && (
            <IonButton size="small" fill="outline" onClick={handlePreview}>
              Preview
            </IonButton>
          )}

          {/* Copy button (for non-owned themes) */}
          {!isOwner && onCopy && (
            <IonButton
              size="small"
              fill="solid"
              onClick={handleCopy}
              disabled={copying}
            >
              {copying ? (
                <IonSpinner name="crescent" />
              ) : (
                <>
                  <IonIcon slot="start" icon={copy} />
                  Copy
                </>
              )}
            </IonButton>
          )}
        </div>
      </IonCardContent>
    </IonCard>
  );
};
