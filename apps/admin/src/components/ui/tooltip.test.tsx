import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from './tooltip';

describe('Tooltip', () => {
  it('shows its content when open', async () => {
    render(
      <TooltipProvider>
        <Tooltip open>
          <TooltipTrigger>Hover me</TooltipTrigger>
          <TooltipContent side="right">Helpful text</TooltipContent>
        </Tooltip>
      </TooltipProvider>,
    );
    expect(screen.getByText('Hover me')).toHaveAttribute(
      'data-slot',
      'tooltip-trigger',
    );
    const content = await screen.findByText('Helpful text');
    expect(content).toHaveAttribute('data-slot', 'tooltip-content');
  });
});
