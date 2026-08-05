/**
 * Cross-type reparenting in the categories tree.
 *
 * Outside search the tree renders one SortableTree per type (Income,
 * Transfers, Expenses), so a drag physically cannot cross types. The SEARCH
 * view flattens all three into a single tree, where dropping an expense under
 * an income parent is reachable. Nothing downstream re-derived the type, and
 * the sign rule reads the type off the category, so the mismatch was silent.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
import type { Category } from '@my-eb-app/shared/types/budget-tracker';

const { mockData, mockService, mocks } = vi.hoisted(() => {
  const mockData = { categories: [] as unknown[] };
  return {
    mockData,
    mockService: {
      categories$: {
        subscribe: (cb: any) => {
          const next = cb.next ?? cb;
          next(mockData.categories);
          return { unsubscribe() {} };
        },
      },
      selectedCategory$: {
        subscribe: (cb: any) => {
          const next = cb.next ?? cb;
          next(null);
          return { unsubscribe() {} };
        },
      },
      selectCategory: vi.fn(),
      updateCategories: vi.fn(async (..._args: unknown[]) => undefined),
    },
    mocks: {
      requestOrThrow: vi.fn(async (fn: any) => fn({})),
      presentWarning: vi.fn(),
      // Captured from the flat (search) tree so the test can fire a drop.
      onDrop: null as null | ((...args: any[]) => Promise<void>),
    },
  };
});

vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({ budgetTrackerService: mockService }),
}));
vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({ requestOrThrow: mocks.requestOrThrow }),
}));
vi.mock('@/core/hooks/useAppToast', () => ({
  useAppToast: () => ({ presentWarning: mocks.presentWarning }),
}));
vi.mock('@/features/budget-tracker/hooks/useBudgetPermission', () => ({
  useBudgetPermission: () => ({ canEditContent: true }),
}));
vi.mock('@/core/contexts/ThemeContext', () => ({
  useTheme: () => ({
    palette: { pal: ['#111111'], inc: '#00aa00' },
    backgroundColor: '#ffffff',
  }),
}));
vi.mock(
  '@/features/budget-tracker/categories-mgmt/components/CategoriesToolbar',
  () => ({ default: () => null }),
);
vi.mock('./SetupEmptyState', () => ({ default: () => null }));
vi.mock('@/core/components/EmptyListMessage', () => ({ default: () => null }));
vi.mock('@/core/components/DelayedSpinner', () => ({ default: () => null }));

// Capture the flat tree's onDrop; the per-type trees pass a headerLabel.
vi.mock('@/core/components/SortableTree/SortableTree', () => ({
  SortableTree: ({ onDrop, headerLabel }: any) => {
    if (!headerLabel && onDrop) mocks.onDrop = onDrop;
    return <div data-testid={`tree-${headerLabel ?? 'flat'}`} />;
  },
}));

import CategoriesView from './CategoriesView';

function makeCategory(over: Partial<Category>): Category {
  return {
    bgt: 'b1',
    des: '',
    icn: 'FolderKanban',
    sort: 100,
    upd: '2026-05-01',
    ...over,
  } as unknown as Category;
}

const salary = makeCategory({ id: 'inc-1', nm: 'Salary', typ: 'I' });
const groceries = makeCategory({ id: 'exp-1', nm: 'Groceries', typ: 'E' });
const rent = makeCategory({ id: 'exp-2', nm: 'Rent', typ: 'E' });

/** Renders the view, then drives it into the flat search tree. */
async function renderSearching() {
  let handleSearch: ((q: string) => void) | undefined;
  render(
    <CategoriesView
      onReady={(search) => {
        handleSearch = search;
      }}
    />,
  );
  await waitFor(() => expect(handleSearch).toBeDefined());
  // "e" matches all three fixture names, so every type lands in one tree.
  act(() => handleSearch!('e'));
  await screen.findByTestId('tree-flat');
  await waitFor(() => expect(mocks.onDrop).toBeTruthy());
}

const treeItems = [
  { id: 'inc-1', children: [{ id: 'exp-1', children: [] }] },
  { id: 'exp-2', children: [] },
];

beforeEach(() => {
  vi.clearAllMocks();
  mocks.onDrop = null;
  mockData.categories = [salary, groceries, rent];
});

describe('CategoriesView - cross-type reparenting in the search view', () => {
  it('refuses an expense dropped under an income parent', async () => {
    await renderSearching();

    await expect(
      mocks.onDrop!('exp-1', 'inc-1', null, treeItems),
    ).rejects.toThrow(/cross-type/i);

    expect(mockService.updateCategories).not.toHaveBeenCalled();
    expect(mocks.presentWarning).toHaveBeenCalledWith(
      'A category can only sit under a parent of the same type.',
    );
  });

  it('allows a drop under a parent of the same type', async () => {
    await renderSearching();

    await mocks.onDrop!('exp-1', 'exp-2', null, [
      { id: 'exp-2', children: [{ id: 'exp-1', children: [] }] },
    ]);

    expect(mocks.presentWarning).not.toHaveBeenCalled();
    expect(mockService.updateCategories).toHaveBeenCalledTimes(1);
    const [[updates]] = mockService.updateCategories.mock.calls as any;
    expect(updates[0]).toMatchObject({ id: 'exp-1', par: 'exp-2' });
  });

  it('allows a drop back to the top level', async () => {
    mockData.categories = [
      salary,
      makeCategory({ id: 'exp-1', nm: 'Groceries', typ: 'E', par: 'exp-2' }),
      rent,
    ];
    await renderSearching();

    await mocks.onDrop!('exp-1', null, null, [
      { id: 'exp-1', children: [] },
      { id: 'exp-2', children: [] },
    ]);

    expect(mocks.presentWarning).not.toHaveBeenCalled();
    expect(mockService.updateCategories).toHaveBeenCalledTimes(1);
  });
});
