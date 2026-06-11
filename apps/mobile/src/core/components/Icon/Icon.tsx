import { FC, useEffect, useMemo, useState } from 'react';
import { IonIcon } from '@ionic/react';
import { LucideIcon } from 'lucide-react';
import { HelpCircle } from 'lucide-react';
import { BudgetingIcons } from '@/core/features/icons/generated/BudgetingIcons';
import {
  getBudgetingIcon,
  isBudgetingIcon,
} from '@/core/features/icons/generated/BudgetingIconMap';
import {
  ensureLucideMapLoaded,
  getLoadedLucideIcon,
  isLucideMapLoaded,
} from '@/core/features/icons/lazyLucideIconMap';
import { ScalableBadge } from '@/core/components/ScalableBadge';
import { sanitizeSvg } from '@/core/utils/sanitizeSvg';
import './Icon.scss';

/**
 * Default icon size - 1.75rem = 28px at 100% font size (16px base)
 */
const DEFAULT_ICON_SIZE = '1.75rem';

export interface IconProps {
  className?: string;
  /** Lucide icon name from BudgetingIcons enum or string */
  icon?: BudgetingIcons | string;
  /** Ionicon - pass the imported ionicon object (e.g., search, menu from ionicons/icons) */
  ionIcon?: string;
  /** Path to SVG file (e.g., '/assets/icons/pencil.svg') */
  src?: string;
  /** Custom SVG content to render inline */
  svg?: string | null;
  /** Icon size in rem/px - defaults to 1.1rem (scales with font at 80% rate) */
  size?: string;
  /** @deprecated Use size instead */
  width?: string;
  /** Optional custom stroke width for Lucide icons */
  strokeWidth?: number;
  /** Optional slot for positioning within Ionic components */
  slot?: string;
  /** Optional color override. Uses theme-sensitive default if not provided */
  color?: string;
  border?: boolean;
  borderColor?: string;
  backgroundColor?: string;
  /** Allow CSS to control border color via custom properties */
  useCssBorderColor?: boolean;
  /** Add padding around the icon */
  addPadding?: boolean;
  /** Custom inline styles */
  style?: React.CSSProperties;
  /** Click handler */
  onClick?: () => void;
  /** Aria label for accessibility */
  ariaLabel?: string;
  /** Test ID for testing */
  testId?: string;
  /** Badge count to display on the icon (shown when > 0, or when 0 if showBadgeWhenZero is true) */
  badgeCount?: number;
  /** Badge importance level - affects badge color (default: 'normal') */
  badgeImportance?: 'high' | 'normal' | 'low';
  /** Show badge even when count is 0 (useful for search results) */
  showBadgeWhenZero?: boolean;
}

