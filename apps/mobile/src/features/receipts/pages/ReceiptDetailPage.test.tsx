/**
 * ReceiptDetailPage: the full-page host for the shared ReceiptReviewContent.
 * Covers the loaded-gated Save action (delegating to the content's imperative
 * save()), the success path, both save-failure message branches surfaced as a
 * toast, and Back navigation.
 */

import React from 'react';
import { it, expect, vi, beforeEach } from 'vitest';
import {
  render,
  screen,
  waitFor,
  act,
  fireEvent,
} from '@testing-library/react';

const { mockGoBack, mockSetConfig, mockSave, locationState } = vi.hoisted(
  () => ({
    mockGoBack: vi.fn(),
    mockSetConfig: vi.fn(),
    mockSave: vi.fn(),
    locationState: { search: '' },
  }),
);

vi.mock('react-router', () => ({
  useParams: () => ({ budgetId: 'b1', receiptId: 'r1' }),
  useLocation: () => ({ search: locationState.search }),
}));
vi.mock('@/core/hooks/useNavigation', () => ({
  useNavigation: () => ({ goBack: mockGoBack }),
}));
vi.mock('@/core/components/AppHeader/AppHeaderContext', () => ({
  useSetAppHeaderConfig: () => mockSetConfig,
}));
vi.mock('@/core/components/EBToolbar', () => ({
  EBToolbar: ({ leftContent, rightItems }: any) => (
    <div>
      {leftContent}
      {(rightItems ?? []).map((it: any) => (
        <button
          key={it.id}
          data-testid={it.testId}
          disabled={it.disabled}
          onClick={it.onClick}
        >
          {it.label}
        </button>
      ))}
    </div>
  ),
}));
vi.mock('@/core/components/IconButton', () => ({
  IconButton: ({ ariaLabel, onClick }: any) => (
    <button aria-label={ariaLabel} onClick={onClick} />
  ),
}));
vi.mock('@ionic/react', () => ({
  IonPage: ({ children }: any) => <div>{children}</div>,
  IonContent: ({ children }: any) => <div>{children}</div>,
  IonToast: ({ isOpen, message, onDidDismiss }: any) =>
    isOpen ? (
      <div data-testid="save-error-toast" onClick={onDidDismiss}>
        {message}
      </div>
    ) : null,
}));
vi.mock('ionicons/icons', () => ({
  checkmarkOutline: 'checkmark',
  chevronBackOutline: 'chevron-back',
}));
vi.mock('../components/ReceiptAssociation', () => ({
  default: ({ budgetId, receiptId, targetEvent }: any) => (
    <div data-testid="receipt-association-stub">
      {budgetId}:{receiptId}
      {targetEvent ? `:${targetEvent.schId}:${targetEvent.pos}` : ':no-target'}
    </div>
  ),
}));
vi.mock('../components/ReceiptReviewContent', () => ({
  default: React.forwardRef(
    ({ onLoadedChange, onDone }: any, ref: React.Ref<unknown>) => {
      React.useImperativeHandle(ref, () => ({ save: mockSave }));
      React.useEffect(() => {
        onLoadedChange?.(true);
      }, [onLoadedChange]);
      return (
        <div data-testid="review-content" onClick={onDone}>
          content
        </div>
      );
    },
  ),
}));

import ReceiptDetailPage from './ReceiptDetailPage';

beforeEach(() => {
  mockGoBack.mockReset();
  mockSetConfig.mockReset();
  mockSave.mockReset().mockResolvedValue(undefined);
  locationState.search = '';
});

it('shows a Save action once loaded, saves successfully, and Back navigates', async () => {
  render(<ReceiptDetailPage />);
  expect(mockSetConfig).toHaveBeenCalledWith(
    expect.objectContaining({ featureName: 'Receipts' }),
  );
  const save = await screen.findByTestId('receipt-detail-save');
  await act(async () => {
    fireEvent.click(save);
  });
  expect(mockSave).toHaveBeenCalled();
  expect(screen.queryByTestId('save-error-toast')).toBeNull();

  fireEvent.click(screen.getByLabelText('Back to receipts'));
  expect(mockGoBack).toHaveBeenCalled();
});

it('surfaces an Error save failure as a toast with its message', async () => {
  mockSave.mockRejectedValue(new Error('Server said no'));
  render(<ReceiptDetailPage />);
  const save = await screen.findByTestId('receipt-detail-save');
  await act(async () => {
    fireEvent.click(save);
  });
  const toast = await screen.findByTestId('save-error-toast');
  expect(toast.textContent).toContain('Server said no');
  // Dismissing clears the error.
  fireEvent.click(toast);
  await waitFor(() =>
    expect(screen.queryByTestId('save-error-toast')).toBeNull(),
  );
});

it('surfaces a non-Error save failure with a generic message', async () => {
  mockSave.mockRejectedValue('unexpected');
  render(<ReceiptDetailPage />);
  const save = await screen.findByTestId('receipt-detail-save');
  await act(async () => {
    fireEvent.click(save);
  });
  await waitFor(() =>
    expect(screen.getByTestId('save-error-toast').textContent).toContain(
      'Could not save the receipt',
    ),
  );
});

it('forwards a parsed event target from the URL to the association (slice 8)', () => {
  locationState.search = '?evSch=s-1&evPos=2';
  render(<ReceiptDetailPage />);
  expect(screen.getByTestId('receipt-association-stub').textContent).toBe(
    'b1:r1:s-1:2',
  );
});

it('passes no target when the URL has no event params', () => {
  locationState.search = '';
  render(<ReceiptDetailPage />);
  expect(screen.getByTestId('receipt-association-stub').textContent).toBe(
    'b1:r1:no-target',
  );
});

it('ignores a malformed event position in the URL', () => {
  locationState.search = '?evSch=s-1&evPos=not-a-number';
  render(<ReceiptDetailPage />);
  expect(screen.getByTestId('receipt-association-stub').textContent).toBe(
    'b1:r1:no-target',
  );
});
