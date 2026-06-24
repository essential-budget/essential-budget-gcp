/**
 * ProductMappingPicker: the M8 override flow. Picking a budget item with no
 * saved rule sets it directly ("always"); picking a different item when a rule
 * already exists prompts just-this-time vs always; "Remove mapping" unmaps.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { Item, Category } from '@my-eb-app/shared/types/budget-tracker';

vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ isOpen, title, children }: any) =>
    isOpen ? (
      <div>
        <div>{title}</div>
        {children}
      </div>
    ) : null,
}));

vi.mock('@ionic/react', () => ({
  IonActionSheet: ({ isOpen, header, buttons }: any) =>
    isOpen ? (
      <div>
        <div>{header}</div>
        {buttons.map((b: any) => (
          <button key={b.text} onClick={b.handler}>
            {b.text}
          </button>
        ))}
      </div>
    ) : null,
  IonSearchbar: ({ onIonInput, ...rest }: any) => (
    <input
      aria-label={rest['aria-label']}
      onChange={(e) => onIonInput?.({ detail: { value: e.target.value } })}
    />
  ),
  IonList: ({ children }: any) => <div>{children}</div>,
  IonItemGroup: ({ children }: any) => <div>{children}</div>,
  IonItemDivider: ({ children }: any) => <div>{children}</div>,
  IonItem: ({ children, onClick }: any) => (
    <div role="button" onClick={onClick}>
      {children}
    </div>
  ),
  IonLabel: ({ children }: any) => <span>{children}</span>,
  IonNote: ({ children }: any) => <span>{children}</span>,
  IonBadge: ({ children }: any) => <span>{children}</span>,
  IonButton: ({ children, onClick }: any) => (
    <button onClick={onClick}>{children}</button>
  ),
  IonIcon: () => <span />,
  IonSpinner: () => <span>spinner</span>,
}));

import ProductMappingPicker from './ProductMappingPicker';

const product = { prod: 'milk', taxonomyVer: 1, nm: 'milk' };
const items = [
  { id: 'item-A', nm: 'Groceries', cat: 'c1', trk: true },
  { id: 'item-B', nm: 'Household', cat: 'c1', trk: false },
] as unknown as Item[];
const categories = [{ id: 'c1', nm: 'Expenses' }] as unknown as Category[];

function renderPicker(
  over: Partial<React.ComponentProps<typeof ProductMappingPicker>> = {},
) {
  const props = {
    isOpen: true,
    onClose: vi.fn(),
    product,
    items,
    categories,
    currentItemId: null,
    hasRule: false,
    onSetAlways: vi.fn(),
    onSetJustThisTime: vi.fn(),
    onUnmap: vi.fn(),
    ...over,
  };
  render(<ProductMappingPicker {...props} />);
  return props;
}

describe('ProductMappingPicker (M8)', () => {
  it('sets the rule directly when no rule exists yet (no prompt)', () => {
    const props = renderPicker({ hasRule: false });
    fireEvent.click(screen.getByText('Groceries'));
    expect(props.onSetAlways).toHaveBeenCalledWith('item-A');
    expect(props.onSetJustThisTime).not.toHaveBeenCalled();
    expect(screen.queryByText(/Map milk to/)).not.toBeInTheDocument(); // no action sheet
  });

  it('prompts just-this-time vs always when re-pointing an existing rule', () => {
    const props = renderPicker({ hasRule: true, currentItemId: 'item-A' });
    fireEvent.click(screen.getByText('Household')); // a different item
    // The override prompt appears; nothing applied yet.
    expect(screen.getByText('Map milk to Household?')).toBeInTheDocument();
    expect(props.onSetAlways).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText('Always (remember this)'));
    expect(props.onSetAlways).toHaveBeenCalledWith('item-B');
  });

  it('records a one-off when the user picks "Just this time"', () => {
    const props = renderPicker({ hasRule: true, currentItemId: 'item-A' });
    fireEvent.click(screen.getByText('Household'));
    fireEvent.click(screen.getByText('Just this time'));
    expect(props.onSetJustThisTime).toHaveBeenCalledWith('item-B');
    expect(props.onSetAlways).not.toHaveBeenCalled();
  });

  it('unmaps via "Remove mapping" when a rule exists', () => {
    const props = renderPicker({ hasRule: true, currentItemId: 'item-A' });
    fireEvent.click(screen.getByText('Remove mapping'));
    expect(props.onUnmap).toHaveBeenCalled();
  });

  it('does not offer "Remove mapping" when there is no rule', () => {
    renderPicker({ hasRule: false });
    expect(screen.queryByText('Remove mapping')).not.toBeInTheDocument();
  });

  it('tapping the already-selected item just closes (no change)', () => {
    const props = renderPicker({ hasRule: true, currentItemId: 'item-A' });
    fireEvent.click(screen.getByText('Groceries')); // already current
    expect(props.onSetAlways).not.toHaveBeenCalled();
    expect(props.onClose).toHaveBeenCalled();
  });
});

describe('ProductMappingPicker AI placement (M4)', () => {
  it('premium user sees "Suggest with AI"; tapping it requests a suggestion', () => {
    const props = renderPicker({ isPremium: true, onSuggest: vi.fn() });
    fireEvent.click(screen.getByText('Suggest with AI'));
    expect(props.onSuggest).toHaveBeenCalledTimes(1);
  });

  it('free user sees the premium teaser; tapping it routes to onSuggest (upgrade)', () => {
    const props = renderPicker({ isPremium: false, onSuggest: vi.fn() });
    fireEvent.click(screen.getByText('Suggest with AI (Premium)'));
    expect(props.onSuggest).toHaveBeenCalledTimes(1);
  });

  it('shows a loading state while the suggestion is being fetched', () => {
    renderPicker({ onSuggest: vi.fn(), aiSuggestState: 'loading' });
    expect(screen.getByText(/Getting an AI suggestion/)).toBeInTheDocument();
  });

  it('renders the suggestion; tapping it confirms the mapping (sets the rule)', () => {
    const props = renderPicker({
      onSuggest: vi.fn(),
      aiSuggestState: 'ready',
      aiSuggestion: { prod: 'milk', itemId: 'item-A', confidence: 0.9 },
    });
    fireEvent.click(screen.getByText('AI suggests: Groceries'));
    expect(props.onSetAlways).toHaveBeenCalledWith('item-A');
  });

  it('shows a graceful note when the model finds no confident match', () => {
    renderPicker({
      onSuggest: vi.fn(),
      aiSuggestState: 'ready',
      aiSuggestion: { prod: 'milk', itemId: null, confidence: 0 },
    });
    expect(screen.getByText(/No confident AI match/)).toBeInTheDocument();
  });

  it('offers no AI affordance once the product is already mapped', () => {
    renderPicker({
      onSuggest: vi.fn(),
      isPremium: true,
      currentItemId: 'item-A', // already mapped
    });
    expect(screen.queryByText('Suggest with AI')).not.toBeInTheDocument();
  });
});
