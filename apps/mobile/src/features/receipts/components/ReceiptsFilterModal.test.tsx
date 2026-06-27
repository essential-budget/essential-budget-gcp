/**
 * ReceiptsFilterModal - the list filter + sort sheet (Plan 1 7.4).
 * Draft is built locally and committed on Apply; Clear applies an empty query;
 * the draft seeds from the incoming query.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ isOpen, children, title }: any) =>
    isOpen ? (
      <div data-testid="modal">
        <h1>{title}</h1>
        {children}
      </div>
    ) : null,
}));

vi.mock('@/core/components/InfoPopover', () => ({
  default: () => null,
}));

vi.mock('@ionic/react', () => ({
  IonButton: ({ children, onClick, ...p }: any) => (
    <button onClick={onClick} data-testid={p['data-testid']}>
      {children}
    </button>
  ),
  IonItem: ({ children }: any) => <div>{children}</div>,
  IonList: ({ children }: any) => <div>{children}</div>,
  IonInput: (p: any) => (
    <input
      data-testid={p['data-testid']}
      value={p.value}
      onChange={(e) => p.onIonInput?.({ detail: { value: e.target.value } })}
    />
  ),
  IonSelect: ({ children, value, onIonChange, ...p }: any) => (
    <select
      data-testid={p['data-testid']}
      value={value}
      onChange={(e) => onIonChange?.({ detail: { value: e.target.value } })}
    >
      {children}
    </select>
  ),
  IonSelectOption: ({ children, value }: any) => (
    <option value={value}>{children}</option>
  ),
  IonToggle: ({ children, checked, onIonChange, ...p }: any) => (
    <label>
      <input
        type="checkbox"
        data-testid={p['data-testid']}
        checked={!!checked}
        onChange={(e) =>
          onIonChange?.({ detail: { checked: e.target.checked } })
        }
      />
      {children}
    </label>
  ),
}));

import ReceiptsFilterModal from './ReceiptsFilterModal';

beforeEach(() => vi.clearAllMocks());

describe('ReceiptsFilterModal', () => {
  it('Apply commits the edited draft (sort + merchant + a filter)', () => {
    const onApply = vi.fn();
    const onClose = vi.fn();
    render(
      <ReceiptsFilterModal
        isOpen
        onClose={onClose}
        query={{}}
        onApply={onApply}
      />,
    );

    fireEvent.change(screen.getByTestId('filter-sort'), {
      target: { value: 'amount' },
    });
    fireEvent.change(screen.getByTestId('filter-merchant'), {
      target: { value: 'walmart' },
    });
    fireEvent.click(screen.getByTestId('filter-not-itemized'));
    fireEvent.click(screen.getByTestId('filter-apply'));

    expect(onApply).toHaveBeenCalledWith({
      sort: 'amount',
      merchant: 'walmart',
      notItemized: true,
    });
    expect(onClose).toHaveBeenCalled();
  });

  it('Clear all applies an empty query', () => {
    const onApply = vi.fn();
    render(
      <ReceiptsFilterModal
        isOpen
        onClose={vi.fn()}
        query={{ merchant: 'old', sort: 'amount' }}
        onApply={onApply}
      />,
    );
    fireEvent.click(screen.getByTestId('filter-clear'));
    expect(onApply).toHaveBeenCalledWith({});
  });

  it('seeds the draft from the incoming query (Apply with no edits returns it)', () => {
    const onApply = vi.fn();
    render(
      <ReceiptsFilterModal
        isOpen
        onClose={vi.fn()}
        query={{ attachment: 'unattached', merchant: 'costco' }}
        onApply={onApply}
      />,
    );
    fireEvent.click(screen.getByTestId('filter-apply'));
    expect(onApply).toHaveBeenCalledWith({
      attachment: 'unattached',
      merchant: 'costco',
    });
  });
});
