import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { Textarea } from './textarea';

describe('Textarea', () => {
  it('renders a textarea that accepts typing and keeps its own props', () => {
    render(<Textarea placeholder="Reply" rows={4} className="x" />);
    const textarea = screen.getByPlaceholderText('Reply');
    expect(textarea.tagName).toBe('TEXTAREA');
    expect(textarea).toHaveAttribute('data-slot', 'textarea');
    expect(textarea).toHaveAttribute('rows', '4');
    expect(textarea).toHaveClass('x');
    expect(textarea).toHaveClass('field-sizing-content');
    fireEvent.change(textarea, { target: { value: 'Thanks for writing in' } });
    expect(textarea).toHaveValue('Thanks for writing in');
  });
});
