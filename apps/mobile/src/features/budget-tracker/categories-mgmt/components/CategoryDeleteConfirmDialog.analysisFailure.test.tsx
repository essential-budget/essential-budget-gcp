/**
 * The category delete-impact analysis reads two streams with a 2 second
 * timeout. Falling back to zero did worse here than under-report the damage:
 * it also set canDeleteWithoutReplacement to true, which cleared the guard
 * that blocks deleting a category still holding subcategories.
 *
 * An unknown impact must read as unknown, and must not offer the delete.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { of, throwError } from 'rxjs';
import type { Category } from '@my-eb-app/shared/types/budget-tracker';

// vi.hoisted runs before imports, so the observables are assigned in beforeEach.
const { mockService } = vi.hoisted(() => ({
  mockService: { flows$: null as unknown, categories$: null as unknown },
}));

vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({ budgetTrackerService: mockService }),
}));
vi.mock('@/core/components/ConfirmDeleteDialog', () => ({
  default: ({
    children,
    isOpen,
    title,
    confirmLabel,
    showConfirmButton,
  }: any) =>
    isOpen ? (
      <div>
        <h1>{title}</h1>
        {showConfirmButton !== false && <button>{confirmLabel}</button>}
        {children}
      </div>
    ) : null,
}));
vi.mock('@ionic/react', () => {
  const Pass = ({ children }: any) => <div>{children}</div>;
  return {
    IonText: Pass,
    IonItem: Pass,
    IonLabel: Pass,
    IonSelect: ({ children }: any) => <select>{children}</select>,
    IonSelectOption: ({ children, value }: any) => (
      <option value={value}>{children}</option>
    ),
    IonButton: ({ children, onClick, disabled }: any) => (
      <button onClick={onClick} disabled={disabled}>
        {children}
      </button>
    ),
  };
});

import CategoryDeleteConfirmDialog from './CategoryDeleteConfirmDialog';

const category = {
  id: 'cat-1',
  bgt: 'b1',
  nm: 'Groceries',
  typ: 'E',
  sort: 100,
  upd: '2026-05-01',
} as unknown as Category;

function renderDialog(onConfirm = vi.fn()) {
  render(
    <CategoryDeleteConfirmDialog
      isOpen
      onClose={vi.fn()}
      onConfirm={onConfirm}
      category={category}
    />,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mockService.flows$ = of([]);
  mockService.categories$ = of([]);
});

describe('CategoryDeleteConfirmDialog - impact analysis failure', () => {
  it('reports the impact as unknown rather than zero when a stream errors', async () => {
    mockService.flows$ = throwError(() => new Error('offline'));
    renderDialog();

    expect(
      await screen.findByText(/could not check what deleting/i),
    ).toBeInTheDocument();
  });

  it('does not offer the delete while the impact is unknown', async () => {
    mockService.categories$ = throwError(() => new Error('offline'));
    const onConfirm = vi.fn();
    renderDialog(onConfirm);

    await screen.findByText(/could not check what deleting/i);
    expect(
      screen.queryByRole('button', { name: /delete category/i }),
    ).toBeNull();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('recovers through Try Again once both streams arrive', async () => {
    mockService.flows$ = throwError(() => new Error('offline'));
    renderDialog();
    await screen.findByText(/could not check what deleting/i);

    mockService.flows$ = of([{ id: 'f1', cat: 'cat-1' }]);
    // A same-type candidate, so the recovered dialog can offer the delete.
    mockService.categories$ = of([
      category,
      { id: 'cat-3', typ: 'E', nm: 'Dining Out' },
    ]);
    fireEvent.click(screen.getByRole('button', { name: /try again/i }));

    expect(
      await screen.findByRole('button', { name: /delete category/i }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/could not check what deleting/i)).toBeNull();
  });

  it('keeps blocking a category that still holds subcategories', async () => {
    mockService.flows$ = of([]);
    mockService.categories$ = of([
      category,
      { id: 'cat-2', par: 'cat-1', typ: 'E', nm: 'Produce' },
    ]);
    renderDialog();

    // Subcategories block the delete outright, so no confirm button renders.
    expect(await screen.findByText(/Delete Category/i)).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /^Delete Category$/i }),
    ).toBeNull();
  });
});
