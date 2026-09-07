import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Label } from './label';

describe('Label', () => {
  it('renders a label element that points at its control', () => {
    render(
      <>
        <Label htmlFor="subject" className="x">
          Subject
        </Label>
        <input id="subject" />
      </>,
    );
    const label = screen.getByText('Subject');
    expect(label.tagName).toBe('LABEL');
    expect(label).toHaveAttribute('data-slot', 'label');
    expect(label).toHaveAttribute('for', 'subject');
    expect(label).toHaveClass('x');
    expect(label).toHaveClass('font-medium');
    expect(screen.getByLabelText('Subject')).toHaveAttribute('id', 'subject');
  });
});
