/**
 * Budget Data Refinements
 *
 * Cross-entity validation logic that can be composed with the base schema.
 * These refinements ensure data integrity across accounts, categories, and flows.
 */

import { z } from 'zod';
import { DateUtils } from '../../utils/DateUtils';
import type { BaseBackupData } from './base';

// =============================================================================
// Account Refinements
// =============================================================================

/**
 * Validates no duplicate account names exist
 */
export const noDuplicateAccountNames = (
  accounts: BaseBackupData['accounts'],
): boolean => {
  const names = accounts.map((a) => a.nm.toLowerCase());
  return names.length === new Set(names).size;
};

// =============================================================================
// Category Refinements
// =============================================================================

/**
 * Validates no duplicate category names within same type
 */
export const noDuplicateCategoryNames = (
  categories: BaseBackupData['categories'],
): boolean => {
  const incomeNames = categories
    .filter((c) => c.typ === 'I')
    .map((c) => c.nm.toLowerCase());
  const expenseNames = categories
    .filter((c) => c.typ === 'E')
    .map((c) => c.nm.toLowerCase());
  const transferNames = categories
    .filter((c) => c.typ === 'T')
    .map((c) => c.nm.toLowerCase());

  return (
    incomeNames.length === new Set(incomeNames).size &&
    expenseNames.length === new Set(expenseNames).size &&
    transferNames.length === new Set(transferNames).size
  );
};

/**
 * Validates all parent references exist and are valid category names
 */
export const validParentReferences = (
  categories: BaseBackupData['categories'],
): boolean => {
  const categoryNames = categories.map((c) => c.nm);
  const invalidCategories: Array<{
    name: string;
    parent: string;
    isFirebaseId: boolean;
  }> = [];

  categories.forEach((c) => {
    if (!c.par) return;
    const looksLikeFirebaseId = /^[a-zA-Z0-9]{15,25}$/.test(c.par);
    if (looksLikeFirebaseId || !categoryNames.includes(c.par)) {
      invalidCategories.push({
        name: c.nm,
        parent: c.par,
        isFirebaseId: looksLikeFirebaseId,
      });
    }
  });

  if (invalidCategories.length > 0) {
    const details = invalidCategories.map((item) => {
      if (item.isFirebaseId) {
        return `"${item.name}" has Firebase ID parent "${item.parent}"`;
      }
      return `"${item.name}" references non-existent parent "${item.parent}"`;
    });
    console.error(`Invalid parent category references: ${details.join(', ')}`);
    console.error(
      'Note: Parent field should contain a category name, not a Firebase document ID',
    );
  }

  return invalidCategories.length === 0;
};

/**
 * Validates no category is its own parent
 */
export const noSelfReferencingCategories = (
  categories: BaseBackupData['categories'],
): boolean => {
  const selfReferencing = categories.filter((c) => c.par && c.par === c.nm);
  if (selfReferencing.length > 0) {
    const names = selfReferencing.map((c) => `"${c.nm}"`).join(', ');
    console.error(`Categories cannot be their own parent: ${names}`);
  }
  return selfReferencing.length === 0;
};

/**
 * Validates no circular parent references
 */
export const noCircularParentReferences = (
  categories: BaseBackupData['categories'],
): boolean => {
  const checkCircular = (
    catName: string,
    visited: Set<string> = new Set(),
  ): boolean => {
    if (visited.has(catName)) return false;
    visited.add(catName);
    const cat = categories.find((c) => c.nm === catName);
    if (!cat || !cat.par) return true;
    return checkCircular(cat.par, visited);
  };

  const circularCategories = categories.filter((c) => !checkCircular(c.nm));
  if (circularCategories.length > 0) {
    const names = circularCategories.map((c) => `"${c.nm}"`).join(', ');
    console.error(`Circular parent reference detected in categories: ${names}`);
  }
  return circularCategories.length === 0;
};

// =============================================================================
// Flow Refinements
// =============================================================================

/**
 * Validates all flows reference existing accounts and categories
 */
export const validFlowReferences = (data: BaseBackupData): boolean => {
  const accountNames = new Set(data.accounts.map((a) => a.nm));
  const categoryNames = new Set(data.categories.map((c) => c.nm));

  const invalidFlows = data.flows.filter(
    (flow) => !accountNames.has(flow.act) || !categoryNames.has(flow.cat),
  );

  if (invalidFlows.length > 0) {
    console.error('Invalid flow references found:');
    invalidFlows.forEach((flow) => {
      if (!accountNames.has(flow.act)) {
        console.error(`  Flow "${flow.nm}": account "${flow.act}" not found`);
      }
      if (!categoryNames.has(flow.cat)) {
        console.error(`  Flow "${flow.nm}": category "${flow.cat}" not found`);
      }
    });
    console.error('Available accounts:', Array.from(accountNames));
    console.error('Available categories:', Array.from(categoryNames));
  }

  return invalidFlows.length === 0;
};

