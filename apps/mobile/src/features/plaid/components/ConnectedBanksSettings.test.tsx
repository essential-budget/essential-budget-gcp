/**
 * Tests for ConnectedBanksSettings, focused on the per-row reauth affordance.
 *
 * Pinning: a `disabled` item (the user revoked access at the bank) must
 * still show a Reconnect button. Without it, the only path forward is the
 * trash icon, which obscures that an in-app recovery exists at all. The
 * Reconnect button is the shared entry point for both `requires_update`
 * and `disabled`; what happens after the tap depends on whether Plaid
 * accepts update mode for the item (see /refresh-link-token; the codes
 * that route to the fresh-link fallback are listed in
 * apps/backend/src/utils/plaid-update-mode-recovery.ts).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const mockStartReauth = vi.fn();

vi.mock('../hooks/usePlaidReauth', () => ({
  usePlaidReauth: () => ({ startReauth: mockStartReauth, loading: false }),
}));

const mockFetchWithAuth = vi.fn<
  (
    input: string,
    init: { method: string; correlationId?: string },
  ) => Promise<{ ok: boolean }>
>(async () => ({ ok: true }));
vi.mock('@/services/api/fetchWithAuth', () => ({
  fetchWithAuth: (
    input: string,
    init: { method: string; correlationId?: string },
  ) => mockFetchWithAuth(input, init),
}));

const mockRequest =
  vi.fn<
    (
      fn: (opts: { correlationId?: string }) => Promise<unknown>,
      opts: Record<string, unknown>,
    ) => Promise<unknown>
  >();
vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({ request: mockRequest, requestOrThrow: vi.fn() }),
}));

vi.mock('@/core/components/Icon', () => ({
  Icon: ({ ionIcon, icon }: any) => (
    <span data-testid="icon" data-icon={String(ionIcon ?? icon)} />
  ),
}));

vi.mock('@/core/components/IconButton/IconButton', () => ({
  IconButton: ({ onClick, ariaLabel, disabled }: any) => (
    <button onClick={onClick} aria-label={ariaLabel} disabled={disabled} />
  ),
}));

vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ children, isOpen, title }: any) =>
    isOpen ? (
      <div role="dialog" aria-label={title}>
        {children}
      </div>
    ) : null,
}));

vi.mock('@ionic/react', () => ({
  IonButton: ({ children, onClick, disabled, size, className }: any) => (
    <button
      onClick={onClick}
      disabled={disabled}
      data-size={size}
      className={className}
    >
      {children}
    </button>
  ),
  IonContent: ({ children }: any) => <div>{children}</div>,
  IonIcon: ({ icon }: any) => (
    <span data-testid="ion-icon" data-icon={String(icon)} />
  ),
  IonItem: ({ children, className }: any) => (
    <div className={className}>{children}</div>
  ),
  IonLabel: ({ children, className }: any) => (
    <div className={className}>{children}</div>
  ),
  IonNote: ({ children, className }: any) => (
    <div className={className}>{children}</div>
  ),
  IonList: ({ children }: any) => <div>{children}</div>,
  IonText: ({ children, className, ...p }: any) => (
    <span className={className} data-testid={p['data-testid']}>
      {children}
    </span>
  ),
  IonSpinner: () => <span data-testid="spinner" />,
  useIonToast: () => [vi.fn(), vi.fn()],
}));

vi.mock('ionicons/icons', () => ({
  alertCircle: 'alert-circle',
  addOutline: 'add-outline',
  businessOutline: 'business-outline',
}));

import { ConnectedBanksSettings } from './ConnectedBanksSettings';
import type { PlaidItem } from '@my-eb-app/shared/schemas/plaid';

function buildItem(overrides: Partial<PlaidItem> = {}): PlaidItem {
  return {
    id: 'item-uuid',
    plaidItemId: 'plaid-item-id',
    institutionId: null,
    institutionName: 'Chase',
    institutionLogo: null,
    status: 'active',
    createdAt: new Date('2026-03-12').toISOString(),
    updatedAt: new Date('2026-03-12').toISOString(),
    accounts: [
      {
        id: 'account-uuid',
        plaidAccountId: 'plaid-account-id',
        name: 'Chase Checking',
        officialName: null,
        type: 'depository',
        subtype: 'checking',
        mask: '1234',
        budgetAccountId: null,
        lastFetchedBalance: null,
        lastFetchedAt: null,
      },
    ],
    ...overrides,
  } as PlaidItem;
}

describe('ConnectedBanksSettings — per-row reauth affordance', () => {
  beforeEach(() => {
    mockStartReauth.mockReset();
    mockRequest.mockReset();
    mockFetchWithAuth.mockReset();
    mockFetchWithAuth.mockImplementation(async () => ({ ok: true }));
  });

  it('shows a Reconnect button for items in requires_update', () => {
    render(
      <ConnectedBanksSettings
        items={[buildItem({ status: 'requires_update' })]}
        loading={false}
        refresh={vi.fn()}
        onConnect={vi.fn()}
        connectLoading={false}
      />,
    );
    const reconnectButtons = screen.getAllByText('Reconnect');
    expect(reconnectButtons.length).toBeGreaterThan(0);
  });

  it('shows a Reconnect button for items in disabled (permission revoked at bank)', () => {
    // Before this fix, a disabled bank had only the trash icon as a control,
    // which meant a permission-revoked user had to disconnect and re-add the
    // bank from scratch. The Plaid update-mode flow can recover this state.
    render(
      <ConnectedBanksSettings
        items={[buildItem({ status: 'disabled' })]}
        loading={false}
        refresh={vi.fn()}
        onConnect={vi.fn()}
        connectLoading={false}
      />,
    );
    const reconnectButtons = screen.getAllByText('Reconnect');
    expect(reconnectButtons.length).toBeGreaterThan(0);
  });

  it('does not show a Reconnect button on healthy active rows', () => {
    render(
      <ConnectedBanksSettings
        items={[buildItem({ status: 'active' })]}
        loading={false}
        refresh={vi.fn()}
        onConnect={vi.fn()}
        connectLoading={false}
      />,
    );
    expect(screen.queryByText('Reconnect')).toBeNull();
  });

  it('starts the reauth flow when the Reconnect button is tapped on a disabled row', () => {
    render(
      <ConnectedBanksSettings
        items={[buildItem({ status: 'disabled' })]}
        loading={false}
        refresh={vi.fn()}
        onConnect={vi.fn()}
        connectLoading={false}
      />,
    );
    const reconnect = screen.getAllByText('Reconnect')[0];
    fireEvent.click(reconnect.closest('button') ?? reconnect);
    expect(mockStartReauth).toHaveBeenCalledTimes(1);
  });

  it('routes the disconnect through useApiRequest with awaitSSEConfirmation and sseRequiresBudget=false (LOW 1)', async () => {
    // Pre-fix the disconnect handler used raw fetchWithAuth -- bypassing
    // SSE confirmation, optimistic rollback, and the standard error toast.
    // After the refactor, the handler funnels through `useApiRequest`. This
    // test pins the call shape so a future refactor cannot accidentally
    // drop the SSE-confirmation flag for a non-budget mutation.
    const refresh = vi.fn();
    render(
      <ConnectedBanksSettings
        items={[buildItem({ status: 'active' })]}
        loading={false}
        refresh={refresh}
        onConnect={vi.fn()}
        connectLoading={false}
      />,
    );

    // Open the disconnect confirm dialog via the trash icon (mocked into a
    // plain button), then click the Disconnect action inside the dialog.
    const disconnectIcons = screen.getAllByRole('button', {
      name: /Disconnect Chase/i,
    });
    fireEvent.click(disconnectIcons[0]);
    const disconnectButton = await screen.findByText('Disconnect');
    fireEvent.click(disconnectButton.closest('button') ?? disconnectButton);

    expect(mockRequest).toHaveBeenCalledTimes(1);
    const callArgs = mockRequest.mock.calls[0];
    const apiFn = callArgs[0] as (opts: {
      correlationId?: string;
    }) => Promise<unknown>;
    const opts = callArgs[1] as Record<string, unknown>;
    expect(opts.context).toBe('disconnect bank');
    expect(opts.awaitSSEConfirmation).toBe(true);
    expect(opts.sseRequiresBudget).toBe(false);
    expect(typeof opts.successMessage).toBe('string');
    expect(opts.successMessage).toContain('Chase');

    // Calling the supplied function should hit DELETE /api/plaid/items/...
    // with the correlationId from the hook, so the request flows through
    // the standard fetchWithAuth path.
    await apiFn({ correlationId: 'test-corr-id' });
    expect(mockFetchWithAuth).toHaveBeenCalledTimes(1);
    const fetchArgs = mockFetchWithAuth.mock.calls[0];
    expect(fetchArgs[0]).toBe('/api/plaid/items/item-uuid');
    expect((fetchArgs[1] as { method: string }).method).toBe('DELETE');
    expect((fetchArgs[1] as { correlationId: string }).correlationId).toBe(
      'test-corr-id',
    );
  });

  it('surfaces a thrown error when the API responds non-OK (LOW 1)', async () => {
    // The wrapper function should throw so useApiRequest's standard error
    // toast fires. We assert the throw at the wrapper boundary; the toast
    // itself is the responsibility of useApiRequest and is exercised by
    // its own unit tests.
    mockFetchWithAuth.mockImplementationOnce(async () => ({ ok: false }));
    const refresh = vi.fn();
    render(
      <ConnectedBanksSettings
        items={[buildItem({ status: 'active' })]}
        loading={false}
        refresh={refresh}
        onConnect={vi.fn()}
        connectLoading={false}
      />,
    );

    const disconnectIcons = screen.getAllByRole('button', {
      name: /Disconnect Chase/i,
    });
    fireEvent.click(disconnectIcons[0]);
    const disconnectButton = await screen.findByText('Disconnect');
    fireEvent.click(disconnectButton.closest('button') ?? disconnectButton);

    const callArgs = mockRequest.mock.calls[0];
    const apiFn = callArgs[0] as (opts: {
      correlationId?: string;
    }) => Promise<unknown>;
    await expect(apiFn({ correlationId: 'corr-id' })).rejects.toThrow(
      /Failed to disconnect bank/i,
    );
  });
});

describe('ConnectedBanksSettings — paused after a lapsed subscription', () => {
  // A failed payment pauses the connections rather than removing them. The
  // card used to be hidden outright, leaving a lapsed subscriber with live
  // bank connections they could neither see nor disconnect.
  it('explains that the banks are paused and nothing was deleted', () => {
    render(
      <ConnectedBanksSettings
        items={[buildItem({ status: 'active' })]}
        loading={false}
        refresh={vi.fn()}
        onConnect={vi.fn()}
        connectLoading={false}
        paused
      />,
    );

    expect(screen.getByText(/these banks are paused/i)).toBeInTheDocument();
    expect(screen.getByText(/Nothing has been deleted/i)).toBeInTheDocument();
  });

  it('still offers disconnect while paused', () => {
    render(
      <ConnectedBanksSettings
        items={[buildItem({ status: 'active' })]}
        loading={false}
        refresh={vi.fn()}
        onConnect={vi.fn()}
        connectLoading={false}
        paused
      />,
    );

    expect(
      screen.getByRole('button', { name: /^Disconnect / }),
    ).toBeInTheDocument();
  });

  it('shows no paused note for a subscriber in good standing', () => {
    render(
      <ConnectedBanksSettings
        items={[buildItem({ status: 'active' })]}
        loading={false}
        refresh={vi.fn()}
        onConnect={vi.fn()}
        connectLoading={false}
      />,
    );

    expect(
      screen.queryByText(/these banks are paused/i),
    ).not.toBeInTheDocument();
  });
});

describe('ConnectedBanksSettings: empty state', () => {
  it('renders the shared empty state with the connect action, disabled while connecting', () => {
    const onConnect = vi.fn();
    const { unmount } = render(
      <ConnectedBanksSettings
        items={[]}
        loading={false}
        refresh={vi.fn()}
        onConnect={onConnect}
        connectLoading={false}
      />,
    );
    const empty = screen.getByTestId('banks-empty');
    expect(empty).toHaveTextContent('No banks connected');
    fireEvent.click(screen.getByText('Connect your first bank'));
    expect(onConnect).toHaveBeenCalledOnce();
    unmount();

    render(
      <ConnectedBanksSettings
        items={[]}
        loading={false}
        refresh={vi.fn()}
        onConnect={onConnect}
        connectLoading
      />,
    );
    expect(screen.getByText('Connect your first bank')).toBeDisabled();
  });
});
