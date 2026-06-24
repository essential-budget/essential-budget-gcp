/**
 * AddItemBar: free-text add (server canonicalizes) and suggestion add that
 * forwards prod / unit / catHint so the new line prices + groups immediately
 * (plan section 7.2).
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const { mockGetSuggestions } = vi.hoisted(() => ({
  mockGetSuggestions: vi.fn(),
}));

vi.mock('../services/ShoppingListApiService', () => ({
  shoppingListApiService: { getSuggestions: mockGetSuggestions },
}));

vi.mock('@ionic/react', () => ({
  IonButton: ({ children, onClick, type, disabled, ...rest }: any) => (
    <button
      type={type}
      disabled={disabled}
      aria-label={rest['aria-label']}
      onClick={onClick}
    >
      {children}
    </button>
  ),
  IonIcon: () => <span />,
  IonInput: ({ value, onIonInput, onIonFocus, onIonBlur, ...rest }: any) => (
    <input
      aria-label={rest['aria-label']}
      value={value ?? ''}
      onChange={(e) => onIonInput?.({ detail: { value: e.target.value } })}
      onFocus={() => onIonFocus?.()}
      onBlur={() => onIonBlur?.()}
    />
  ),
  IonItem: ({ children, onMouseDown }: any) => (
    <div role="button" onMouseDown={onMouseDown}>
      {children}
    </div>
  ),
  IonLabel: ({ children }: any) => <span>{children}</span>,
  IonList: ({ children }: any) => <div>{children}</div>,
  IonNote: ({ children }: any) => <span>{children}</span>,
}));

import AddItemBar from './AddItemBar';

describe('AddItemBar', () => {
  beforeEach(() => {
    mockGetSuggestions.mockReset();
    mockGetSuggestions.mockResolvedValue([]);
  });

  it('adds free text as a bare item on submit', () => {
    const onAdd = vi.fn();
    render(<AddItemBar budgetId="b1" onAdd={onAdd} />);

    fireEvent.change(screen.getByLabelText('Add an item'), {
      target: { value: 'bananas' },
    });
    fireEvent.click(screen.getByLabelText('Add item'));

    expect(onAdd).toHaveBeenCalledWith({ nm: 'bananas' });
  });

  it('does not add when the input is only whitespace', () => {
    const onAdd = vi.fn();
    render(<AddItemBar budgetId="b1" onAdd={onAdd} />);
    fireEvent.change(screen.getByLabelText('Add an item'), {
      target: { value: '   ' },
    });
    fireEvent.click(screen.getByLabelText('Add item'));
    expect(onAdd).not.toHaveBeenCalled();
  });

  it('adds a suggestion with its canonical, unit, and aisle', async () => {
    mockGetSuggestions.mockResolvedValue([
      { prod: 'milk', nm: 'milk', unit: 'gal', catHint: 'Dairy', freq: 3 },
    ]);
    const onAdd = vi.fn();
    render(<AddItemBar budgetId="b1" onAdd={onAdd} />);

    const input = screen.getByLabelText('Add an item');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'mi' } });

    const suggestion = await screen.findByText('milk');
    fireEvent.mouseDown(suggestion);

    expect(onAdd).toHaveBeenCalledWith({
      nm: 'milk',
      prod: 'milk',
      unit: 'gal',
      catHint: 'Dairy',
    });
    await waitFor(() =>
      expect(mockGetSuggestions).toHaveBeenCalledWith('b1', 'mi'),
    );
  });
});
