/**
 * SupportAttachmentPicker (support modal A2, R7): renders the hook's drafts
 * with their state, the R13 line and Retry only when the body is usable, a
 * remove control on each, and the Add button while a slot is free.
 */
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

vi.mock('@ionic/react', () => ({
  IonButton: ({ children, onClick, disabled, ...rest }: any) => (
    <button
      onClick={onClick}
      disabled={disabled}
      aria-label={rest['aria-label']}
    >
      {children}
    </button>
  ),
  IonLabel: ({ children }: any) => <span>{children}</span>,
  IonNote: ({ children }: any) => <span>{children}</span>,
  IonSpinner: (props: any) => (
    <span data-testid="spinner" aria-label={props['aria-label']} />
  ),
}));
vi.mock('@/core/components/Icon', () => ({ Icon: () => null }));
vi.mock('./SupportAttachmentPicker.scss', () => ({}));

import SupportAttachmentPicker from './SupportAttachmentPicker';
import type {
  SupportAttachmentDraft,
  UseSupportAttachmentsResult,
} from './hooks/useSupportAttachments';
import { SUPPORT_STRINGS } from './supportStrings';

function draft(over: Partial<SupportAttachmentDraft>): SupportAttachmentDraft {
  return {
    localId: 'a1',
    previewUrl: 'data:image/png;base64,AAAA',
    status: 'ready',
    attachmentId: 'id-1',
    errorMessage: null,
    canRetry: false,
    ...over,
  };
}

function setup(
  over: Partial<UseSupportAttachmentsResult> = {},
  disabled = false,
) {
  const attachments: UseSupportAttachmentsResult = {
    drafts: [],
    canAddMore: true,
    isUploading: false,
    attachmentIds: [],
    pick: vi.fn(async () => {}),
    remove: vi.fn(),
    retry: vi.fn(async () => {}),
    reset: vi.fn(),
    ...over,
  };
  render(
    <SupportAttachmentPicker attachments={attachments} disabled={disabled} />,
  );
  return attachments;
}

describe('SupportAttachmentPicker', () => {
  it('shows the label and the Add button, which opens the picker', () => {
    const attachments = setup();
    expect(
      screen.getByText(SUPPORT_STRINGS.modal.screenshotsLabel),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByText(SUPPORT_STRINGS.modal.addScreenshot));
    expect(attachments.pick).toHaveBeenCalledTimes(1);
    expect(screen.queryAllByTestId('support-attachment')).toHaveLength(0);
  });

  it('hides the Add button when no slot is free (3-max)', () => {
    setup({
      drafts: [
        draft({ localId: 'a' }),
        draft({ localId: 'b' }),
        draft({ localId: 'c' }),
      ],
      canAddMore: false,
    });
    expect(
      screen.queryByText(SUPPORT_STRINGS.modal.addScreenshot),
    ).not.toBeInTheDocument();
    expect(screen.getAllByTestId('support-attachment')).toHaveLength(3);
  });

  it('renders a ready thumbnail with its image and a remove control', () => {
    const attachments = setup({ drafts: [draft({})] });
    const img = screen.getByAltText(SUPPORT_STRINGS.modal.screenshotAlt);
    expect(img).toHaveAttribute('src', 'data:image/png;base64,AAAA');
    expect(screen.queryByTestId('spinner')).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByLabelText(SUPPORT_STRINGS.modal.removeScreenshot),
    );
    expect(attachments.remove).toHaveBeenCalledWith('a1');
  });

  it('shows a spinner (no image yet) while uploading', () => {
    setup({
      drafts: [draft({ status: 'uploading', previewUrl: null })],
      isUploading: true,
    });
    expect(screen.getByTestId('spinner')).toHaveAttribute(
      'aria-label',
      SUPPORT_STRINGS.modal.uploading,
    );
    expect(
      screen.queryByAltText(SUPPORT_STRINGS.modal.screenshotAlt),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId('support-attachment')).toHaveAttribute(
      'data-status',
      'uploading',
    );
  });

  it('shows the R13 line and Retry for a retryable failure, and Retry re-uploads that draft', () => {
    const attachments = setup({
      drafts: [
        draft({
          status: 'error',
          errorMessage: SUPPORT_STRINGS.errors.uploadFailed,
          canRetry: true,
          attachmentId: null,
        }),
      ],
    });
    expect(
      screen.getByText(SUPPORT_STRINGS.errors.uploadFailed),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByText(SUPPORT_STRINGS.modal.retryUpload));
    expect(attachments.retry).toHaveBeenCalledWith('a1');
  });

  it('shows the attachment line with no Retry for a refused image', () => {
    setup({
      drafts: [
        draft({
          status: 'error',
          errorMessage: SUPPORT_STRINGS.errors.attachmentInvalid,
          canRetry: false,
          attachmentId: null,
        }),
      ],
    });
    expect(
      screen.getByText(SUPPORT_STRINGS.errors.attachmentInvalid),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(SUPPORT_STRINGS.modal.retryUpload),
    ).not.toBeInTheDocument();
    expect(
      screen.getByLabelText(SUPPORT_STRINGS.modal.removeScreenshot),
    ).toBeInTheDocument();
  });

  it('disables every control while the form is submitting', () => {
    setup(
      {
        drafts: [
          draft({
            status: 'error',
            errorMessage: SUPPORT_STRINGS.errors.uploadFailed,
            canRetry: true,
          }),
        ],
      },
      true,
    );
    expect(
      screen.getByText(SUPPORT_STRINGS.modal.addScreenshot),
    ).toBeDisabled();
    expect(screen.getByText(SUPPORT_STRINGS.modal.retryUpload)).toBeDisabled();
    expect(
      screen.getByLabelText(SUPPORT_STRINGS.modal.removeScreenshot),
    ).toBeDisabled();
  });
});
