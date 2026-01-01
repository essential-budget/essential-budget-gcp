import { FC, useState, useEffect } from 'react';
import { IonIcon } from '@ionic/react';
import { LucideIcon } from 'lucide-react';
import { HelpCircle } from 'lucide-react';
import { BudgetingIcons } from '@/core/features/icons/generated/BudgetingIcons';
import {
  getBudgetingIcon,
  isBudgetingIcon,
} from '@/core/features/icons/generated/BudgetingIconMap';
import { getLucideIcon } from '@/core/features/icons/generated/LucideIconMap';
import { ScalableBadge } from '@/core/components/ScalableBadge';
import './Icon.scss';

/**
 * Default icon size - 1.75rem = 28px at 100% font size (16px base)
 */
const DEFAULT_ICON_SIZE = '1.75rem';

/**
 * Basic SVG validation - ensures content is SVG and has no script tags.
 * SVG content comes from our backend AI generation, so this is a safety check.
 */
function isValidSvg(content: string): boolean {
  if (!content || typeof content !== 'string') return false;
  const trimmed = content.trim().toLowerCase();
  if (!trimmed.startsWith('<svg')) return false;
  const hasScript = trimmed.includes('<script');
  const hasJsUrl = /javascript\s*:/i.test(content);
  return !hasScript && !hasJsUrl;
}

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
  const [IconComponent, setIconComponent] = useState<LucideIcon | null>(null);

  // Use size, fallback to width (deprecated), then default
  const resolvedSize = size || width || DEFAULT_ICON_SIZE;

  useEffect(() => {
    // Skip loading Lucide icon if we have ionIcon, src, or custom SVG
    if (ionIcon || src || svg) {
      setIconComponent(null);
      return;
    }

    setIconComponent(null);
    if (!icon) return;

    // Try budgeting icons first, then fall back to full Lucide icon set
    if (isBudgetingIcon(icon)) {
      setIconComponent(getBudgetingIcon(icon));
    } else {
      setIconComponent(getLucideIcon(icon));
    }
  }, [icon, ionIcon, src, svg]);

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
      </span>
    );
  }

  // Render custom inline SVG
  if (svg) {
    if (!isValidSvg(svg)) {
      return wrapWithBadge(
        <div {...baseProps} style={containerStyle}>
          <HelpCircle style={{ width: '100%', height: '100%' }} />
        </div>
      );
    }

    let normalizedSvg = svg;
    if (!svg.includes('width="100%"')) {
      normalizedSvg = svg.replace('<svg', '<svg width="100%" height="100%"');
    }

    return wrapWithBadge(
      <div
        {...baseProps}
        style={containerStyle}
        dangerouslySetInnerHTML={{ __html: normalizedSvg }}
      />
    );
  }

  // Render Lucide icon
  if (IconComponent) {
    return wrapWithBadge(
      <IconComponent
        {...baseProps}
        style={{ ...containerStyle, strokeWidth }}
      />
    );
  }

  // Fallback
  return wrapWithBadge(
    <HelpCircle {...baseProps} style={{ ...containerStyle, strokeWidth }} />
  );
};
