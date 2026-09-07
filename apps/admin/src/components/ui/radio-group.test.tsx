import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { RadioGroup, RadioGroupItem } from './radio-group';

describe('RadioGroup', () => {
  it('renders a radio group whose items start unselected (the composer needs no default)', () => {
    render(
      <RadioGroup aria-label="Visibility" className="x">
        <RadioGroupItem value="public" aria-label="Public reply" />
        <RadioGroupItem value="internal" aria-label="Internal note" />
      </RadioGroup>,
    );
    const group = screen.getByRole('radiogroup', { name: 'Visibility' });
    expect(group).toHaveAttribute('data-slot', 'radio-group');
    expect(group).toHaveClass('x');

    const radios = screen.getAllByRole('radio');
    expect(radios).toHaveLength(2);
    for (const radio of radios) {
      expect(radio).toHaveAttribute('data-slot', 'radio-group-item');
      expect(radio).toHaveAttribute('aria-checked', 'false');
    }
  });

  it('reports the picked value and marks only that item checked', () => {
    const onValueChange = vi.fn();
    render(
      <RadioGroup aria-label="Visibility" onValueChange={onValueChange}>
        <RadioGroupItem value="public" aria-label="Public reply" />
        <RadioGroupItem value="internal" aria-label="Internal note" />
      </RadioGroup>,
    );

    fireEvent.click(screen.getByRole('radio', { name: 'Internal note' }));

    expect(onValueChange).toHaveBeenCalledTimes(1);
    expect(onValueChange.mock.calls[0][0]).toBe('internal');
    expect(
      screen.getByRole('radio', { name: 'Internal note' }),
    ).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('radio', { name: 'Public reply' })).toHaveAttribute(
      'aria-checked',
      'false',
    );
    // The indicator only exists for the checked item, which is what makes the
    // choice visible at a glance.
    expect(
      document.querySelectorAll('[data-slot="radio-group-indicator"]'),
    ).toHaveLength(1);
  });
});
