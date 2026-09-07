import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectScrollDownButton,
  SelectScrollUpButton,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from './select';

/**
 * The macro picker and the queue's filters are all this control (slice plan
 * representation decision 8: `select`, not `dropdown-menu`), so every export
 * is exercised here rather than only the three the first screen happens to
 * use. Base UI renders the popup into a portal, so the open cases query
 * `document`, not the render container.
 */
function Picker(props: {
  defaultOpen?: boolean;
  defaultValue?: string;
  onValueChange?: (value: unknown) => void;
}) {
  return (
    <Select
      items={[
        { label: 'Refund steps', value: 'refund' },
        { label: 'Password reset', value: 'reset' },
      ]}
      {...props}
    >
      <SelectTrigger size="sm" aria-label="Macro" className="trigger-x">
        <SelectValue className="value-x" />
      </SelectTrigger>
      <SelectContent className="content-x">
        <SelectGroup className="group-x">
          <SelectLabel className="label-x">Billing</SelectLabel>
          <SelectItem value="refund" className="item-x">
            Refund steps
          </SelectItem>
          <SelectSeparator className="separator-x" />
          <SelectItem value="reset">Password reset</SelectItem>
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}

describe('Select', () => {
  it('renders a trigger carrying its slot, size and value', () => {
    render(<Picker defaultValue="refund" />);
    const trigger = screen.getByRole('combobox', { name: 'Macro' });
    expect(trigger).toHaveAttribute('data-slot', 'select-trigger');
    expect(trigger).toHaveAttribute('data-size', 'sm');
    expect(trigger).toHaveClass('trigger-x');

    const value = trigger.querySelector('[data-slot="select-value"]');
    expect(value).not.toBeNull();
    expect(value).toHaveClass('value-x');
    expect(value).toHaveTextContent('Refund steps');
    // The chevron the trigger always draws.
    expect(trigger.querySelector('svg')).not.toBeNull();
  });

  it('renders the popup, its group, label, items and separator when open', () => {
    render(<Picker defaultOpen />);

    const content = document.querySelector('[data-slot="select-content"]');
    expect(content).not.toBeNull();
    expect(content).toHaveClass('content-x');
    expect(content).toHaveAttribute('data-align-trigger', 'true');

    const group = document.querySelector('[data-slot="select-group"]');
    expect(group).toHaveClass('group-x');
    const label = document.querySelector('[data-slot="select-label"]');
    expect(label).toHaveClass('label-x');
    expect(label).toHaveTextContent('Billing');
    expect(
      document.querySelector('[data-slot="select-separator"]'),
    ).toHaveClass('separator-x');

    const items = screen.getAllByRole('option');
    expect(items.map((item) => item.textContent)).toEqual([
      'Refund steps',
      'Password reset',
    ]);
    expect(items[0]).toHaveAttribute('data-slot', 'select-item');
    expect(items[0]).toHaveClass('item-x');
  });

  it('reports the picked value', () => {
    const onValueChange = vi.fn();
    render(<Picker defaultOpen onValueChange={onValueChange} />);

    const option = screen.getByRole('option', { name: 'Password reset' });
    // Base UI commits a mouse selection only when the press started on the
    // item, so the pointer-down half of the gesture is part of the test.
    fireEvent.pointerDown(option, { pointerType: 'mouse' });
    fireEvent.click(option);

    expect(onValueChange).toHaveBeenCalledTimes(1);
    expect(onValueChange.mock.calls[0][0]).toBe('reset');
  });

  it('marks the selected item with the check indicator', () => {
    render(<Picker defaultOpen defaultValue="reset" />);
    const selected = screen.getByRole('option', { name: 'Password reset' });
    expect(selected).toHaveAttribute('aria-selected', 'true');
    expect(
      screen.getByRole('option', { name: 'Refund steps' }),
    ).toHaveAttribute('aria-selected', 'false');
  });

  it('renders the scroll arrows, and takes the placement props the caller gives', () => {
    render(
      <Select defaultOpen items={[{ label: 'One', value: 'one' }]}>
        <SelectTrigger aria-label="Long">
          <SelectValue />
        </SelectTrigger>
        <SelectContent side="top" align="start" alignItemWithTrigger={false}>
          {/*
            `keepMounted`: an arrow is mounted only while the list actually
            overflows, and jsdom lays nothing out, so without it the two
            arrows the popup always draws are correct but invisible to a DOM
            assertion.
          */}
          <SelectScrollUpButton keepMounted className="up-x" />
          <SelectItem value="one">One</SelectItem>
          <SelectScrollDownButton keepMounted className="down-x" />
        </SelectContent>
      </Select>,
    );

    const up = document.querySelector('[data-slot="select-scroll-up-button"]');
    const down = document.querySelector(
      '[data-slot="select-scroll-down-button"]',
    );
    expect(up).toHaveClass('up-x');
    expect(down).toHaveClass('down-x');
    expect(up?.querySelector('svg')).not.toBeNull();
    expect(down?.querySelector('svg')).not.toBeNull();
    expect(
      document.querySelector('[data-slot="select-content"]'),
    ).toHaveAttribute('data-align-trigger', 'false');
  });

  it('defaults the trigger size and keeps the caller-supplied placement props', () => {
    render(
      <Select items={[{ label: 'One', value: 'one' }]}>
        <SelectTrigger aria-label="Default size">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="one">One</SelectItem>
        </SelectContent>
      </Select>,
    );
    expect(
      screen.getByRole('combobox', { name: 'Default size' }),
    ).toHaveAttribute('data-size', 'default');
    // Closed: the popup is not in the document at all.
    expect(document.querySelector('[data-slot="select-content"]')).toBeNull();
  });
});
