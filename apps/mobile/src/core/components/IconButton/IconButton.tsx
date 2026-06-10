import { forwardRef } from 'react';
import { Icon } from '@/core/components/Icon';
import './IconButton.scss';

/**
 * IconButton - Consistent icon button used throughout the app
 *
 * Uses the Icon component for consistent sizing across the app.
 * Icon component is the single source of truth for icon sizes.
 */

export interface IconButtonProps {
  /** Lucide icon name (e.g., 'Trash', 'Pencil') */
  icon?: string;
  /** Ionicon - pass the imported ionicon object */
  ionIcon?: string;
  /** Path to SVG file */
  src?: string;
  /** Click handler - event is passed for popover positioning */
  onClick?: (e: React.MouseEvent) => void;
  /** Mouse down handler (useful for popover/floating-ui integration) */
  onMouseDown?: (e: React.MouseEvent) => void;
  /** Whether disabled */
  disabled?: boolean;
  /** Accessible label (required for a11y) */
  ariaLabel: string;
  /** Tooltip text */
  title?: string;
  /** Test ID */
  testId?: string;
  /** Additional class name */
  className?: string;
  /** ID for popover trigger */
  id?: string;
  /** Custom icon style (e.g., rotation) */
  iconStyle?: React.CSSProperties;
  /** Animation end handler */
  onAnimationEnd?: () => void;
  /** Custom inline style */
  style?: React.CSSProperties;
  /** Badge count to display on the icon (shown when > 0) */
  badgeCount?: number;
  /** Badge importance level - affects badge color (default: 'normal') */
  badgeImportance?: 'high' | 'normal' | 'low';
  /** Show badge even when count is 0 (useful for search results) */
  showBadgeWhenZero?: boolean;
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(
  (
    {
      icon,
      ionIcon,
      src,
      onClick,
      onMouseDown,
      disabled = false,
      ariaLabel,
      title,
      testId,
      className = '',
      id,
      iconStyle,
      onAnimationEnd,
      style,
      badgeCount,
      badgeImportance,
      showBadgeWhenZero,
    },
    ref,
  ) => {
    return (
      <button
        ref={ref}
        id={id}
        className={`eb-icon-button ${disabled ? 'disabled' : ''} ${className}`}
        onClick={onClick}
        onMouseDown={onMouseDown}
        disabled={disabled}
        aria-label={ariaLabel}
        title={title || ariaLabel}
        data-testid={testId}
        onAnimationEnd={onAnimationEnd}
        style={style}
      >
        <Icon
          icon={icon}
          ionIcon={ionIcon}
          src={src}
          style={iconStyle}
          badgeCount={badgeCount}
          badgeImportance={badgeImportance}
          showBadgeWhenZero={showBadgeWhenZero}
        />
      </button>
    );
  },
);

IconButton.displayName = 'IconButton';

export default IconButton;
