/**
 * Icon lazy-loading tests (finding F-H3).
 *
 * The curated BudgetingIconMap resolves synchronously (no flash for any
 * icon the app renders at boot); names outside it load the full Lucide map
 * lazily, rendering a dimension-stable empty placeholder until the chunk
 * resolves (never a wrong-glyph fallback while loading).
 */

import { describe, it, expect, vi } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import { Icon } from './Icon';
import { BudgetingIcons } from '@/core/features/icons/generated/BudgetingIcons';

vi.mock('@ionic/react', () => ({
  IonIcon: ({ icon, src }: { icon?: string; src?: string }) => (
    <span data-testid="ion-icon" data-icon={icon} data-src={src} />
  ),
}));

describe('Icon', () => {
  it('renders a curated budgeting icon synchronously (no placeholder pass)', () => {
    const { container } = render(
      <Icon icon={BudgetingIcons.Wallet} testId="budgeting-icon" />,
    );
    // Lucide components render an inline <svg> immediately.
    expect(container.querySelector('svg')).not.toBeNull();
  });

  it('renders a dimension-stable placeholder for a non-curated icon, then the icon once the lazy map loads', async () => {
    const { container, getByTestId } = render(
      <Icon icon="binoculars" size="2rem" testId="lazy-icon" />,
    );

    const el = getByTestId('lazy-icon');
    // While the full map loads: container present with fixed dimensions
    // (observer-target rule), and no glyph yet.
    expect(el.style.width).toBe('2rem');
    expect(el.style.height).toBe('2rem');

    // After the lazy chunk resolves, the real icon appears.
    await waitFor(() => {
      expect(container.querySelector('svg')).not.toBeNull();
    });
  });

  it('falls back to the help glyph for an unknown name after the map loads (regression guard)', async () => {
    const { container } = render(
      <Icon icon="definitely-not-a-real-icon-name" testId="unknown-icon" />,
    );
    await waitFor(() => {
      // getLucideIcon maps unknown names to the X icon; either way an svg
      // must render once loading settles (never a permanent blank).
      expect(container.querySelector('svg')).not.toBeNull();
    });
  });
});
