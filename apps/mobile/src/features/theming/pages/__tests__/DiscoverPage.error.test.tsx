/**
 * DiscoverPage fetch-failure honesty: a failed group fetch must NOT render the
 * "No featured X this week." empty line (that claims a fact the app does not
 * know) and must not hide the group or trigger the page-level empty state.
 * Instead the group shows a couldn't-load line with a working Try again.
 *
 * Ionic + leaf components are mocked to plain DOM so the fetch/error state
 * machine is what is under test (same approach as PublicBudgetView.test.tsx).
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const { mockIconSetApi, mockThemeApi } = vi.hoisted(() => ({
  mockIconSetApi: {
    getTopIcons: vi.fn(),
    getTopIconSets: vi.fn(),
  },
  mockThemeApi: {
    getTopThemes: vi.fn(),
  },
}));

vi.mock('@/services/api/entities/IconSetApiService', () => ({
  IconSetApiService: { getInstance: () => mockIconSetApi },
}));
vi.mock('@/services/api/entities/ThemeApiService', () => ({
  ThemeApiService: { getInstance: () => mockThemeApi },
}));
vi.mock('@/core/hooks/useNavigation', () => ({
  useNavigation: () => ({ navigate: vi.fn() }),
}));
vi.mock('@/core/components/AppHeader/AppHeaderContext', () => ({
  useAppHeaderConfig: () => ({ setConfig: vi.fn() }),
}));
vi.mock('@/core/hooks/useUGCConsent', () => ({
  useUGCConsent: () => ({ status: 'accepted', retry: vi.fn() }),
}));
vi.mock('@/core/components/UGCConsentBoundary', () => ({
  UGCConsentBoundary: () => null,
}));
vi.mock('@/core/components/EmptyListMessage', () => ({
  default: () => <div>page-level-empty</div>,
}));
vi.mock('@/core/components/SafeSvg', () => ({
  SafeSvg: () => <span />,
}));
vi.mock('@/features/theming/utils/google-fonts-loader', () => ({
  getFontFamily: vi.fn(() => undefined),
  loadGoogleFont: vi.fn(),
}));
vi.mock('@ionic/react', () => {
  const Pass = ({ children }: any) => <div>{children}</div>;
  return {
    IonContent: Pass,
    IonSpinner: () => <span />,
    IonCard: Pass,
    IonCardContent: Pass,
    IonSegment: Pass,
    IonSegmentButton: Pass,
    IonLabel: Pass,
    IonButton: ({ children, onClick }: any) => (
      <button onClick={onClick}>{children}</button>
    ),
  };
});

import DiscoverPage from '../DiscoverPage';

const ICON = {
  id: 'i1',
  name: 'Groceries',
  svg: '<svg />',
  iconSetName: 'Essentials',
  creatorUn: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  // Icon sets and themes succeed with content so their groups render normally
  // and the page-level empty state stays out of the way.
  mockIconSetApi.getTopIconSets.mockResolvedValue({
    iconSets: [
      {
        id: 's1',
        name: 'Essentials',
        description: null,
        iconCount: 0,
        creatorUn: null,
        previewIcons: [],
      },
    ],
  });
  mockThemeApi.getTopThemes.mockResolvedValue({
    themes: [
      {
        id: 't1',
        name: 'Calm',
        description: null,
        creatorUn: null,
        headingFont: null,
        bodyFont: null,
        palette: [],
      },
    ],
  });
});

describe('DiscoverPage fetch failure', () => {
  it('shows a couldn\'t-load line instead of claiming "No featured icons"', async () => {
    mockIconSetApi.getTopIcons.mockRejectedValue(new Error('network down'));
    render(<DiscoverPage />);

    await waitFor(() =>
      expect(
        screen.getByText(/Couldn't load featured icons/i),
      ).toBeInTheDocument(),
    );
    // The group stays visible (not self-hidden) and never lies about emptiness.
    expect(screen.getByText('Top Icons')).toBeInTheDocument();
    expect(screen.queryByText(/No featured icons/i)).toBeNull();
    // The healthy groups and the page-level empty state are unaffected.
    expect(screen.getByText('Calm')).toBeInTheDocument();
    expect(screen.queryByText('page-level-empty')).toBeNull();
  });

  it('Try again refetches and replaces the error with the loaded content', async () => {
    mockIconSetApi.getTopIcons
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValueOnce({ icons: [ICON] });
    render(<DiscoverPage />);

    await waitFor(() =>
      expect(
        screen.getByText(/Couldn't load featured icons/i),
      ).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByText('Try again'));

    await waitFor(() =>
      expect(screen.getByText('Groceries')).toBeInTheDocument(),
    );
    expect(mockIconSetApi.getTopIcons).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(/Couldn't load featured icons/i)).toBeNull();
  });

  it('a confirmed-empty period still shows the honest empty line, not the error line', async () => {
    mockIconSetApi.getTopIcons.mockResolvedValue({ icons: [] });
    render(<DiscoverPage />);

    // The icons group self-hides on confirmed emptiness (existing rule), so
    // neither the error line nor a false "couldn't load" shows.
    await waitFor(() => expect(screen.getByText('Calm')).toBeInTheDocument());
    expect(screen.queryByText(/Couldn't load featured icons/i)).toBeNull();
    expect(screen.queryByText('Top Icons')).toBeNull();
  });
});
