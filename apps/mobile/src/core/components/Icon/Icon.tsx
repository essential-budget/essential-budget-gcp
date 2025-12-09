import { FC, useState, useEffect } from 'react';
import { LucideIcon } from 'lucide-react';
// import { usePlatformIcon } from '@/core/contexts/PlatformIconContext';
import { HelpCircle } from 'lucide-react';
import { BudgetingIcons } from '@/core/features/icons/generated/BudgetingIcons';
import {
  getBudgetingIcon,
  isBudgetingIcon,
} from '@/core/features/icons/generated/BudgetingIconMap';
import { getLucideIcon } from '@/core/features/icons/generated/LucideIconMap';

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
  /** The icon name from the LucideIcons enum (ignored if svg is provided) */
  icon?: BudgetingIcons | string;
  /** Custom SVG content to render instead of a Lucide icon */
  svg?: string | null;
  /** Optional custom stroke width. If not provided, uses platform-specific default */
  strokeWidth?: number;
  /** Optional slot for positioning within Ionic components */
  slot?: string;
  /** Optional color override. Uses theme-sensitive default if not provided */
  color?: string;
  border?: boolean;
  borderColor?: string;
  backgroundColor?: string;
  width?: string;
  /** Allow CSS to control border color via custom properties */
  useCssBorderColor?: boolean;
  /** Remove the 10% outer padding around the icon content */
  addPadding?: boolean;
}

export const Icon: FC<IconProps> = ({
  className,
  icon,
  svg,
  strokeWidth = 2,
  color = 'var(--ion-text-color)',
  border = false,
  borderColor, // = 'var(--ion-text-color)',
  backgroundColor: _backgroundColor, // Preserved for API compatibility but not currently rendered
  width = '1.875rem', // at 100%
  useCssBorderColor = false,
  addPadding = false,
}) => {
  const [IconComponent, setIconComponent] = useState<LucideIcon | null>(null);

  useEffect(() => {
    // Skip loading Lucide icon if we have custom SVG
    if (svg) {
      setIconComponent(null);
      return;
    }

    // Reset states
    setIconComponent(null);

    if (!icon) return;

    // Try budgeting icons first, then fall back to full Lucide icon set
    if (isBudgetingIcon(icon)) {
      setIconComponent(getBudgetingIcon(icon));
    } else {
      // Fall back to full Lucide icon set for non-budgeting icons (e.g., GripHorizontal)
      setIconComponent(getLucideIcon(icon));
    }
  }, [icon, svg]);

  const containerStyle: React.CSSProperties = {
    color,
    transition: 'all 0.2s ease',
    border: border
      ? useCssBorderColor
        ? '1px solid var(--current-border-color, var(--ion-text-color))'
        : `1px solid ${borderColor}`
      : 'unset',
    borderRadius: border ? '0.25rem' : 'none',
    padding: addPadding ? '0.25rem' : 0,
    width,
    minWidth: width,
    height: width,
    minHeight: width,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  };

  const iconStyle: React.CSSProperties = {
    ...containerStyle,
    strokeWidth,
  };

  // If custom SVG is provided, render it
  if (svg) {
    if (!isValidSvg(svg)) {
      return (
        <div className={className} style={containerStyle} aria-hidden="true">
          <HelpCircle style={{ width: '100%', height: '100%' }} />
        </div>
      );
    }

    // Ensure SVG fills the container
    let normalizedSvg = svg;
    if (!svg.includes('width="100%"')) {
      normalizedSvg = svg.replace('<svg', '<svg width="100%" height="100%"');
    }

    return (
      <div
        className={className}
        style={containerStyle}
        aria-hidden="true"
        dangerouslySetInnerHTML={{ __html: normalizedSvg }}
      />
    );
  }

  // If Lucide icon component is loaded, render it
  if (IconComponent) {
    return (
      <IconComponent
        className={className}
        style={iconStyle}
        aria-hidden="true"
      />
    );
  }

  // If we're loading or had an error, show fallback
  return (
    <HelpCircle className={className} style={iconStyle} aria-hidden="true" />
  );
};
