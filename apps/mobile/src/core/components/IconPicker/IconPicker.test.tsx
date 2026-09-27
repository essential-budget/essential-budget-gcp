/**
 * IconPicker selection, Save and Cancel (R007, D-118).
 *
 * The report: in the Select Icon dialog a tapped icon gave no sign it was
 * picked, and the grid ran edge to edge. The feedback and the padding are
 * stylesheet facts (pinned in `IconPicker.styles.test.ts` and measured in the
 * browser by `e2e/tests/user-flows/icon-picker.spec.ts`); this file pins the
 * behavior the styles hang off:
 *   - each grid icon is a native button whose `aria-pressed` follows the
 *     draft pick, for a click and for Enter and Space;
 *   - the pick is a draft: nothing reaches the host form until Save, and any
 *     close without Save (Close, backdrop) drops it, so reopening highlights
 *     the saved icon again and the field keeps showing the saved name;
 *   - Save hands the host exactly the picked icon, once, including a pick
 *     made from search results.
 *
 * The real StandardModalLayout runs (its Save, Close and dismiss wiring is
 * what the picker relies on). Only Ionic's web components, the toolbar's
 * overflow machinery and the SVG icon renderer are stubbed, because jsdom
 * cannot run them.
 */
import React, { useState } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, within, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const { captured } = vi.hoisted(() => ({
  captured: { onDidDismiss: undefined as (() => void) | undefined },
}));

vi.mock('@ionic/react', () => ({
  IonModal: ({ isOpen, children, className, onDidDismiss }: any) => {
    captured.onDidDismiss = onDidDismiss;
    return isOpen ? (
      <div data-testid="ion-modal" className={className}>
        {children}
      </div>
    ) : null;
  },
  IonContent: ({ children }: any) => <div>{children}</div>,
  IonSpinner: () => <span />,
  IonText: ({ children }: any) => <span>{children}</span>,
  IonItem: ({ children, className }: any) => (
    <div className={className}>{children}</div>
  ),
  IonLabel: ({ children }: any) => <div>{children}</div>,
  IonGrid: ({ children }: any) => <div>{children}</div>,
  IonRow: ({ children }: any) => <div>{children}</div>,
  IonCol: ({ children }: any) => <div>{children}</div>,
  IonSearchbar: ({ value, placeholder, onIonInput }: any) => (
    <input
      aria-label={placeholder}
      value={value}
      onChange={(e) => onIonInput({ detail: { value: e.target.value } })}
    />
  ),
}));

vi.mock('@/core/components/EBToolbar', () => ({
  EBToolbar: ({ rightItems }: any) => (
    <div>
      {rightItems?.map(
        (item: {
          id: string;
          label: string;
          onClick: () => void;
          disabled?: boolean;
        }) => (
          <button
            key={item.id}
            type="button"
            aria-label={item.label}
            onClick={item.onClick}
            disabled={item.disabled}
          />
        ),
      )}
    </div>
  ),
}));

vi.mock('@/core/components/BudgetIcon', () => ({
  BudgetIcon: ({ icon }: { icon: string }) => (
    <span data-testid="budget-icon" data-icon={icon} />
  ),
}));

vi.mock('@/core/components/FieldLabel', () => ({
  default: ({ label }: { label: string }) => <span>{label}</span>,
}));

vi.mock('@/core/hooks/useAppToast', () => ({
  useAppToast: () => ({ present: vi.fn() }),
}));

import IconPicker from './IconPicker';
import {
  BudgetIcons,
  type BudgetIcon as BudgetIconConfig,
} from '@/core/features/icons/config/BudgetIcons';

function catalogIcon(name: string): BudgetIconConfig {
  const icon = BudgetIcons.find((i) => i.name === name);
  if (!icon) throw new Error(`no catalog icon named ${name}`);
  return icon;
}

const CAR = catalogIcon('Car');
const BUS = catalogIcon('Bus');
const TRAIN = catalogIcon('Train');
const BANK = catalogIcon('Bank');

