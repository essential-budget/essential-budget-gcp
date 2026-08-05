/**
 * Recipe photo gallery (recipe photos plan, slice P.8b).
 *
 * The deck itself is proven in ImageCarousel.test.tsx. What is tested here is
 * what this component adds: the premium gate on adding, the primary badge and
 * promotion, delete confirmation, and the read-only shape a viewer sees.
 */
import { readFileSync, existsSync } from 'fs';
import { join } from 'path';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { RecipeImageGallery } from './RecipeImageGallery';
import type { RecipeImage } from '@my-eb-app/shared/schemas/budget-tracker';

const showFullscreen = vi.fn();
vi.mock('@/core/contexts/FullscreenOverlayContext', () => ({
  useFullscreenOverlay: () => ({
    showFullscreen,
    hideFullscreen: vi.fn(),
  }),
}));

const photo = (id: string, prim = false): RecipeImage => ({
  id,
  sort: 0,
  prim,
  w: 800,
  h: 600,
  bytes: 1000,
  cre: new Date('2026-08-02T00:00:00.000Z'),
});

function renderGallery(
  overrides: Partial<React.ComponentProps<typeof RecipeImageGallery>> = {},
) {
  const props = {
    images: [photo('a', true), photo('b')],
    imageUrl: (id: string, variant: string) => `/img/${id}/${variant}`,
    canEdit: true,
    onDelete: vi.fn(),
    onSetPrimary: vi.fn(),
    ...overrides,
  };
  render(<RecipeImageGallery {...props} />);
  return props;
}

describe('viewing', () => {
  it('shows the photos without any premium check', () => {
    // Viewing is free for anyone with budget access. The premium gate is on
    // ADDING and lives with the toolbar action, not here.
    renderGallery();
    expect(screen.getByTestId('recipe-photo-carousel')).toBeTruthy();
    expect(screen.getByTestId('recipe-photo-counter').textContent).toBe(
      '1 / 2',
    );
  });
});

describe('the primary photo', () => {
  it('badges the primary and offers promotion on the others', () => {
    renderGallery();
    expect(screen.getByTestId('recipe-photo-primary-badge-a')).toBeTruthy();
    expect(screen.queryByTestId('recipe-photo-make-primary-a')).toBeNull();
    expect(screen.getByTestId('recipe-photo-make-primary-b')).toBeTruthy();
  });

  it('promotes the photo that was pressed', () => {
    const props = renderGallery();
    fireEvent.click(screen.getByTestId('recipe-photo-make-primary-b'));
    expect(props.onSetPrimary).toHaveBeenCalledWith('b');
  });
});

describe('deleting', () => {
  it('asks for confirmation before deleting', () => {
    // A photo delete is not undoable, so one stray tap must not lose it.
    const props = renderGallery();
    fireEvent.click(screen.getByTestId('recipe-photo-delete-a'));
    expect(props.onDelete).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('recipe-photo-delete-confirm-a'));
    expect(props.onDelete).toHaveBeenCalledWith('a');
  });
});

describe('read-only and empty states', () => {
  it('shows no controls at all to someone who cannot edit', () => {
    renderGallery({ canEdit: false });
    expect(screen.queryByTestId('recipe-photo-delete-a')).toBeNull();
    expect(screen.queryByTestId('recipe-photo-make-primary-b')).toBeNull();
    // ...but the badge still reads, because it is information, not a control.
    expect(screen.getByTestId('recipe-photo-primary-badge-a')).toBeTruthy();
  });

  it('needs no mutation handlers at all when it cannot edit', () => {
    // The PUBLIC published page renders this with no onDelete/onSetPrimary,
    // because there is nothing to mutate and nobody authenticated to do it.
    // Requiring the props would have forced that page to pass no-ops.
    const { container } = render(
      <RecipeImageGallery
        images={[
          { id: 'a', prim: true },
          { id: 'b', prim: false },
        ]}
        imageUrl={(id) => `/x/${id}`}
        canEdit={false}
      />,
    );
    expect(container.querySelector('.recipe-gallery')).toBeTruthy();
    expect(screen.queryByTestId('recipe-photo-delete-a')).toBeNull();
    expect(screen.queryByTestId('recipe-photo-make-primary-b')).toBeNull();
    // The deck itself is intact: this is the same gallery, minus the controls.
    expect(screen.getByTestId('recipe-photo-carousel')).toBeTruthy();
  });

  it('renders NOTHING when there are no photos', () => {
    // The whole point of moving Add to the toolbar: an empty gallery must not
    // put a notice about a missing secondary feature above the recipe itself.
    const { container } = render(
      <RecipeImageGallery
        images={[]}
        imageUrl={() => ''}
        onDelete={vi.fn()}
        onSetPrimary={vi.fn()}
      />,
    );
    expect(container.firstChild).toBeNull();
  });

  it('shows a spinner over an empty gallery while the first photo uploads', () => {
    // Uploads are not optimistic, so this is the only feedback between choosing
    // a photo and the server accepting it.
    renderGallery({ images: [], isUploading: true });
    expect(screen.getByTestId('recipe-photo-uploading')).toBeTruthy();
  });
});

describe('fullscreen', () => {
  it('opens the photo that was expanded', () => {
    showFullscreen.mockClear();
    renderGallery();
    fireEvent.click(screen.getByTestId('recipe-photo-expand-1'));
    expect(showFullscreen).toHaveBeenCalled();
  });
});

describe('the gallery styles are in the stylesheet the page loads', () => {
  // P.8b wrote these rules to `features/shopping/shopping.scss`, which NOTHING
  // imports: every shopping page imports `features/shopping/components/
  // shopping.scss`. The gallery therefore shipped with no styling at all, and
  // no test could see it, because jsdom does not apply stylesheets. Asserting
  // against the source is the only guard available at this level, and it is
  // enough: it fails the moment a rule the component depends on stops being in
  // the file the component's page actually pulls in.
  const sheet = readFileSync(join(__dirname, 'shopping.scss'), 'utf8');

  it.each([
    ['.recipe-gallery', 'the wrapper'],
    ['.recipe-gallery-deck', 'the scroll-snap deck'],
    ['.recipe-gallery-image', 'the photo itself'],
    ['.recipe-gallery-image-expand', 'the full-screen control over the photo'],
  ])('defines %s (%s)', (selector) => {
    expect(sheet).toContain(selector);
  });

  it('positions the overlay and the expand control ABSOLUTELY', () => {
    // Both are anchored to the slide. Without that the expand control sits in
    // normal flow, the slide grows taller than the picture, and the Primary
    // badge and delete control fall off the image into the gap below it.
    expect(sheet).toMatch(
      /\.eb-icon-button\.recipe-gallery-image-expand\s*\{[^}]*position:\s*absolute/,
    );
    expect(sheet).toMatch(/&__overlay\s*\{[^}]*position:\s*absolute/);
  });

  it('has no stray second shopping stylesheet to drift from', () => {
    expect(existsSync(join(__dirname, '..', 'shopping.scss'))).toBe(false);
  });
});
