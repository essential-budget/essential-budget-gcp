/**
 * SupportModalProvider (support modal A2, S1, Amendment A1 #4).
 *
 * The provider is the only mount point of the modal and the only way to open
 * it. What is pinned: with the flag off (or not yet known) `useSupportModal`
 * answers null and no modal exists, so every entry point hides itself (R8);
 * with it on, `open()` captures the route the user is actually on unless the
 * caller names one, carries the preset category and the `onCreated` callback
 * through to the modal, and closing leaves the modal mounted (an entry point
 * can open it again).
 */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const { mockUseBetaFeatureState, modalProps } = vi.hoisted(() => ({
  mockUseBetaFeatureState: vi.fn(),
  modalProps: {
    current: null as null | {
      isOpen: boolean;
      preset: Record<string, unknown>;
      onClose: () => void;
    },
  },
}));

vi.mock('@/core/hooks/useBetaFeatureState', () => ({
  useBetaFeatureState: mockUseBetaFeatureState,
}));

vi.mock('./SupportTicketModal', () => ({
  default: (props: {
    isOpen: boolean;
    preset: Record<string, unknown>;
    onClose: () => void;
  }) => {
    modalProps.current = props;
    return <div data-testid="modal" data-open={String(props.isOpen)} />;
  },
}));

import SupportModalProvider from './SupportModalProvider';
import {
  useSupportModal,
  SUPPORT_BETA_FEATURE,
  type SupportModalOpenOptions,
} from './SupportModalContext';

const seen: { api: ReturnType<typeof useSupportModal> | undefined } = {
  api: undefined,
};

const Consumer: React.FC<{ options?: SupportModalOpenOptions }> = ({
  options,
}) => {
  const api = useSupportModal();
  seen.api = api;
  return (
    <button data-testid="open" onClick={() => api?.open(options)}>
      open
    </button>
  );
};

function renderProvider(
  state: 'unknown' | 'on' | 'off',
  options?: SupportModalOpenOptions,
  route = '/tracker/budget/b1/receipts',
) {
  mockUseBetaFeatureState.mockReturnValue(state);
  return render(
    <MemoryRouter initialEntries={[route]}>
      <SupportModalProvider>
        <Consumer options={options} />
      </SupportModalProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  modalProps.current = null;
  seen.api = undefined;
  mockUseBetaFeatureState.mockReset();
});

describe('the flag gate (R8, S1)', () => {
  it('asks for the support flag by its shared name', () => {
    renderProvider('on');
    expect(mockUseBetaFeatureState).toHaveBeenCalledWith(SUPPORT_BETA_FEATURE);
    expect(SUPPORT_BETA_FEATURE).toBe('support');
  });

  it('offers no api and mounts no modal while the flag is off', () => {
    renderProvider('off');
    expect(seen.api).toBeNull();
    expect(screen.queryByTestId('modal')).toBeNull();
  });

  it('offers no api before the user has hydrated', () => {
    renderProvider('unknown');
    expect(seen.api).toBeNull();
    expect(screen.queryByTestId('modal')).toBeNull();
  });

  it('a click on an entry point with the flag off does nothing', () => {
    renderProvider('off');
    fireEvent.click(screen.getByTestId('open'));
    expect(screen.queryByTestId('modal')).toBeNull();
  });

  it('mounts the modal closed with the flag on', () => {
    renderProvider('on');
    expect(screen.getByTestId('modal')).toHaveAttribute('data-open', 'false');
  });
});

describe('open() (S1)', () => {
  it('defaults the route to the one the user is on', () => {
    renderProvider('on', {}, '/tracker/budget/b1/receipts');
    fireEvent.click(screen.getByTestId('open'));

    expect(screen.getByTestId('modal')).toHaveAttribute('data-open', 'true');
    expect(modalProps.current?.preset.route).toBe(
      '/tracker/budget/b1/receipts',
    );
  });

  it('keeps a route the caller named', () => {
    renderProvider('on', { route: '/receipts' }, '/user/settings');
    fireEvent.click(screen.getByTestId('open'));
    expect(modalProps.current?.preset.route).toBe('/receipts');
  });

  it('carries the preset category and the onCreated callback', () => {
    const onCreated = vi.fn();
    renderProvider('on', { category: 'bug', onCreated });
    fireEvent.click(screen.getByTestId('open'));

    expect(modalProps.current?.preset.category).toBe('bug');
    expect(modalProps.current?.preset.onCreated).toBe(onCreated);
  });

  it('opens with no preset when the caller passes none', () => {
    renderProvider('on');
    fireEvent.click(screen.getByTestId('open'));
    expect(modalProps.current?.preset.category).toBeUndefined();
    expect(modalProps.current?.preset.onCreated).toBeUndefined();
  });

  it('closes without unmounting, and can be reopened', () => {
    renderProvider('on');
    fireEvent.click(screen.getByTestId('open'));
    expect(screen.getByTestId('modal')).toHaveAttribute('data-open', 'true');

    act(() => modalProps.current!.onClose());
    expect(screen.getByTestId('modal')).toHaveAttribute('data-open', 'false');
    // The preset survives the close animation rather than blanking the form.
    expect(modalProps.current?.preset).toBeDefined();

    fireEvent.click(screen.getByTestId('open'));
    expect(screen.getByTestId('modal')).toHaveAttribute('data-open', 'true');
  });
});

describe('useSupportModal outside a provider', () => {
  it('answers null, so an entry point renders no affordance', () => {
    render(<Consumer />);
    expect(seen.api).toBeNull();
    fireEvent.click(screen.getByTestId('open'));
    expect(screen.queryByTestId('modal')).toBeNull();
  });
});
