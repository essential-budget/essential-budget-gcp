/**
 * ThemePickerModal row previews: each theme row shows the theme's palette as
 * a swatch strip and renders its name/description in the theme's own fonts
 * (loaded via the idempotent google-fonts-loader, same as Discover cards).
 * Themes without preview data render plain rows, no empty swatch strip.
 *
 * Ionic + leaf components are mocked to plain DOM, same approach as
 * ThemePickerModal.consent.test.tsx.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

const { mockThemeApi, mockLoadGoogleFont } = vi.hoisted(() => ({
  mockThemeApi: {
    list: vi.fn(),
    community: vi.fn(),
    toggleLike: vi.fn(),
    toggleBookmark: vi.fn(),
  },
  mockLoadGoogleFont: vi.fn(),
}));

vi.mock('@/services/api/entities/ThemeApiService', () => ({
  ThemeApiService: { getInstance: () => mockThemeApi },
}));
vi.mock('@/core/hooks/useAppToast', () => ({
  useAppToast: () => ({ presentApiError: vi.fn() }),
}));
vi.mock('@/core/hooks/useUGCConsent', () => ({
  useUGCConsent: () => ({ status: 'accepted', retry: vi.fn() }),
}));
vi.mock('@/core/components/UGCConsentBoundary', () => ({
  UGCConsentBoundary: () => null,
}));
vi.mock('../../utils/google-fonts-loader', () => ({
  loadGoogleFont: mockLoadGoogleFont,
  getFontFamily: (name: string) => `"${name}", sans-serif`,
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

function pickerProps(initialSegment: 'my' | 'community') {
  return {
    isOpen: true,
    selectedId: null,
    onSelect: vi.fn(),
    onClose: vi.fn(),
    initialSegment,
  };
}

const STYLED_THEME = {
  id: 't1',
  nm: 'Calm',
  desc: 'A calm theme',
  palette: ['#112233', '#445566'],
  headingFont: 'Lora',
  bodyFont: 'Inter',
};

const PLAIN_THEME = { id: 't2', nm: 'Plain', desc: null, palette: [] };

beforeEach(() => {
  vi.clearAllMocks();
  mockThemeApi.list.mockResolvedValue({ themes: [] });
  mockThemeApi.community.mockResolvedValue({
    themes: [STYLED_THEME, PLAIN_THEME],
  });
});

describe('ThemePickerModal row previews', () => {
  it('renders palette swatches and theme fonts on community rows', async () => {
    const { container } = render(
      <ThemePickerModal {...pickerProps('community')} />,
    );

    await waitFor(() => expect(screen.getByText('Calm')).toBeInTheDocument());

    const swatches = container.querySelectorAll(
      '.theme-picker__palette-swatch',
    );
    expect(swatches).toHaveLength(2);
    expect((swatches[0] as HTMLElement).style.backgroundColor).toBe(
      'rgb(17, 34, 51)',
    );

    expect(screen.getByText('Calm')).toHaveStyle({
      fontFamily: '"Lora", sans-serif',
    });
    expect(screen.getByText('A calm theme')).toHaveStyle({
      fontFamily: '"Inter", sans-serif',
    });
    expect(mockLoadGoogleFont).toHaveBeenCalledWith('Lora');
    expect(mockLoadGoogleFont).toHaveBeenCalledWith('Inter');
  });

  it('renders no swatch strip and default fonts for themes without preview data', async () => {
    const { container } = render(
      <ThemePickerModal {...pickerProps('community')} />,
    );

    await waitFor(() => expect(screen.getByText('Plain')).toBeInTheDocument());

    // Only the styled theme contributes a swatch row; the plain one has none.
    expect(
      container.querySelectorAll('.theme-picker__palette-row'),
    ).toHaveLength(1);
    expect(screen.getByText('Plain').style.fontFamily).toBe('');
  });

  it('renders palette swatches on My Themes rows too', async () => {
    mockThemeApi.list.mockResolvedValue({
      themes: [{ ...STYLED_THEME, id: 'm1', nm: 'Mine' }],
    });
    const { container } = render(<ThemePickerModal {...pickerProps('my')} />);

    await waitFor(() => expect(screen.getByText('Mine')).toBeInTheDocument());
    expect(
      container.querySelectorAll('.theme-picker__palette-swatch'),
    ).toHaveLength(2);
  });
});
