/**
 * The module's one dropdown. Five controls across three screens are this
 * component, so its contract is pinned here rather than five times over:
 * the `label` is the trigger's accessible NAME (a select nobody can address
 * by name is a select a screen reader user cannot use, and a test cannot
 * find), the trigger shows the current option's LABEL rather than its wire
 * value, and the value handed back to `onChange` is the option's own -
 * narrowed once, here, out of Base UI's `unknown`.
 */
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { LabelledSelect } from './labelled-select';
import { chooseOption } from '@/lib/testing/select';

type Status = 'open' | 'solved';

const OPTIONS: ReadonlyArray<{ value: Status; label: string }> = [
  { value: 'open', label: 'Open' },
  { value: 'solved', label: 'Solved' },
];

describe('LabelledSelect', () => {
  it('names the trigger and shows the current option in words', () => {
    render(
      <LabelledSelect
        label="Status"
        value="solved"
        options={OPTIONS}
        onChange={vi.fn()}
      />,
    );
    const trigger = screen.getByRole('combobox', { name: 'Status' });
    // The label, never the wire member.
    expect(trigger).toHaveTextContent('Solved');
    expect(trigger).not.toHaveTextContent('solved');
  });

  it('hands back the option value the caller declared', async () => {
    const onChange = vi.fn();
    render(
      <LabelledSelect
        label="Status"
        value="open"
        options={OPTIONS}
        onChange={onChange}
      />,
    );
    await chooseOption('Status', 'Solved');
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0]).toBe('solved');
  });
});
