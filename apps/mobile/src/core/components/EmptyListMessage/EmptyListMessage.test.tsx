/**
 * EmptyListMessage is the app's one empty state (presentation pass, slice
 * 6.1; audit P2-1 counted four treatments plus two Settings variants plus
 * the dashboard card placeholder). These pin the parts the consolidation
 * added, so every converted surface keeps its message and its action.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { receiptOutline } from 'ionicons/icons';
import EmptyListMessage from './EmptyListMessage';

describe('EmptyListMessage', () => {
  it('renders the heading, the how-to line and the description', () => {
    render(
      <EmptyListMessage
        delay={0}
        listName="Receipts"
        description="Snap a photo of any receipt."
      />,
    );
    expect(
      screen.getByRole('heading', { name: 'No Receipts Found' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/button above to create one/)).toBeInTheDocument();
    expect(
      screen.getByText('Snap a photo of any receipt.'),
    ).toBeInTheDocument();
  });

  it('draws the glyph and wires the action when given them', () => {
    const onClick = vi.fn();
    const { container } = render(
      <EmptyListMessage
        delay={0}
        inline
        listName="Recipes"
        title="No recipes yet"
        showToolbarTip={false}
        icon={receiptOutline}
        action={{
          label: 'Create your first recipe',
          onClick,
          title: 'Why it is here',
        }}
      />,
    );
    expect(container.querySelector('.empty-list-message__icon')).not.toBeNull();
    fireEvent.click(screen.getByText('Create your first recipe'));
    expect(onClick).toHaveBeenCalledOnce();
    // The title (the disabled reason, when there is one) reaches the button.
    expect(screen.getByText('Create your first recipe')).toHaveAttribute(
      'title',
      'Why it is here',
    );
  });

  it('embeds in normal flow when inline, and fills its own content otherwise', () => {
    const inline = render(
      <EmptyListMessage
        delay={0}
        inline
        listName="Lists"
        showToolbarTip={false}
      />,
    );
    expect(inline.container.querySelector('ion-content')).toBeNull();
    inline.unmount();
    const page = render(
      <EmptyListMessage delay={0} listName="Lists" showToolbarTip={false} />,
    );
    expect(page.container.querySelector('ion-content')).not.toBeNull();
  });

  it('carries a test id and renders no description paragraph without one', () => {
    render(
      <EmptyListMessage
        delay={0}
        inline
        listName="Results"
        title="No recipes match your search."
        showToolbarTip={false}
        testId="recipes-empty"
      />,
    );
    const root = screen.getByTestId('recipes-empty');
    expect(root).toHaveTextContent('No recipes match your search.');
    expect(root.querySelector('.description')).toBeNull();
  });
});
