import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { Input } from './input';

describe('Input', () => {
  it('renders a text input that accepts typing', () => {
    render(<Input type="email" placeholder="you@example.com" className="x" />);
    const input = screen.getByPlaceholderText('you@example.com');
    expect(input).toHaveAttribute('type', 'email');
    expect(input).toHaveAttribute('data-slot', 'input');
    expect(input).toHaveClass('x');
    fireEvent.change(input, { target: { value: 'a@b.c' } });
    expect(input).toHaveValue('a@b.c');
  });
});
