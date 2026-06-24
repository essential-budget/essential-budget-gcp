/**
 * ImportSheet (plan section 8, D8). The consumer-side picker: choose a target
 * budget and import a published list/recipe into it. Verifies: it lists the
 * editable budgets; the first is selected by default so Save is immediately
 * actionable; Save calls `onImport` with the chosen budget id; selecting another
 * radio changes which budget is imported into; with NO editable budget it shows
 * the "need an editable budget" message and hides Save; the selection resets to the
 * first budget on reopen.
 *
 * StandardModalLayout + Ionic are mocked to plain DOM so the picker logic is what
 * is under test (the real layout does not auto-close on save, the parent does that).
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ isOpen, title, children, onSave, hideSave }: any) =>
    isOpen ? (
      <div>
        <div>{title}</div>
        {children}
        {!hideSave && (
          <button
            onClick={() => void Promise.resolve(onSave?.()).catch(() => {})}
          >
            Save
          </button>
        )}
      </div>
    ) : null,
}));

vi.mock('@ionic/react', () => ({
  IonItem: ({ children }: any) => <div>{children}</div>,
  IonLabel: ({ children }: any) => <span>{children}</span>,
  IonList: ({ children }: any) => <div>{children}</div>,
  IonText: ({ children }: any) => <span>{children}</span>,
  IonRadioGroup: ({ value, onIonChange, children }: any) => (
    <div data-testid="radio-group" data-value={value}>
      {/* Expose a way to change selection in tests without shadow DOM. */}
      <button
        aria-label="select-second"
        onClick={() => onIonChange?.({ detail: { value: 'b2' } })}
      />
      {children}
    </div>
  ),
  IonRadio: ({ value, children }: any) => (
    <label data-radio-value={value}>{children}</label>
  ),
}));

import ImportSheet from './ImportSheet';

const BUDGETS = [
  { id: 'b1', nm: 'Home' },
  { id: 'b2', nm: 'Cabin' },
];

function setup(over: Partial<React.ComponentProps<typeof ImportSheet>> = {}) {
  const onImport = vi.fn(async () => ({ kind: 'list' as const, id: 'new-1' }));
  const onClose = vi.fn();
  const props = {
    isOpen: true,
    onClose,
    kind: 'list' as const,
    budgets: BUDGETS,
    onImport,
    ...over,
  };
  const utils = render(<ImportSheet {...props} />);
  return { onImport, onClose, ...utils };
}

describe('ImportSheet', () => {
  beforeEach(() => vi.clearAllMocks());

  it('renders nothing when closed', () => {
    const { container } = setup({ isOpen: false });
    expect(container).toBeEmptyDOMElement();
  });

  it('lists the editable budgets and explains items-only/local-prices (D8)', () => {
    setup();
    expect(screen.getByText('Home')).toBeTruthy();
    expect(screen.getByText('Cabin')).toBeTruthy();
    expect(
      screen.getByText(/copy the items only; the prices fill in/i),
    ).toBeTruthy();
  });

  it('imports into the first budget by default', async () => {
    const { onImport } = setup();
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(onImport).toHaveBeenCalledWith('b1'));
  });

  it('imports into a different budget once selected', async () => {
    const { onImport } = setup();
    fireEvent.click(screen.getByLabelText('select-second'));
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(onImport).toHaveBeenCalledWith('b2'));
  });

  it('shows a guidance message and hides Save when there is no editable budget', () => {
    setup({ budgets: [] });
    expect(
      screen.getByText(/need a budget you can edit to add this list/i),
    ).toBeTruthy();
    expect(screen.queryByText('Save')).toBeNull();
  });

  it('uses recipe wording for a recipe', () => {
    setup({ kind: 'recipe' });
    expect(screen.getByText('Add recipe')).toBeTruthy();
  });

  it('resets the selection to the first budget on reopen', async () => {
    const { rerender, onImport } = setup();
    // Pick the second, then close + reopen.
    fireEvent.click(screen.getByLabelText('select-second'));
    rerender(
      <ImportSheet
        isOpen={false}
        onClose={vi.fn()}
        kind="list"
        budgets={BUDGETS}
        onImport={onImport}
      />,
    );
    rerender(
      <ImportSheet
        isOpen
        onClose={vi.fn()}
        kind="list"
        budgets={BUDGETS}
        onImport={onImport}
      />,
    );
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(onImport).toHaveBeenCalledWith('b1'));
  });
});
