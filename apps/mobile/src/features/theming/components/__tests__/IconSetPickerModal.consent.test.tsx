/**
 * IconSetPickerModal UGC consent gate: a user who has not accepted the
 * community-content consent must see the consent panel inside the Community
 * tab (no gated fetch), and accepting unlocks the list in place without
 * leaving the modal. Mirrors ThemePickerModal.consent.test.tsx.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

const { mockIconSetApi, consentState } = vi.hoisted(() => ({
  mockIconSetApi: {
    list: vi.fn(),
    community: vi.fn(),
    getMetadata: vi.fn(),
    like: vi.fn(),
    unlike: vi.fn(),
    toggleBookmark: vi.fn(),
  },
  consentState: { status: 'required', retry: vi.fn() },
}));

vi.mock('@/services/api/entities/IconSetApiService', () => ({
  IconSetApiService: { getInstance: () => mockIconSetApi },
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

import { IconSetPickerModal } from '../IconSetPickerModal';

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
  mockIconSetApi.list.mockResolvedValue({ iconSets: [] });
  mockIconSetApi.community.mockResolvedValue({
    iconSets: [{ id: 's1', nm: 'Essentials', desc: null }],
  });
});

describe('IconSetPickerModal UGC consent gate', () => {
  it('shows the consent panel on the Community tab and never fetches', async () => {
    render(<IconSetPickerModal {...pickerProps()} />);

    expect(screen.getByText('consent-boundary:required')).toBeInTheDocument();
    // Search bar and list are replaced by the consent panel.
    expect(screen.queryByPlaceholderText('Search icon sets...')).toBeNull();
    expect(screen.queryByText('Default Icons')).toBeNull();
    // Wait for mount effects to settle (My Icons still loads), then confirm
    // the gated request was never attempted.
    await waitFor(() => expect(mockIconSetApi.list).toHaveBeenCalled());
    expect(mockIconSetApi.community).not.toHaveBeenCalled();
  });

  it('unlocks the community list in place once consent flips to accepted', async () => {
    const view = render(<IconSetPickerModal {...pickerProps()} />);
    expect(screen.getByText('consent-boundary:required')).toBeInTheDocument();

    consentState.status = 'accepted';
    view.rerender(<IconSetPickerModal {...pickerProps()} />);

    await waitFor(() =>
      expect(screen.getByText('Essentials')).toBeInTheDocument(),
    );
    expect(mockIconSetApi.community).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/consent-boundary/)).toBeNull();
    expect(
      screen.getByPlaceholderText('Search icon sets...'),
    ).toBeInTheDocument();
  });

  it('fetches community icon sets immediately when consent was already accepted', async () => {
    consentState.status = 'accepted';
    render(<IconSetPickerModal {...pickerProps()} />);

    await waitFor(() =>
      expect(screen.getByText('Essentials')).toBeInTheDocument(),
    );
    expect(screen.queryByText(/consent-boundary/)).toBeNull();
  });

  it('leaves the My Icons tab unaffected while consent is required', async () => {
    mockIconSetApi.list.mockResolvedValue({
      iconSets: [{ id: 'm1', nm: 'Mine', desc: null }],
    });
    render(<IconSetPickerModal {...pickerProps()} initialSegment="my" />);

    await waitFor(() => expect(screen.getByText('Mine')).toBeInTheDocument());
    expect(screen.queryByText(/consent-boundary/)).toBeNull();
    expect(screen.getByText('Default Icons')).toBeInTheDocument();
  });
});
