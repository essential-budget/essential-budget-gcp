/**
 * What deleting a budget removes, and what it keeps (bug batch R002, D-114).
 *
 * The last-owner Delete Budget dialog renders these lists verbatim, so they
 * are the one place the product states the consequences of a delete. They are
 * bound to the database by `apps/backend/integration-tests/
 * budget-delete-cascade-inventory.test.ts`: every key below needs a probe that
 * seeds its rows and proves the real delete removes (or keeps) them, and every
 * table with a foreign key to `budgets` must be classified under a key or an
 * explicit internal list. A label added here without a probe, or a new
 * referencing table nobody classified, fails that test.
 *
 * Keep the labels in American English and free of bank-connection wording in
 * REMOVES: bank connections belong to the user and survive the delete.
 */

export const BUDGET_DELETION_REMOVES = [
  { key: 'accounts', label: 'All accounts and balances' },
  { key: 'categories', label: 'All categories' },
  {
    key: 'flows',
    label: 'All budget flows, including their schedules and event changes',
  },
  { key: 'transactionHistory', label: 'All transaction history' },
  {
    key: 'receipts',
    label: 'All receipts, including line items, images and receipt rules',
  },
  { key: 'shoppingLists', label: 'All shopping lists' },
  { key: 'recipes', label: 'All recipes' },
  {
    key: 'sharing',
    label:
      'All sharing, including shared access, pending invitations and people who added it from a public link',
  },
  {
    key: 'notifications',
    label: 'Notifications about this budget, for everyone who received one',
  },
] as const;

export const BUDGET_DELETION_KEEPS = [
  {
    key: 'bankConnections',
    label:
      'Your bank connections stay connected; the linked accounts inside this budget are removed.',
  },
] as const;

export type BudgetDeletionRemovesKey =
  (typeof BUDGET_DELETION_REMOVES)[number]['key'];
export type BudgetDeletionKeepsKey =
  (typeof BUDGET_DELETION_KEEPS)[number]['key'];
