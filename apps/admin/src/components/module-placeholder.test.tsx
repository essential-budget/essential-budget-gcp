import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ModulePlaceholder } from './module-placeholder';

describe('ModulePlaceholder', () => {
  it('renders the module heading and its "lands with C" text', () => {
    render(
      <ModulePlaceholder title="Support">
        Lands with C: the support module.
      </ModulePlaceholder>,
    );
    expect(
      screen.getByRole('heading', { level: 1, name: 'Support' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Lands with C: the support module.'),
    ).toBeInTheDocument();
  });
});
