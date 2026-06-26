/**
 * ReceiptShareSettings tests (Plan 2.5). The Settings-page surface that owns the
 * share opt-in toggle and the user's community area; persists via the stubbed
 * useReceiptSharing hook.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type {
  ReceiptShareSettings as ShareSettings,
  ReceiptShareArea,
} from '@my-eb-app/shared/schemas/budget-tracker';

const { mockUseSharing } = vi.hoisted(() => ({ mockUseSharing: vi.fn() }));

vi.mock('./useReceiptSharing', () => ({ useReceiptSharing: mockUseSharing }));
vi.mock('@ionic/react', () => ({
  IonNote: ({ children, ...rest }: any) => (
    <span data-testid={rest['data-testid']}>{children}</span>
  ),
  IonSpinner: () => <span data-testid="spinner" />,
  IonButton: ({ children, onClick, disabled, ...rest }: any) => (
    <button
      data-testid={rest['data-testid']}
      onClick={onClick}
      disabled={disabled}
    >
      {children}
    </button>
  ),
  IonToggle: ({ checked, onIonChange, ...rest }: any) => (
    <input
      type="checkbox"
      data-testid={rest['data-testid']}
      checked={checked}
      onChange={(e) => onIonChange?.({ detail: { checked: e.target.checked } })}
    />
  ),
  IonItem: ({ children }: any) => <div>{children}</div>,
  IonLabel: ({ children }: any) => <div>{children}</div>,
  IonInput: ({ value, onIonInput, ...rest }: any) => (
    <input
      data-testid={rest['data-testid']}
      value={value}
      onChange={(e) => onIonInput?.({ detail: { value: e.target.value } })}
    />
  ),
  IonSelect: ({ value, onIonChange, children, ...rest }: any) => (
    <select
      data-testid={rest['data-testid']}
      value={value}
      onChange={(e) => onIonChange?.({ detail: { value: e.target.value } })}
    >
      <option value="" />
      {children}
    </select>
  ),
  IonSelectOption: ({ value, children }: any) => (
    <option value={value}>{children}</option>
  ),
}));

vi.mock('@/core/components/InfoPopover', () => ({
  default: ({ content }: any) => (
    <div data-testid="info-popover">{content}</div>
  ),
}));

import ReceiptShareSettings from './ReceiptShareSettings';

const EMPTY_AREA: ReceiptShareArea = {
  country: null,
  state: null,
  city: null,
  postal: null,
};

const settings = (over: Partial<ShareSettings>): ShareSettings => ({
  enabled: false,
  decided: false,
  enabledAt: null,
  consentVersion: 1,
  area: { ...EMPTY_AREA },
  ...over,
});

function setup(over: { settings?: ShareSettings | null; isLoading?: boolean }) {
  const setEnabled = vi.fn().mockResolvedValue(settings({ enabled: true }));
  const setArea = vi.fn().mockResolvedValue(settings({ enabled: true }));
  mockUseSharing.mockReturnValue({
    settings: over.settings ?? null,
    isLoading: over.isLoading ?? false,
    setEnabled,
    setArea,
    reload: vi.fn(),
  });
  render(<ReceiptShareSettings />);
  return { setEnabled, setArea };
}

beforeEach(() => mockUseSharing.mockReset());

describe('ReceiptShareSettings', () => {
  it('spinner while settings load', () => {
    setup({ settings: null, isLoading: true });
    expect(screen.getByTestId('share-settings-loading')).toBeTruthy();
  });

  it('shows the Contribute heading and a privacy info popover covering deletion', () => {
    setup({ settings: settings({ enabled: false }) });
    expect(screen.getByText('Contribute to Community Prices')).toBeTruthy();
    const info = screen.getByTestId('info-popover');
    expect(info.textContent).toMatch(/anonymized prices/i);
    expect(info.textContent).toMatch(/delete your account/i);
    expect(info.textContent).toMatch(/budget you share with other people/i);
  });

  it('not sharing -> toggle off, no area form', () => {
    setup({ settings: settings({ enabled: false }) });
    expect(
      (screen.getByTestId('share-toggle') as HTMLInputElement).checked,
    ).toBe(false);
    expect(screen.queryByTestId('area-postal')).toBeNull();
  });

  it('toggling on persists the opt-in', () => {
    const { setEnabled } = setup({ settings: settings({ enabled: false }) });
    fireEvent.click(screen.getByTestId('share-toggle'));
    expect(setEnabled).toHaveBeenCalledWith(true);
  });

  it('not sharing -> only the contribute info popover (no area section)', () => {
    setup({ settings: settings({ enabled: false }) });
    expect(screen.queryByTestId('share-area-section')).toBeNull();
    expect(screen.getAllByTestId('info-popover')).toHaveLength(1);
  });

  it('sharing -> area is a distinct section with its own info popover', () => {
    setup({ settings: settings({ enabled: true, area: EMPTY_AREA }) });
    // The area lives in its own labeled section, separate from the toggle.
    expect(screen.getByTestId('share-area-section')).toBeTruthy();
    expect(screen.getByText(/your area for comparison/i)).toBeTruthy();
    // Info popovers now: contributing, the area section, and one on each of
    // the three area fields (State, City, ZIP) for crystal-clear guidance.
    const infos = screen.getAllByTestId('info-popover');
    expect(infos).toHaveLength(5);
    // The area popover explains it only affects comparison, never contribution.
    const areaInfo = infos.find((n) =>
      /counted under the store location/i.test(n.textContent ?? ''),
    );
    expect(areaInfo).toBeTruthy();
    expect(areaInfo?.textContent).toMatch(/which area you compare against/i);
  });

  it('sharing -> area form shown; saving persists the cleaned area', async () => {
    const { setArea } = setup({
      settings: settings({ enabled: true, area: EMPTY_AREA }),
    });
    fireEvent.change(screen.getByTestId('area-state'), {
      target: { value: 'CA' },
    });
    fireEvent.change(screen.getByTestId('area-postal'), {
      target: { value: '95814' },
    });
    fireEvent.click(screen.getByTestId('area-save'));
    await waitFor(() =>
      expect(setArea).toHaveBeenCalledWith(
        expect.objectContaining({ state: 'CA', postal: '95814' }),
      ),
    );
  });
});
