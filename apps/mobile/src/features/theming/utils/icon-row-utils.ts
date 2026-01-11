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
  /** Unique ID (from database for community icons, generated for defaults) */
  id: string;
  key: string;
  lucideIcon: string;
  nm: string;
  desc: string;
  svg: string | null;
  sts: string;
  category: string;
  /** AI prompt used for generation */
  aiPmt: string | null;
  /** Timestamp when text moderation passed */
  txtModAt: string | null;
  /** Timestamp when image moderation passed */
  modAt: string | null;
  /** Search tags/synonyms for the icon */
  tags: string[] | null;
  /** AI-expanded visual description for generating variations */
  expDesc: string | null;
  /** Per-icon corner smoothing override (0-100, null = use icon set default) */
  cornerSmoothing: number | null;
  /** Like count (community icons only) */
  likeCnt?: number;
  /** Whether current user has liked this icon (community icons only) */
  isLiked?: boolean;
}

// Build a lookup map from icon name to category
const iconCategoryMap = new Map<string, string>(
  BudgetIcons.map((icon) => [icon.icon, icon.category || 'Uncategorized']),
);

// Build a lookup map from icon name to synonyms (tags)
const iconSynonymsMap = new Map<string, string[]>(
  BudgetIcons.map((icon) => [icon.icon, icon.synonyms || []]),
);

/**
 * Generates default icon rows from BudgetingIcons enum
 * Keys use PascalCase to match Lucide icon names (e.g., "ShoppingCart")
 */
export function generateDefaultIconRows(): IconRowData[] {
  const iconNames = Object.values(BudgetingIcons);
  return iconNames.map((iconName) => {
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
      category: iconCategoryMap.get(iconName) || 'Uncategorized',
      aiPmt: null,
      txtModAt: null,
      modAt: null,
      tags: iconSynonymsMap.get(iconName) || null,
      expDesc: null,
      cornerSmoothing: null,
    };
  });
}

/**
 * Converts EffectiveIcon array to IconRowData array
 * Keys use PascalCase to match Lucide icon names
 */
export function effectiveIconsToRows(icons: EffectiveIcon[]): IconRowData[] {
  return icons.map((icon) => {
    // keyToIconName handles both PascalCase (pass-through) and kebab-case (conversion)
    const lucideIconName = keyToIconName(icon.key);
    // Use category from database if available, otherwise fall back to local map
    const category =
      icon.cat || iconCategoryMap.get(lucideIconName) || 'Uncategorized';
    // Use tags from database if available, otherwise fall back to local synonyms
    const tags =
      icon.tags || iconSynonymsMap.get(lucideIconName) || null;
    return {
      // Use real ID from database if available (for community icons), otherwise generate one
      id: icon.id || `icon-${icon.key}`,
      key: icon.key,
      lucideIcon: lucideIconName,
      nm: icon.nm,
      desc: icon.desc,
      svg: icon.svg,
      sts: icon.sts,
      category,
      aiPmt: icon.aiPmt ?? null,
      txtModAt: icon.txtModAt ?? null,
      modAt: icon.modAt ?? null,
      tags,
      expDesc: icon.expDesc ?? null,
      cornerSmoothing: icon.cornerSmoothing ?? null,
      likeCnt: icon.likeCnt,
      isLiked: icon.isLiked,
    };
  });
}