/** A host form that owns the saved icon, as CategoryEditModal does. */
function Host({
  initial,
  onIconChange,
}: {
  initial?: BudgetIconConfig;
  onIconChange: (icon: BudgetIconConfig) => void;
}) {
  const [icon, setIcon] = useState<BudgetIconConfig | undefined>(initial);
  return (
    <IconPicker
      label="Category Icon"
      color="#123456"
      selectedIcon={icon}
      onIconChange={(next) => {
        onIconChange(next);
        setIcon(next);
      }}
    />
  );
}

function renderHost(initial?: BudgetIconConfig) {
  const onIconChange = vi.fn();
  const user = userEvent.setup();
  render(<Host initial={initial} onIconChange={onIconChange} />);
  return { onIconChange, user };
}

const trigger = () => screen.getByRole('button', { name: 'Category Icon' });
const dialog = () => screen.getByTestId('ion-modal');
const cell = (name: string) => within(dialog()).getByRole('button', { name });
const saveButton = () => within(dialog()).getByRole('button', { name: 'Save' });
const closeButton = () =>
  within(dialog()).getByRole('button', { name: 'Close' });

/** Names of every grid icon currently marked as picked. */
function pressedNames(): string[] {
  return within(dialog())
    .queryAllByRole('button', { pressed: true })
    .map((el) => el.getAttribute('aria-label') ?? '');
}

beforeEach(() => {
  captured.onDidDismiss = undefined;
});

