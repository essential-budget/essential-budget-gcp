import React from 'react';
import { it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

// Mock the shared accordion to render its title and content inline, so the
// test asserts the copy this component owns rather than Ionic's expand/collapse
// behavior (covered by the accordion itself).
vi.mock('@/core/components/HelpAccordion', () => ({
  HelpAccordion: ({
    title,
    children,
  }: {
    title: string;
    children: React.ReactNode;
  }) => (
    <div>
      <div>{title}</div>
      {children}
    </div>
  ),
}));

import ReceiptScanBenefits from './ReceiptScanBenefits';

it('shows the one-line question that opens the section', () => {
  render(<ReceiptScanBenefits />);
  expect(
    screen.getByText('What do I get from scanning my receipts?'),
  ).toBeInTheDocument();
});

it('leads with unbiased price comparison from your data and the community', () => {
  render(<ReceiptScanBenefits />);
  const lead = screen.getByText(
    /Your own prices and prices\s+shared by your community/i,
  );
  expect(lead).toHaveTextContent('True price comparisons');
  expect(lead).toHaveTextContent('not influenced by ads or cash-back programs');
});

it('lists each shipped benefit of scanning', () => {
  render(<ReceiptScanBenefits />);
  expect(screen.getByText('Automatic budgeting.')).toBeInTheDocument();
  expect(screen.getByText('Price insights.')).toBeInTheDocument();
  expect(screen.getByText('Local price comparison.')).toBeInTheDocument();
  expect(screen.getByText('Year and Month in Receipts.')).toBeInTheDocument();
  expect(screen.getByText('Tax tracking.')).toBeInTheDocument();
});

// The price-data sale disclosure lives in the Community Prices settings card
// (ReceiptShareSettings), at the opt-in, not on this receipts explainer.
