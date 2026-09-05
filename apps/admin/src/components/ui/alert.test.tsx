import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Alert, AlertAction, AlertDescription, AlertTitle } from './alert';

describe('Alert', () => {
  it('renders an alert with title, description and action', () => {
    render(
      <Alert variant="destructive" className="extra">
        <AlertTitle>Backend down</AlertTitle>
        <AlertDescription>Retry in a minute.</AlertDescription>
        <AlertAction>
          <button>Retry</button>
        </AlertAction>
      </Alert>,
    );
    const alert = screen.getByRole('alert');
    expect(alert).toHaveClass('extra', 'text-destructive');
    expect(screen.getByText('Backend down')).toHaveAttribute(
      'data-slot',
      'alert-title',
    );
    expect(screen.getByText('Retry in a minute.')).toHaveAttribute(
      'data-slot',
      'alert-description',
    );
    expect(
      screen.getByRole('button', { name: 'Retry' }).parentElement,
    ).toHaveAttribute('data-slot', 'alert-action');
  });
});