export const Icon: FC<IconProps> = ({
  className,
  icon,
  ionIcon,
  src,
  svg,
  size,
  width, // deprecated alias for size
  strokeWidth = 2,
  slot,
  color,
  border = false,
  borderColor,
  useCssBorderColor = false,
  addPadding = false,
  style,
  onClick,
  ariaLabel,
  testId,
  badgeCount,
  badgeImportance = 'normal',
  showBadgeWhenZero = false,
}) => {
  // Use size, fallback to width (deprecated), then default
  const resolvedSize = size || width || DEFAULT_ICON_SIZE;

  // The curated budgeting map resolves synchronously (covers everything the
  // app renders at boot); names outside it need the lazily-loaded full
  // Lucide map (F-H3). While that chunk loads, render a dimension-stable
  // placeholder, then re-render when it resolves.
  const needsFullLucideMap = Boolean(
    icon && !ionIcon && !src && !svg && !isBudgetingIcon(icon),
  );
  const [lucideMapReady, setLucideMapReady] = useState(isLucideMapLoaded);

  useEffect(() => {
    if (!needsFullLucideMap || lucideMapReady) {
      return;
    }
    let cancelled = false;
    ensureLucideMapLoaded().then(() => {
      if (!cancelled) {
        setLucideMapReady(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [needsFullLucideMap, lucideMapReady]);

  const IconComponent = useMemo<LucideIcon | null>(() => {
    // Skip if we have ionIcon, src, or custom SVG
    if (ionIcon || src || svg || !icon) {
      return null;
    }

    // Try budgeting icons first, then fall back to full Lucide icon set
    if (isBudgetingIcon(icon)) {
      return getBudgetingIcon(icon);
    }
    return lucideMapReady ? getLoadedLucideIcon(icon) : null;
  }, [icon, ionIcon, src, svg, lucideMapReady]);

  const containerStyle: React.CSSProperties = {
    // Only set inline color when explicitly provided
    // Otherwise let CSS handle it via currentColor (Icon.scss)
    ...(color && { color }),
    transition: 'all 0.2s ease',
    border: border
      ? useCssBorderColor
        ? '1px solid var(--current-border-color, var(--ion-text-color))'
        : `1px solid ${borderColor}`
      : 'unset',
    borderRadius: border ? '0.25rem' : 'none',
    padding: addPadding ? '0.25rem' : 0,
    width: resolvedSize,
    minWidth: resolvedSize,
    height: resolvedSize,
    minHeight: resolvedSize,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    ...style,
  };

  const baseProps = {
    className: `eb-icon ${className || ''}`.trim(),
    'aria-label': ariaLabel,
    'aria-hidden': !ariaLabel,
    'data-testid': testId,
    onClick,
    slot,
  };

  // Badge color based on importance level
  // high: danger (red) - for urgent notifications
  // normal: primary (blue/theme) - for search results, share counts
  // low: medium (gray) - for less important counts
  const badgeColor =
    badgeImportance === 'high'
      ? 'danger'
      : badgeImportance === 'low'
        ? 'medium'
        : undefined; // undefined uses default primary color

  // Badge styles - positioned at top-right of the icon
  const badgeStyles: React.CSSProperties = {
    position: 'absolute',
    top: '-0.375rem',
    right: '-0.375rem',
    borderRadius: '50%',
    pointerEvents: 'none',
  };

  // Helper to wrap icon with badge if needed
  const wrapWithBadge = (iconElement: React.ReactElement) => {
    // Show badge if count > 0, or if count is 0 and showBadgeWhenZero is true
    const shouldShowBadge =
      (badgeCount !== undefined && badgeCount > 0) ||
      (showBadgeWhenZero && badgeCount === 0);

    if (!shouldShowBadge) {
      return iconElement;
    }
    return (
      <span style={{ position: 'relative', display: 'inline-flex' }}>
        {iconElement}
        <ScalableBadge style={badgeStyles} color={badgeColor}>
          {badgeCount !== undefined && badgeCount > 99 ? '99+' : badgeCount}
        </ScalableBadge>
      </span>
    );
  };

  // Render ionicon (from ionicons/icons) or SVG from src path
  if (ionIcon || src) {
    return wrapWithBadge(
      <span
        {...baseProps}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: resolvedSize,
          height: resolvedSize,
          flexShrink: 0,
          ...style,
        }}
      >
        <IonIcon
          icon={ionIcon}
          src={src}
          style={{
            fontSize: resolvedSize,
            width: resolvedSize,
            height: resolvedSize,
            // Only set inline color when explicitly provided
            // Otherwise let CSS handle it (via IconButton.scss, EBToolbar.scss, etc.)
            ...(color && { color }),
          }}
        />
      </span>,
    );
  }

  // Render custom inline SVG
  if (svg) {
    // Sanitize the untrusted SVG FIRST, then apply the trusted width/height edit
    // to the clean string — never parse/edit attacker bytes after sanitizing.
    const cleanSvg = sanitizeSvg(svg);
    if (!cleanSvg || !cleanSvg.toLowerCase().includes('<svg')) {
      return wrapWithBadge(
        <div {...baseProps} style={containerStyle}>
          <HelpCircle style={{ width: '100%', height: '100%' }} />
        </div>,
      );
    }

    const normalizedSvg = cleanSvg.includes('width="100%"')
      ? cleanSvg
      : cleanSvg.replace('<svg', '<svg width="100%" height="100%"');

    return wrapWithBadge(
      <div
        {...baseProps}
        style={containerStyle}
        dangerouslySetInnerHTML={{ __html: normalizedSvg }}
      />,
    );
  }

  // Render Lucide icon
  if (IconComponent) {
    return wrapWithBadge(
      <IconComponent
        {...baseProps}
        style={{ ...containerStyle, strokeWidth }}
      />,
    );
  }

  // Full Lucide map still loading: hold layout with an empty container of
  // the same dimensions (observer-target rule) rather than flashing a
  // wrong-glyph fallback.
  if (needsFullLucideMap && !lucideMapReady) {
    return wrapWithBadge(<div {...baseProps} style={containerStyle} />);
  }

  // Fallback
  return wrapWithBadge(
    <HelpCircle {...baseProps} style={{ ...containerStyle, strokeWidth }} />,
  );
};
