/**
 * SupportModalProvider (support modal A2, S1, Amendment A1 #4).
 *
 * The provider is the only mount point of the modal and the only way to open
 * it. What is pinned: `open()` captures the route the user is actually on
 * unless the caller names one, carries the preset category and the
 * `onCreated` callback through to the modal, closing leaves the modal
 * mounted (an entry point can open it again), and `useSupportModal` is null
 * outside a provider.
 */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const { modalProps } = vi.hoisted(() => ({
  modalProps: {
    current: null as null | {
      isOpen: boolean;
      preset: Record<string, unknown>;
      onClose: () => void;
    },
  },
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
  options?: SupportModalOpenOptions,
  route = '/tracker/budget/b1/receipts',
) {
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
});

describe('the provider', () => {
  it('offers the api and mounts the modal closed', () => {
    renderProvider();
    expect(seen.api).toEqual({ open: expect.any(Function) });
    expect(screen.getByTestId('modal')).toHaveAttribute('data-open', 'false');
  });
});

describe('open() (S1)', () => {
  it('defaults the route to the one the user is on', () => {
    renderProvider({}, '/tracker/budget/b1/receipts');
    fireEvent.click(screen.getByTestId('open'));

    expect(screen.getByTestId('modal')).toHaveAttribute('data-open', 'true');
    expect(modalProps.current?.preset.route).toBe(
      '/tracker/budget/b1/receipts',
    );
  });

  it('keeps a route the caller named', () => {
    renderProvider({ route: '/receipts' }, '/user/settings');
    fireEvent.click(screen.getByTestId('open'));
    expect(modalProps.current?.preset.route).toBe('/receipts');
  });

  it('carries the preset category and the onCreated callback', () => {
    const onCreated = vi.fn();
    renderProvider({ category: 'bug', onCreated });
    fireEvent.click(screen.getByTestId('open'));

    expect(modalProps.current?.preset.category).toBe('bug');
    expect(modalProps.current?.preset.onCreated).toBe(onCreated);
  });

  it('opens with no preset when the caller passes none', () => {
    renderProvider();
    fireEvent.click(screen.getByTestId('open'));
    expect(modalProps.current?.preset.category).toBeUndefined();
    expect(modalProps.current?.preset.onCreated).toBeUndefined();
  });

  it('closes without unmounting, and can be reopened', () => {
    renderProvider();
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
