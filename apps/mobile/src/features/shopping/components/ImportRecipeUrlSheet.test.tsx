/**
 * ImportRecipeUrlSheet: the free URL-import entry (plan section 8.5, D10).
 * Verifies it validates the pasted link client-side with the SAME shared schema
 * the backend enforces (Save disabled until the URL is valid), calls `onImport`
 * with the TRIMMED url on Save then closes, surfaces a failed import by letting
 * the error propagate (StandardModalLayout shows it and keeps the sheet open),
 * and resets the field each time it opens.
 *
 * The real `ImportRecipeUrlSchema` is used (not mocked): client/server double
 * validation is the behavior under test.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

// StandardModalLayout: expose Save (with saveDisabled) + the children. The real
// layout catches a rejected onSave (it shows the error toast); mirror that here
// so a propagated failure does not surface as an unhandled rejection.
vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ isOpen, title, children, onSave, saveDisabled }: any) =>
    isOpen ? (
      <div>
        <div>{title}</div>
        {children}
        <button
          disabled={saveDisabled}
          onClick={() => {
            void Promise.resolve(onSave?.()).catch(() => {});
          }}
        >
          Save
        </button>
      </div>
    ) : null,
}));

// The field info popover renders an Ionicon under @ionic/react (mocked here);
// stub it so FieldLabel renders just its label in this suite.
vi.mock('@/core/components/InfoPopover', () => ({
  default: () => null,
}));

vi.mock('@ionic/react', () => ({
  IonList: ({ children }: any) => <div>{children}</div>,
  IonItem: ({ children }: any) => <div>{children}</div>,
  IonNote: ({ children }: any) => <span>{children}</span>,
  IonText: ({ children }: any) => <span>{children}</span>,
  IonInput: ({ onIonInput, value, ...rest }: any) => (
    <input
      aria-label={rest['aria-label']}
      value={value}
      onChange={(e) => onIonInput?.({ detail: { value: e.target.value } })}
    />
  ),
}));

import ImportRecipeUrlSheet from './ImportRecipeUrlSheet';

function setup(
  over: Partial<React.ComponentProps<typeof ImportRecipeUrlSheet>> = {},
) {
  const onImport = vi.fn(async () => ({ id: 'r-new' }));
  const onClose = vi.fn();
  const props = { isOpen: true, onClose, onImport, ...over };
  const utils = render(<ImportRecipeUrlSheet {...props} />);
  return { onImport, onClose, ...utils };
}

const urlField = () => screen.getByLabelText('Recipe URL') as HTMLInputElement;
const saveBtn = () => screen.getByText('Save') as HTMLButtonElement;

describe('ImportRecipeUrlSheet', () => {
  beforeEach(() => vi.clearAllMocks());

  it('renders nothing when closed', () => {
    const { container } = setup({ isOpen: false });
    expect(container).toBeEmptyDOMElement();
  });

  it('disables Save until a valid URL is entered', () => {
    setup();
    expect(saveBtn()).toBeDisabled(); // empty
    fireEvent.change(urlField(), { target: { value: 'not a url' } });
    expect(saveBtn()).toBeDisabled(); // invalid
    fireEvent.change(urlField(), {
      target: { value: 'https://example.com/recipes/pancakes' },
    });
    expect(saveBtn()).not.toBeDisabled(); // valid
  });

  it('imports the trimmed URL on Save then closes', async () => {
    const { onImport, onClose } = setup();
    fireEvent.change(urlField(), {
      target: { value: '  https://example.com/r  ' },
    });
    fireEvent.click(saveBtn());
    await waitFor(() =>
      expect(onImport).toHaveBeenCalledWith('https://example.com/r'),
    );
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  });

  it('does not close when the import fails (error propagates)', async () => {
    const onImport = vi.fn(() =>
      Promise.reject(new Error("We couldn't find a recipe on that page.")),
    );
    const onClose = vi.fn();
    render(
      <ImportRecipeUrlSheet isOpen onClose={onClose} onImport={onImport} />,
    );
    fireEvent.change(urlField(), {
      target: { value: 'https://example.com/r' },
    });
    // onSave rejects (StandardModalLayout surfaces it); the sheet does NOT call
    // onClose on failure, so it stays open for a retry.
    fireEvent.click(saveBtn());
    await waitFor(() => expect(onImport).toHaveBeenCalledOnce());
    expect(onClose).not.toHaveBeenCalled();
  });

  it('clears the field each time it reopens', () => {
    const { rerender } = render(
      <ImportRecipeUrlSheet isOpen onClose={vi.fn()} onImport={vi.fn()} />,
    );
    fireEvent.change(urlField(), {
      target: { value: 'https://example.com/r' },
    });
    expect(urlField().value).toBe('https://example.com/r');
    rerender(
      <ImportRecipeUrlSheet
        isOpen={false}
        onClose={vi.fn()}
        onImport={vi.fn()}
      />,
    );
    rerender(
      <ImportRecipeUrlSheet isOpen onClose={vi.fn()} onImport={vi.fn()} />,
    );
    expect(urlField().value).toBe('');
  });
});
