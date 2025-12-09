/**
 * BudgetIcon - Icon component that automatically uses custom icons from the budget's icon set
 *
 * This component wraps the base Icon component and:
 * - Looks up custom SVG from the current budget's icon set via IconService
 * - Falls back to Lucide icons if no custom SVG exists
 * - Automatically re-renders when icons change (via IconService subscription)
 */

import { FC, memo } from 'react';
import { Icon, type IconProps } from '../Icon/Icon';
import { useCustomSvg } from '@/core/hooks/useIcon';

export interface BudgetIconProps extends Omit<IconProps, 'svg'> {
  /** The icon key (e.g., 'ShoppingCart', 'Home') - used to look up custom SVG */
  icon: string;
}

/**
 * BudgetIcon component - renders custom icon from icon set if available
 *
 * Usage:
 * <BudgetIcon icon="ShoppingCart" />
 * <BudgetIcon icon={category.icn} color="blue" width="2rem" />
 */
export const BudgetIcon: FC<BudgetIconProps> = memo(({ icon, ...props }) => {
  // Look up custom SVG for this icon key
  // Hook subscribes to IconService and re-renders when icons change
  const customSvg = useCustomSvg(icon);

  // If we have a custom SVG, pass it to Icon; otherwise, Icon will use Lucide
  return <Icon {...props} icon={icon} svg={customSvg} />;
});

BudgetIcon.displayName = 'BudgetIcon';

export default BudgetIcon;
