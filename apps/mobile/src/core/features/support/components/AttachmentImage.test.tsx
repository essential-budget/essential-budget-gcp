/**
 * AttachmentImage (support modal A2, R10 / S7; representation decision 5).
 *
 * The wrong implementation this guards against is `<img src="/api/support/
 * tickets/.../attachments/...">`: the endpoint needs the bearer token, so the
 * bytes MUST come through the service (which uses `fetchWithAuth`). What is
 * pinned: the fetch goes through that helper, the blob becomes an object URL,
 * the URL is revoked on unmount and when the attachment changes (no leaked
 * blobs on a long thread), a failed fetch renders the placeholder line once
 * with no retry loop, and a late answer after unmount sets no state.
 */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

const { mockFetchAttachmentBlob } = vi.hoisted(() => ({
  mockFetchAttachmentBlob: vi.fn(),
}));

vi.mock('../services/SupportApiService', () => ({
  supportApiService: { fetchAttachmentBlob: mockFetchAttachmentBlob },
}));

import AttachmentImage from './AttachmentImage';
import { SUPPORT_STRINGS } from '../supportStrings';

const createObjectURL = vi.fn();
const revokeObjectURL = vi.fn();
let nextUrl = 0;

beforeEach(() => {
  vi.clearAllMocks();
  nextUrl = 0;
  createObjectURL.mockImplementation(() => `blob:support-${++nextUrl}`);
  // jsdom implements neither of these.
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: createObjectURL,
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    value: revokeObjectURL,
  });
  mockFetchAttachmentBlob.mockResolvedValue(new Blob(['bytes']));
});

describe('AttachmentImage', () => {
  it('reads the bytes through the authenticated service and shows the object URL', async () => {
    render(<AttachmentImage ticketId="t-1" attachmentId="a-1" />);

    // Before the bytes arrive: a placeholder box, never a bare API path.
    expect(screen.getByTestId('attachment-pending')).toBeInTheDocument();

    const image = await screen.findByTestId('attachment-image');
    expect(mockFetchAttachmentBlob).toHaveBeenCalledWith('t-1', 'a-1');
    expect(image).toHaveAttribute('src', 'blob:support-1');
    expect(image).toHaveAttribute('alt', SUPPORT_STRINGS.thread.attachmentAlt);
  });

  it('revokes the object URL on unmount', async () => {
    const { unmount } = render(
      <AttachmentImage ticketId="t-1" attachmentId="a-1" />,
    );
    await screen.findByTestId('attachment-image');

    unmount();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:support-1');
  });

  it('revokes the old URL and fetches again when the attachment changes', async () => {
    const { rerender } = render(
      <AttachmentImage ticketId="t-1" attachmentId="a-1" />,
    );
    await screen.findByTestId('attachment-image');

    rerender(<AttachmentImage ticketId="t-1" attachmentId="a-2" />);
    await waitFor(() =>
      expect(screen.getByTestId('attachment-image')).toHaveAttribute(
        'src',
        'blob:support-2',
      ),
    );
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:support-1');
    expect(mockFetchAttachmentBlob).toHaveBeenCalledTimes(2);
  });

  it('fetches once for an unchanged attachment across re-renders', async () => {
    const { rerender } = render(
      <AttachmentImage ticketId="t-1" attachmentId="a-1" />,
    );
    await screen.findByTestId('attachment-image');
    rerender(<AttachmentImage ticketId="t-1" attachmentId="a-1" />);
    rerender(<AttachmentImage ticketId="t-1" attachmentId="a-1" />);
    expect(mockFetchAttachmentBlob).toHaveBeenCalledTimes(1);
  });

  it('shows the placeholder line once on a failed fetch, with no retry', async () => {
    mockFetchAttachmentBlob.mockRejectedValue(new Error('gone'));
    render(<AttachmentImage ticketId="t-1" attachmentId="a-1" />);

    expect(
      await screen.findByText(SUPPORT_STRINGS.thread.attachmentUnavailable),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('attachment-image')).toBeNull();
    expect(createObjectURL).not.toHaveBeenCalled();
    expect(mockFetchAttachmentBlob).toHaveBeenCalledTimes(1);
  });

  it('creates no URL and sets no state when the answer lands after unmount', async () => {
    let resolveBlob: (blob: Blob) => void = () => {};
    mockFetchAttachmentBlob.mockReturnValue(
      new Promise<Blob>((resolve) => {
        resolveBlob = resolve;
      }),
    );
    const { unmount } = render(
      <AttachmentImage ticketId="t-1" attachmentId="a-1" />,
    );
    unmount();

    resolveBlob(new Blob(['bytes']));
    await Promise.resolve();
    expect(createObjectURL).not.toHaveBeenCalled();
    expect(revokeObjectURL).not.toHaveBeenCalled();
  });
});
