/**
 * MyPublishedList - the owner's "my published lists & recipes" surface embedded on
 * the profile page. Verifies it loads own published content, renders a row per
 * item, shows the empty state, opens the public view, shares via the public-link
 * helper, and unpublishes optimistically through the owner-scoped service
 * (refetching if the unpublish fails so the row comes back).
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const h = vi.hoisted(() => ({
  listOwnPublished: vi.fn(),
  unpublishOwn: vi.fn(async () => undefined),
  sharePublicLink: vi.fn(),
  navigate: vi.fn(),
  request: vi.fn(),
  presentSuccess: vi.fn(),
  presentError: vi.fn(),
}));

vi.mock('@/core/hooks/useNavigation', () => ({
  useNavigation: () => ({ navigate: h.navigate }),
}));
vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({ request: h.request }),
}));
vi.mock('@/core/hooks/useAppToast', () => ({
  useAppToast: () => ({
    presentSuccess: h.presentSuccess,
    presentError: h.presentError,
  }),
}));
vi.mock('@/core/features/app/Routes', () => ({
  ROUTES: { PUBLISHED_VIEW: '/published/:slug' },
}));
vi.mock('@/core/components/DelayedSpinner', () => ({
  default: () => <div>loading</div>,
}));
vi.mock('../services/PublishingApiService', () => ({
  publishingApiService: {
    listOwnPublished: h.listOwnPublished,
    unpublishOwn: h.unpublishOwn,
  },
}));
vi.mock('../publicLink', () => ({ sharePublicLink: h.sharePublicLink }));
vi.mock('@ionic/react', () => ({
  IonList: ({ children }: any) => <ul>{children}</ul>,
  IonItem: ({ children }: any) => <li>{children}</li>,
  IonItemSliding: ({ children }: any) => <div>{children}</div>,
  IonItemOptions: ({ children }: any) => <div>{children}</div>,
  IonItemOption: ({ children, onClick, ...rest }: any) => (
    <button aria-label={rest['aria-label']} onClick={onClick}>
      {children}
    </button>
  ),
  IonLabel: ({ children }: any) => <span>{children}</span>,
  IonNote: ({ children }: any) => <span>{children}</span>,
  IonText: ({ children }: any) => <span>{children}</span>,
  IonIcon: () => <span />,
  IonButton: ({ children, onClick, ...rest }: any) => (
    <button aria-label={rest['aria-label']} onClick={onClick}>
      {children}
    </button>
  ),
}));

import MyPublishedList from './MyPublishedList';

const item = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  slug: `${id}-slug`,
  kind: 'list',
  title: `Title ${id}`,
  srcListId: 'l',
  srcRecipeId: null,
  snapshot: { kind: 'list', title: `Title ${id}`, items: [] },
  cre: new Date(),
  upd: new Date(),
  ...over,
});

describe('MyPublishedList', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Default: request invokes the call and reports success.
    h.request.mockImplementation(
      async (fn: (o: unknown) => Promise<unknown>) => {
        await fn({});
        return { ok: true };
      },
    );
  });

  it('lists own published content', async () => {
    h.listOwnPublished.mockResolvedValue([
      item('a'),
      item('b', { kind: 'recipe', title: 'My Recipe' }),
    ]);
    render(<MyPublishedList />);
    expect(await screen.findByLabelText('Open Title a')).toBeTruthy();
    expect(screen.getByLabelText('Open My Recipe')).toBeTruthy();
  });

  it('shows the empty state when nothing is published', async () => {
    h.listOwnPublished.mockResolvedValue([]);
    render(<MyPublishedList />);
    expect(await screen.findByText('Nothing published yet')).toBeTruthy();
  });

  it('opens the public view for a row', async () => {
    h.listOwnPublished.mockResolvedValue([item('a')]);
    render(<MyPublishedList />);
    fireEvent.click(await screen.findByLabelText('Open Title a'));
    expect(h.navigate).toHaveBeenCalledWith('/published/a-slug');
  });

  it('shares a row via the public-link helper', async () => {
    h.listOwnPublished.mockResolvedValue([item('a')]);
    render(<MyPublishedList />);
    fireEvent.click(await screen.findByLabelText('Share Title a'));
    expect(h.sharePublicLink).toHaveBeenCalledWith('Title a', 'a-slug');
  });

  it('toasts "Link copied" on the clipboard fallback and an error when sharing fails', async () => {
    h.listOwnPublished.mockResolvedValue([item('a')]);
    h.sharePublicLink.mockResolvedValueOnce('copied');
    render(<MyPublishedList />);
    fireEvent.click(await screen.findByLabelText('Share Title a'));
    await waitFor(() =>
      expect(h.presentSuccess).toHaveBeenCalledWith('Link copied'),
    );

    h.sharePublicLink.mockResolvedValueOnce('failed');
    fireEvent.click(screen.getByLabelText('Share Title a'));
    await waitFor(() =>
      expect(h.presentError).toHaveBeenCalledWith(
        'Could not share the link',
        'share link',
      ),
    );

    // A user-cancelled share stays silent.
    h.presentSuccess.mockClear();
    h.presentError.mockClear();
    h.sharePublicLink.mockResolvedValueOnce('shared');
    fireEvent.click(screen.getByLabelText('Share Title a'));
    await waitFor(() => expect(h.sharePublicLink).toHaveBeenCalledTimes(3));
    expect(h.presentSuccess).not.toHaveBeenCalled();
    expect(h.presentError).not.toHaveBeenCalled();
  });

  it('unpublishes optimistically through the owner-scoped service', async () => {
    h.listOwnPublished.mockResolvedValue([item('a')]);
    render(<MyPublishedList />);
    fireEvent.click(await screen.findByLabelText('Unpublish Title a'));
    await waitFor(() => expect(h.unpublishOwn).toHaveBeenCalledWith('a', {}));
    await waitFor(() =>
      expect(screen.queryByLabelText('Open Title a')).toBeNull(),
    );
  });

  it('refetches when the unpublish fails so the row comes back', async () => {
    h.listOwnPublished.mockResolvedValue([item('a')]);
    h.request.mockResolvedValueOnce({ ok: false });
    render(<MyPublishedList />);
    fireEvent.click(await screen.findByLabelText('Unpublish Title a'));
    await waitFor(() => expect(h.listOwnPublished).toHaveBeenCalledTimes(2));
    expect(await screen.findByLabelText('Open Title a')).toBeTruthy();
  });
});
