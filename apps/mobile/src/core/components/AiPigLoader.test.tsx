import React from 'react';
import { it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@/core/contexts/ThemeContext', () => ({
  useTheme: () => ({ palette: { pal: ['#3366ff'] } }),
}));
vi.mock('@ionic/react', () => ({
  IonIcon: (p: any) => <span data-testid="pig-icon" style={p.style} />,
}));

import AiPigLoader from './AiPigLoader';

it('renders the pig, message, and subtext in a full-cover overlay by default', () => {
  render(
    <AiPigLoader
      message="Working..."
      subtext="Hang tight"
      testId="ai-loading"
    />,
  );
  expect(screen.getByTestId('ai-loading')).toBeTruthy();
  expect(screen.getByTestId('pig-icon')).toBeTruthy();
  expect(screen.getByText('Working...')).toBeTruthy();
  expect(screen.getByText('Hang tight')).toBeTruthy();
});

it('omits the overlay wrapper when overlay=false (renders just the card)', () => {
  render(<AiPigLoader message="Inline" overlay={false} testId="ai-loading" />);
  expect(screen.queryByTestId('ai-loading')).toBeNull();
  expect(screen.getByText('Inline')).toBeTruthy();
  expect(screen.getByTestId('pig-icon')).toBeTruthy();
});

it('renders with neither message nor subtext', () => {
  render(<AiPigLoader testId="ai-loading" />);
  expect(screen.getByTestId('ai-loading')).toBeTruthy();
  expect(screen.getByTestId('pig-icon')).toBeTruthy();
});