describe('IconPicker dialog', () => {
  it('opens a modal carrying its own class, so its styles reach the portal', async () => {
    const { user } = renderHost(CAR);
    await user.click(trigger());
    expect(dialog()).toHaveClass('icon-picker-modal');
  });

  it('renders each icon as a native button named for the icon, highlighting the saved one', async () => {
    const { user } = renderHost(CAR);
    await user.click(trigger());

    const car = cell('Car');
    expect(car.tagName).toBe('BUTTON');
    expect(car).toHaveAttribute('type', 'button');
    expect(car).toHaveAttribute('title', 'Car');
    expect(car).toHaveAttribute('aria-pressed', 'true');
    expect(car).toHaveClass('selected-icon');
    expect(cell('Bus')).toHaveAttribute('aria-pressed', 'false');
    expect(cell('Bus')).not.toHaveClass('selected-icon');
    expect(pressedNames()).toEqual(['Car']);
  });

  it('a click marks the icon and moves the mark off the previous one', async () => {
    const { user, onIconChange } = renderHost(CAR);
    await user.click(trigger());

    await user.click(cell('Bus'));

    expect(pressedNames()).toEqual(['Bus']);
    expect(cell('Bus')).toHaveClass('selected-icon');
    expect(cell('Car')).not.toHaveClass('selected-icon');
    // A pick is only a draft until Save.
    expect(onIconChange).not.toHaveBeenCalled();
    expect(within(trigger()).getByText('Car')).toBeInTheDocument();
  });

  it('Enter on a focused icon marks it', async () => {
    const { user } = renderHost(CAR);
    await user.click(trigger());

    cell('Train').focus();
    await user.keyboard('{Enter}');

    expect(pressedNames()).toEqual(['Train']);
  });

  it('Space on a focused icon marks it', async () => {
    const { user } = renderHost(CAR);
    await user.click(trigger());

    cell('Bus').focus();
    await user.keyboard(' ');

    expect(pressedNames()).toEqual(['Bus']);
  });

  it('Save hands the host the picked icon once and the field shows it', async () => {
    const { user, onIconChange } = renderHost(CAR);
    await user.click(trigger());
    await user.click(cell('Train'));
    await user.click(saveButton());

    expect(onIconChange).toHaveBeenCalledTimes(1);
    expect(onIconChange).toHaveBeenCalledWith(TRAIN);
    expect(screen.queryByTestId('ion-modal')).not.toBeInTheDocument();
    expect(within(trigger()).getByText('Train')).toBeInTheDocument();

    // Ionic reports the finished dismissal after a Save too; it must not undo
    // the save or send a second change.
    act(() => captured.onDidDismiss?.());
    await user.click(trigger());
    expect(pressedNames()).toEqual(['Train']);
    expect(onIconChange).toHaveBeenCalledTimes(1);
  });

  it('search, pick from the results, Save: the host gets that icon once', async () => {
    const { user, onIconChange } = renderHost(BANK);
    await user.click(trigger());

    fireEvent.change(within(dialog()).getByLabelText('Search icons'), {
      target: { value: 'Transportation' },
    });
    // The results are the transportation icons, and the saved Bank is not one.
    expect(within(dialog()).queryByRole('button', { name: 'Bank' })).toBeNull();
    expect(cell('Bus')).toBeInTheDocument();

    await user.click(cell('Bus'));
    expect(pressedNames()).toEqual(['Bus']);
    await user.click(saveButton());

    expect(onIconChange).toHaveBeenCalledTimes(1);
    expect(onIconChange).toHaveBeenCalledWith(BUS);

    // The next open starts from the full list, not the old search.
    await user.click(trigger());
    expect(
      (within(dialog()).getByLabelText('Search icons') as HTMLInputElement)
        .value,
    ).toBe('');
    expect(cell('Bank')).toBeInTheDocument();
  });

  it('Close after picking keeps the saved icon: no change, same field, reopen highlights the original', async () => {
    const { user, onIconChange } = renderHost(CAR);
    await user.click(trigger());
    await user.click(cell('Bus'));
    await user.click(closeButton());

    expect(screen.queryByTestId('ion-modal')).not.toBeInTheDocument();
    expect(onIconChange).not.toHaveBeenCalled();
    expect(within(trigger()).getByText('Car')).toBeInTheDocument();

    await user.click(trigger());
    expect(pressedNames()).toEqual(['Car']);
  });

  it('a backdrop or swipe dismiss after picking also keeps the saved icon', async () => {
    const { user, onIconChange } = renderHost(CAR);
    await user.click(trigger());
    await user.click(cell('Train'));

    // Ionic dismissed the modal itself (backdrop tap, swipe down, Escape).
    act(() => captured.onDidDismiss?.());

    expect(screen.queryByTestId('ion-modal')).not.toBeInTheDocument();
    expect(onIconChange).not.toHaveBeenCalled();
    await user.click(trigger());
    expect(pressedNames()).toEqual(['Car']);
  });

  it('with no saved icon, Save stays off until an icon is picked', async () => {
    const { user, onIconChange } = renderHost(undefined);
    expect(within(trigger()).getByText('None')).toBeInTheDocument();
    await user.click(trigger());

    expect(pressedNames()).toEqual([]);
    expect(saveButton()).toBeDisabled();

    await user.click(cell('Car'));
    expect(saveButton()).toBeEnabled();
    await user.click(saveButton());
    expect(onIconChange).toHaveBeenCalledWith(CAR);
  });

  it('Close with no saved icon leaves nothing picked on the next open', async () => {
    const { user } = renderHost(undefined);
    await user.click(trigger());
    await user.click(cell('Bus'));
    await user.click(closeButton());

    await user.click(trigger());
    expect(pressedNames()).toEqual([]);
    expect(saveButton()).toBeDisabled();
    expect(within(trigger()).getByText('None')).toBeInTheDocument();
  });
});

describe('IconPicker field', () => {
  it('opens from the keyboard with Enter or Space', async () => {
    const { user } = renderHost(CAR);
    trigger().focus();
    await user.keyboard('{Enter}');
    expect(dialog()).toBeInTheDocument();
    await user.click(closeButton());

    trigger().focus();
    await user.keyboard(' ');
    expect(dialog()).toBeInTheDocument();
  });

  it('does not open when disabled', async () => {
    const user = userEvent.setup();
    render(
      <IconPicker
        label="Category Icon"
        color="#123456"
        selectedIcon={CAR}
        disabled
        onIconChange={vi.fn()}
      />,
    );
    expect(trigger()).toHaveAttribute('tabindex', '-1');
    await user.click(trigger());
    expect(screen.queryByTestId('ion-modal')).not.toBeInTheDocument();
  });

  it('names itself "Select icon" when it has no label', () => {
    render(<IconPicker color="#123456" onIconChange={vi.fn()} />);
    expect(
      screen.getByRole('button', { name: 'Select icon' }),
    ).toBeInTheDocument();
  });
});
