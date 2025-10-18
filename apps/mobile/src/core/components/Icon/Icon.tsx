import { FC, useState, useEffect } from 'react';
import { LucideIcon } from 'lucide-react';
// import { usePlatformIcon } from '@/core/contexts/PlatformIconContext';
import { HelpCircle } from 'lucide-react';
import { BudgetingIcons } from '@/core/features/icons/generated/BudgetingIcons';
import { getBudgetingIcon } from '@/core/features/icons/generated/BudgetingIconMap';

export interface IconProps {
  className?: string;
  /** The icon name from the LucideIcons enum */
  icon: BudgetingIcons | string;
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
}

export const Icon: FC<IconProps> = ({
  className,
  icon,
  strokeWidth = 2,
  color = 'var(--ion-text-color)',
  border = true,
  borderColor = 'var(--ion-text-color)',
  backgroundColor,
  width = '1.5625rem', // 25px at 100%, scales from 21.25px (85%) to 50px (200%)
  useCssBorderColor = false,
}) => {
  // const { settings } = usePlatformIcon();
  const [IconComponent, setIconComponent] = useState<LucideIcon | null>(null);

  // Increase the default stroke width from the context
  // const defaultStrokeWidth = settings.strokeWidth * 1.2;

  // Increase the default size from the context
  // const defaultSize = Math.round(settings.size * 1.25);

  useEffect(() => {
    // Reset states
    setIconComponent(null);

    try {
      // Get the Lucide icon component from the map
      const IconComponent = getBudgetingIcon(icon);
      setIconComponent(IconComponent);
    } catch (err) {
      console.warn(`Icon ${icon} not found:`, err);
    }
  }, [icon]);

  const iconStyle = {
    strokeWidth,
    // Use a CSS variable that is more visible in both light and dark themes
    // --ion-text-color provides good contrast in both themes
    color,
    backgroundColor,
    // transform: settings.transform,
    transition: 'all 0.2s ease',
    // Add opacity to make it slightly softer
    // opacity: 0.85,
    // Allow CSS to control border color when useCssBorderColor is true
    border: border
      ? useCssBorderColor
        ? '1px solid var(--current-border-color, var(--ion-text-color))'
        : `1px solid ${borderColor}`
      : 'unset',
    borderRadius: border ? '0.25rem' : 'none', // 4px at 100%, scales from 3.4px (85%) to 8px (200%)
    padding: '0.25rem', // 4px at 100%, scales from 3.4px (85%) to 8px (200%)
    width,
    minWidth: width,
    height: width,
    minHeight: width,
  };

  // If icon is a component, use it directly
  if (IconComponent) {
    return (
      <IconComponent
        className={className}
        style={iconStyle}
        // Add aria-hidden since these are decorative icons
        aria-hidden="true"
      />
    );
  }

  // If we're loading or had an error, show fallback
  return (
    <HelpCircle className={className} style={iconStyle} aria-hidden="true" />
  );
};
