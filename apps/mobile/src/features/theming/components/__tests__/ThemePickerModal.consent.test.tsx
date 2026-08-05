/**
 * ThemePickerModal UGC consent gate: a user who has not accepted the
 * community-content consent must see the consent panel inside the Community
 * tab (no gated fetch, no error toast), and accepting unlocks the list in
 * place without leaving the modal.
 *
 * Ionic + leaf components are mocked to plain DOM so the consent/fetch state
 * machine is what is under test (same approach as DiscoverPage.error.test.tsx).
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

const { mockThemeApi, mockPresentApiError, consentState } = vi.hoisted(() => ({
  mockThemeApi: {
    list: vi.fn(),
    community: vi.fn(),
    toggleLike: vi.fn(),
    toggleBookmark: vi.fn(),
  },
  mockPresentApiError: vi.fn(),
  consentState: { status: 'required', retry: vi.fn() },
}));

vi.mock('@/services/api/entities/ThemeApiService', () => ({
  ThemeApiService: { getInstance: () => mockThemeApi },
}));
vi.mock('@/core/hooks/useAppToast', () => ({
  useAppToast: () => ({ presentApiError: mockPresentApiError }),
}));
vi.mock('@/core/hooks/useUGCConsent', () => ({
  useUGCConsent: () => ({
    status: consentState.status,
    retry: consentState.retry,
  }),
}));
vi.mock('@/core/components/UGCConsentBoundary', () => ({
  UGCConsentBoundary: ({ status }: any) => <div>consent-boundary:{status}</div>,
}));
vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ children, isOpen }: any) =>
    isOpen ? <div>{children}</div> : null,
}));
vi.mock('@/core/components/Icon', () => ({ Icon: () => <span /> }));
vi.mock('@/core/components/IconButton', () => ({
  IconButton: () => <button type="button" />,
}));
vi.mock('../LikeButton', () => ({ LikeButton: () => <span /> }));
vi.mock('@ionic/react', () => {
  const Pass = ({ children }: any) => <div>{children}</div>;
  return {
    IonContent: Pass,
    IonSegment: Pass,
    IonSegmentButton: Pass,
    IonLabel: Pass,
    IonSearchbar: ({ placeholder }: any) => <input placeholder={placeholder} />,
    IonList: Pass,
    IonItem: ({ children, onClick }: any) => (
      <div onClick={onClick}>{children}</div>
    ),
    IonRadioGroup: Pass,
    IonRadio: () => <span />,
    IonSpinner: () => <span />,
    IonPopover: Pass,
    IonCheckbox: Pass,
    IonButton: ({ children, onClick }: any) => (
      <button type="button" onClick={onClick}>
        {children}
      </button>
    ),
  };
});

import { ThemePickerModal } from '../ThemePickerModal';

function pickerProps() {
  return {
    isOpen: true,
    selectedId: null,
    onSelect: vi.fn(),
    onClose: vi.fn(),
    initialSegment: 'community' as const,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  consentState.status = 'required';
  mockThemeApi.list.mockResolvedValue({ themes: [] });
  mockThemeApi.community.mockResolvedValue({
    themes: [{ id: 't1', nm: 'Calm', desc: null }],
  });
});

describe('ThemePickerModal UGC consent gate', () => {
  it('shows the consent panel on the Community tab and never fetches or toasts', async () => {
    render(<ThemePickerModal {...pickerProps()} />);

    expect(screen.getByText('consent-boundary:required')).toBeInTheDocument();
    // Search bar and list are replaced by the consent panel.
    expect(screen.queryByPlaceholderText('Search themes...')).toBeNull();
    expect(screen.queryByText('Default Theme')).toBeNull();
    // Wait for mount effects to settle (My Themes still loads), then confirm
    // the gated request was never attempted, so the old 403 toast cannot fire.
    await waitFor(() => expect(mockThemeApi.list).toHaveBeenCalled());
    expect(mockThemeApi.community).not.toHaveBeenCalled();
    expect(mockPresentApiError).not.toHaveBeenCalled();
  });

  it('unlocks the community list in place once consent flips to accepted', async () => {
    const view = render(<ThemePickerModal {...pickerProps()} />);
    expect(screen.getByText('consent-boundary:required')).toBeInTheDocument();

    consentState.status = 'accepted';
    view.rerender(<ThemePickerModal {...pickerProps()} />);

    await waitFor(() => expect(screen.getByText('Calm')).toBeInTheDocument());
    expect(mockThemeApi.community).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/consent-boundary/)).toBeNull();
    expect(screen.getByPlaceholderText('Search themes...')).toBeInTheDocument();
  });

  it('fetches community themes immediately when consent was already accepted', async () => {
    consentState.status = 'accepted';
    render(<ThemePickerModal {...pickerProps()} />);

    await waitFor(() => expect(screen.getByText('Calm')).toBeInTheDocument());
    expect(screen.queryByText(/consent-boundary/)).toBeNull();
  });

  it('leaves the My Themes tab unaffected while consent is required', async () => {
    mockThemeApi.list.mockResolvedValue({
      themes: [{ id: 'm1', nm: 'Mine', desc: null }],
    });
    render(<ThemePickerModal {...pickerProps()} initialSegment="my" />);

    await waitFor(() => expect(screen.getByText('Mine')).toBeInTheDocument());
    expect(screen.queryByText(/consent-boundary/)).toBeNull();
    expect(screen.getByText('Default Theme')).toBeInTheDocument();
  });
});
