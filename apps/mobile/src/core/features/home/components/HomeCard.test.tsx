/**
 * HomeCard's empty and error states are the shared EmptyListMessage
 * (presentation pass, slice 6.1). The old EmptyCardPlaceholder centred its
 * text vertically in the card body, which on a 720px desktop put the message
 * below the fold so the card read as blank; the shared component sits at the
 * top of the body.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import HomeCard from './HomeCard';

const base = {
  title: 'Recent Shopping Lists',
  icon: 'cart',
  count: 0,
  emptyTitle: 'No shopping lists yet',
  emptyMessage: 'Create a list and your most recent ones show here.',
  onItemClick: () => undefined,
  onHeaderClick: () => undefined,
  ariaLabel: 'Open shopping lists',
};

describe('HomeCard', () => {
  it('renders the shared empty state with its message and action', () => {
    const onEmptyAction = vi.fn();
    render(
      <HomeCard
        {...base}
        items={[]}
        emptyActionLabel="Create a list"
        onEmptyAction={onEmptyAction}
      />,
    );
    const empty = screen.getByTestId('home-card-empty');
    expect(empty).toHaveTextContent('No shopping lists yet');
    expect(empty).toHaveTextContent(
      'Create a list and your most recent ones show here.',
    );
    fireEvent.click(screen.getByText('Create a list'));
    expect(onEmptyAction).toHaveBeenCalledOnce();
  });

  it('renders the shared error state with a sentence-case retry', () => {
    const onRetry = vi.fn();
    render(
      <HomeCard
        {...base}
        items={null}
        errorMessage="Could not reach the server."
        onRetry={onRetry}
      />,
    );
    const error = screen.getByTestId('home-card-error');
    expect(error).toHaveTextContent('Could not load');
    fireEvent.click(screen.getByText('Try again'));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it('shows the items, not an empty state, when there are some', () => {
    render(
      <HomeCard
        {...base}
        count={1}
        items={[{ id: 'a', label: 'Weekly shop' }]}
      />,
    );
    expect(screen.queryByTestId('home-card-empty')).toBeNull();
    expect(screen.getByText('Weekly shop')).toBeInTheDocument();
  });
});
