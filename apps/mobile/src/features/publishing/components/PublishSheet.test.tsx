/**
 * PublishSheet (plan section 8, D8). Two in-place steps: configure -> publish ->
 * show the link. Verifies: the configure step explains the price-free snapshot;
 * the headline-total opt-in is off by default and only sends `headlineTotal` (in
 * cents) when toggled ON with a valid number; Save calls `onPublish` and the
 * sheet swaps to the result step (Save hidden) showing the public link; Share
 * calls `onShare` with the published artifact; the field resets on reopen.
 *
 * StandardModalLayout + Ionic are mocked to plain DOM so the step logic is what
 * is under test. The real layout does not auto-close on save (the parent keeps it
 * open), which is exactly what the result-step swap relies on.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ isOpen, title, children, onSave, hideSave }: any) =>
    isOpen ? (
      <div>
        <div>{title}</div>
        {children}
        {!hideSave && (
          <button
            onClick={() => void Promise.resolve(onSave?.()).catch(() => {})}
          >
            Save
          </button>
        )}
      </div>
    ) : null,
}));

vi.mock('@/core/components/InfoPopover', () => ({
  default: () => null,
}));

const { mockListOwnPublished } = vi.hoisted(() => ({
  mockListOwnPublished: vi.fn(async () => [] as unknown[]),
}));

vi.mock('../services/PublishingApiService', () => ({
  publishingApiService: { listOwnPublished: mockListOwnPublished },
}));

vi.mock('@ionic/react', () => ({
  IonItem: ({ children }: any) => <div>{children}</div>,
  IonNote: ({ children }: any) => <span>{children}</span>,
  IonText: ({ children }: any) => <span>{children}</span>,
  IonIcon: () => <span />,
  IonButton: ({ children, onClick }: any) => (
    <button onClick={onClick}>{children}</button>
  ),
  IonInput: ({ onIonInput, value, ...rest }: any) => (
    <input
      aria-label={rest['aria-label']}
      readOnly={rest.readonly}
      value={value}
      onChange={(e) => onIonInput?.({ detail: { value: e.target.value } })}
    />
  ),
  IonToggle: ({ checked, onIonChange, children }: any) => (
    <label>
      {children}
      <input
        type="checkbox"
        aria-label="toggle-total"
        checked={checked}
        onChange={(e) =>
          onIonChange?.({ detail: { checked: e.target.checked } })
        }
      />
    </label>
  ),
}));

import PublishSheet from './PublishSheet';

const PUBLISHED = {
  id: 'pub-1',
  slug: 'weekly-abc',
  kind: 'list' as const,
  title: 'Weekly',
  srcListId: 'l1',
  srcRecipeId: null,
  snapshot: { kind: 'list' as const, title: 'Weekly', items: [] },
  cre: new Date(),
  upd: new Date(),
};

function setup(over: Partial<React.ComponentProps<typeof PublishSheet>> = {}) {
  const onPublish = vi.fn(async () => PUBLISHED);
  const onShare = vi.fn();
  const onClose = vi.fn();
  const props = {
    isOpen: true,
    onClose,
    kind: 'list' as const,
    sourceId: 'l1',
    onPublish,
    onShare,
    ...over,
  };
  const utils = render(<PublishSheet {...props} />);
  return { onPublish, onShare, onClose, ...utils };
}

describe('PublishSheet', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListOwnPublished.mockResolvedValue([]);
  });

  it('renders nothing when closed', () => {
    const { container } = setup({ isOpen: false });
    expect(container).toBeEmptyDOMElement();
  });

  it('explains it copies items only, never prices/stores (D8)', () => {
    setup();
    expect(screen.getByText(/never your prices or your stores/i)).toBeTruthy();
  });

  it('publishes with no headline by default, then shows the public link', async () => {
    const { onPublish } = setup();
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(onPublish).toHaveBeenCalledWith({}));
    // Result step: the public link is shown and Save is gone.
    await waitFor(() =>
      expect(
        (screen.getByLabelText('Public link') as HTMLInputElement).value,
      ).toContain('/published/weekly-abc'),
    );
    expect(screen.queryByText('Save')).toBeNull();
  });

  it('sends headlineTotal in cents only when the opt-in is on with a valid number', async () => {
    const { onPublish } = setup();
    fireEvent.click(screen.getByLabelText('toggle-total'));
    fireEvent.change(screen.getByLabelText('Rough total'), {
      target: { value: '12.50' },
    });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() =>
      expect(onPublish).toHaveBeenCalledWith({ headlineTotal: 1250 }),
    );
  });

  it('discloses nothing if the opt-in is on but the amount is blank/invalid', async () => {
    const { onPublish } = setup();
    fireEvent.click(screen.getByLabelText('toggle-total'));
    // leave blank
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(onPublish).toHaveBeenCalledWith({}));
  });

  it('shares the published artifact from the result step', async () => {
    const { onShare } = setup();
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(screen.getByText('Share link')).toBeTruthy());
    fireEvent.click(screen.getByText('Share link'));
    expect(onShare).toHaveBeenCalledWith(PUBLISHED);
  });

  it('detects an existing published snapshot and uses re-publish wording', async () => {
    mockListOwnPublished.mockResolvedValue([
      { ...PUBLISHED, kind: 'recipe', srcListId: null, srcRecipeId: 'r1' },
    ]);
    setup({ kind: 'recipe', sourceId: 'r1' });
    await waitFor(() =>
      expect(screen.getByText(/Re-publish this recipe/i)).toBeTruthy(),
    );
    expect(screen.getByText(/Update published recipe/i)).toBeTruthy();
  });

  it('keeps first-publish wording when the source id matches nothing published', async () => {
    mockListOwnPublished.mockResolvedValue([
      { ...PUBLISHED, srcListId: 'some-other-list' },
    ]);
    setup({ kind: 'list', sourceId: 'l1' });
    await waitFor(() => expect(mockListOwnPublished).toHaveBeenCalled());
    expect(screen.getByText(/never your prices or your stores/i)).toBeTruthy();
    expect(screen.queryByText(/Re-publish/i)).toBeNull();
  });

  it('keeps first-publish wording when detection fails', async () => {
    mockListOwnPublished.mockRejectedValue(new Error('offline'));
    setup();
    await waitFor(() => expect(mockListOwnPublished).toHaveBeenCalled());
    expect(screen.getByText(/never your prices or your stores/i)).toBeTruthy();
    expect(screen.getByText('Publish list')).toBeTruthy();
  });

  it('does not advance to the result step if publishing fails (stays on configure)', async () => {
    const onPublish = vi.fn(() => Promise.reject(new Error('boom')));
    setup({ onPublish });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(onPublish).toHaveBeenCalledOnce());
    // Still on the configure step (Save still present, no link shown).
    expect(screen.getByText('Save')).toBeTruthy();
    expect(screen.queryByLabelText('Public link')).toBeNull();
  });

  it('resets to the configure step when reopened', async () => {
    const { rerender, onPublish } = setup();
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(onPublish).toHaveBeenCalled());
    await waitFor(() =>
      expect(screen.getByLabelText('Public link')).toBeTruthy(),
    );
    rerender(
      <PublishSheet
        isOpen={false}
        onClose={vi.fn()}
        kind="list"
        sourceId="l1"
        onPublish={onPublish}
        onShare={vi.fn()}
      />,
    );
    rerender(
      <PublishSheet
        isOpen
        onClose={vi.fn()}
        kind="list"
        sourceId="l1"
        onPublish={onPublish}
        onShare={vi.fn()}
      />,
    );
    // Back on configure: Save present, no link.
    expect(screen.getByText('Save')).toBeTruthy();
    expect(screen.queryByLabelText('Public link')).toBeNull();
  });
});