/**
 * Validates transfer flows have correct xfr field configuration
 */
export const validTransferFlows = (data: BaseBackupData): boolean => {
  const accountNames = new Set(data.accounts.map((a) => a.nm));
  const categoryMap = new Map(data.categories.map((c) => [c.nm, c]));
  const invalidTransfers: Array<{ item: string; issue: string }> = [];

  data.flows.forEach((item) => {
    const category = categoryMap.get(item.cat);
    if (!category) return;

    const isTransferCategory = category.typ === 'T';
    const hasXfrField = item.xfr !== undefined && item.xfr !== null;

    if (isTransferCategory && !hasXfrField) {
      invalidTransfers.push({
        item: item.nm,
        issue: `has transfer category "${item.cat}" but missing xfr field`,
      });
    }

    if (!isTransferCategory && hasXfrField) {
      invalidTransfers.push({
        item: item.nm,
        issue: `has xfr field but category "${item.cat}" is not a transfer (type ${category.typ})`,
      });
    }

    if (hasXfrField && !accountNames.has(item.xfr!)) {
      invalidTransfers.push({
        item: item.nm,
        issue: `xfr field "${item.xfr}" does not match any account`,
      });
    }
  });

  if (invalidTransfers.length > 0) {
    console.error('Invalid transfer items found:');
    invalidTransfers.forEach(({ item, issue }) => {
      console.error(`  Flow "${item}": ${issue}`);
    });
    console.error('Available accounts:', Array.from(accountNames));
    console.error(
      'Transfer categories:',
      Array.from(categoryMap.values())
        .filter((c) => c.typ === 'T')
        .map((c) => c.nm),
    );
  }

  return invalidTransfers.length === 0;
};

// =============================================================================
// Schedule Refinements
// =============================================================================

/**
 * Validates schedule end date is after begin date
 */
export const validScheduleDateRange = (schedule: {
  beg?: string;
  end?: string;
  hasEnd?: boolean;
}): boolean => {
  if (schedule.hasEnd && !schedule.end) {
    return false;
  }
  if (schedule.beg && schedule.end) {
    const beginDate = DateUtils.toDateAtNoon(schedule.beg);
    const endDate = DateUtils.toDateAtNoon(schedule.end);
    if (endDate <= beginDate) {
      return false;
    }
  }
  return true;
};

/**
 * Validates repeating schedule has valid weekly or monthly configuration
 */
export const validRepeatConfiguration = (schedule: {
  rep?: boolean;
  weekly?: boolean;
  dys?: number[];
  dts?: number[];
  on?: string;
}): boolean => {
  if (schedule.rep) {
    const hasWeeklyConfig =
      schedule.weekly === true && !!schedule.dys && schedule.dys.length > 0;
    const hasMonthlyConfig =
      schedule.weekly === false && !!schedule.dts && schedule.dts.length > 0;
    return hasWeeklyConfig || hasMonthlyConfig;
  }
  if (!schedule.rep && !schedule.on) {
    return false;
  }
  return true;
};

// =============================================================================
// Composite Refinement
// =============================================================================

/**
 * Apply all refinements to base schema
 * Returns a new schema with all cross-entity validations
 */
export function applyRefinements<T extends z.ZodType<BaseBackupData>>(
  schema: T,
) {
  return schema
    .refine(
      (data) => noDuplicateAccountNames(data.accounts),
      'Duplicate account names found',
    )
    .refine(
      (data) => noDuplicateCategoryNames(data.categories),
      'Duplicate category names found within same type',
    )
    .refine(
      (data) => validParentReferences(data.categories),
      'Invalid parent category reference (check console for details)',
    )
    .refine(
      (data) => noSelfReferencingCategories(data.categories),
      'A category cannot be its own parent (check console for details)',
    )
    .refine(
      (data) => noCircularParentReferences(data.categories),
      'Circular parent reference detected (check console for details)',
    )
    .refine(
      (data) => validFlowReferences(data),
      'One or more flows reference non-existent accounts or categories (check console for details)',
    )
    .refine(
      (data) => validTransferFlows(data),
      'One or more transfer flows are invalid (check console for details)',
    );
}
