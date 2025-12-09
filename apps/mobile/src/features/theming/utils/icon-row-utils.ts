/**
 * Utility functions for icon row data transformation
 */

import { BudgetingIcons } from '@/core/features/icons/generated/BudgetingIcons';
import { BudgetIcons } from '@/core/features/icons/config/BudgetIcons';
import {
  BUDGETING_ICON_DESCRIPTIONS,
  iconNameToDisplayName,
  keyToIconName,
} from '@my-eb-app/shared';
import type { EffectiveIcon } from '@my-eb-app/shared/schemas/budget-tracker';

export interface IconRowData {
  id: string;
  key: string;
  lucideIcon: string;
  nm: string;
  desc: string;
  svg: string | null;
  sts: string;
  sort: number;
  category: string;
  /** AI prompt used for generation */
  aiPmt: string | null;
  /** Timestamp when text moderation passed */
  txtModAt: string | null;
  /** Timestamp when image moderation passed */
  modAt: string | null;
}

// Build a lookup map from icon name to category
const iconCategoryMap = new Map<string, string>(
  BudgetIcons.map((icon) => [icon.icon, icon.category || 'Uncategorized']),
);

/**
 * Generates default icon rows from BudgetingIcons enum
 * Keys use PascalCase to match Lucide icon names (e.g., "ShoppingCart")
 */
export function generateDefaultIconRows(): IconRowData[] {
  const iconNames = Object.values(BudgetingIcons);
  return iconNames.map((iconName, index) => {
    // Use PascalCase key to match Lucide icon names and database format
    return {
      id: `icon-${iconName}`,
      key: iconName,
      lucideIcon: iconName,
      nm: iconNameToDisplayName(iconName),
      desc:
        BUDGETING_ICON_DESCRIPTIONS[iconName] ||
        `A ${iconNameToDisplayName(iconName).toLowerCase()} icon`,
      svg: null,
      sts: 'pending',
      sort: index,
      category: iconCategoryMap.get(iconName) || 'Uncategorized',
      aiPmt: null,
      txtModAt: null,
      modAt: null,
    };
  });
}

/**
 * Converts EffectiveIcon array to IconRowData array
 * Keys use PascalCase to match Lucide icon names
 */
export function effectiveIconsToRows(icons: EffectiveIcon[]): IconRowData[] {
  return icons.map((icon, index) => {
    // keyToIconName handles both PascalCase (pass-through) and kebab-case (conversion)
    const lucideIconName = keyToIconName(icon.key);
    return {
      id: `icon-${icon.key}`,
      key: icon.key,
      lucideIcon: lucideIconName,
      nm: icon.nm,
      desc: icon.desc,
      svg: icon.svg,
      sts: icon.sts,
      sort: icon.sort ?? index,
      category: iconCategoryMap.get(lucideIconName) || 'Uncategorized',
      aiPmt: icon.aiPmt ?? null,
      txtModAt: icon.txtModAt ?? null,
      modAt: icon.modAt ?? null,
    };
  });
}
