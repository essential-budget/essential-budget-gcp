/**
 * IconSetPickerModal row previews: each community row shows the set's first
 * generated icons as a SafeSvg strip, the same treatment as the Discover
 * cards. Sets without preview data render plain rows, no empty strip.
 *
 * Ionic + leaf components are mocked to plain DOM, same approach as
 * IconSetPickerModal.consent.test.tsx.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

const { mockIconSetApi } = vi.hoisted(() => ({
  mockIconSetApi: {
    list: vi.fn(),
    community: vi.fn(),
    getMetadata: vi.fn(),
    like: vi.fn(),
    unlike: vi.fn(),
    toggleBookmark: vi.fn(),
  },
}));

vi.mock('@/services/api/entities/IconSetApiService', () => ({
  IconSetApiService: { getInstance: () => mockIconSetApi },
}));
vi.mock('@/core/hooks/useUGCConsent', () => ({
  useUGCConsent: () => ({ status: 'accepted', retry: vi.fn() }),
}));
vi.mock('@/core/components/UGCConsentBoundary', () => ({
  UGCConsentBoundary: () => null,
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
vi.mock('@/core/components/SafeSvg', () => ({
  SafeSvg: ({ svg }: { svg: string }) => (
    <span data-testid="safe-svg" data-svg={svg} />
  ),
}));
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

const PREVIEWED_SET = {
  id: 's1',
  nm: 'Modern Minimal',
  desc: 'Clean icons',
  previewIcons: [
    { id: 'i1', key: 'sofa', svg: '<svg data-icon="sofa" />' },
    { id: 'i2', key: 'baby', svg: '<svg data-icon="baby" />' },
    { id: 'i3', key: 'bed', svg: '<svg data-icon="bed" />' },
  ],
};

const PLAIN_SET = { id: 's2', nm: 'Bare Set', desc: null, previewIcons: [] };

beforeEach(() => {
  vi.clearAllMocks();
  mockIconSetApi.list.mockResolvedValue({ iconSets: [] });
  mockIconSetApi.community.mockResolvedValue({
    iconSets: [PREVIEWED_SET, PLAIN_SET],
  });
});

describe('IconSetPickerModal row previews', () => {
  it('renders a SafeSvg strip of the set icons on community rows', async () => {
    const { container } = render(<IconSetPickerModal {...pickerProps()} />);

    await waitFor(() =>
      expect(screen.getByText('Modern Minimal')).toBeInTheDocument(),
    );

    const strip = container.querySelectorAll('.icon-set-picker__preview-row');
    expect(strip).toHaveLength(1);
    const svgs = screen.getAllByTestId('safe-svg');
    expect(svgs).toHaveLength(3);
    expect(svgs[0]).toHaveAttribute('data-svg', '<svg data-icon="sofa" />');
  });

  it('renders no strip for sets without preview icons', async () => {
    const { container } = render(<IconSetPickerModal {...pickerProps()} />);

    await waitFor(() =>
      expect(screen.getByText('Bare Set')).toBeInTheDocument(),
    );

    // Only the previewed set contributes a strip; the bare one stays plain
    // and remains selectable.
    expect(
      container.querySelectorAll('.icon-set-picker__preview-row'),
    ).toHaveLength(1);
  });
});
