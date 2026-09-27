import type { Category } from '@my-eb-app/shared/types/budget-tracker';

/** The three category types, labeled as the category form shows them. */
export const CATEGORY_TYPE_OPTIONS: Array<{
  label: string;
  value: Category['typ'];
}> = [
  { label: 'Income', value: 'I' },
  { label: 'Expense', value: 'E' },
  { label: 'Transfer', value: 'T' },
];

export function categoryTypeLabel(typ: Category['typ']): string | undefined {
  return CATEGORY_TYPE_OPTIONS.find((option) => option.value === typ)?.label;
}
