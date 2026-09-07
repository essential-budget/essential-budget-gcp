/**
 * One attachment (R7, S8). The fake sits at the TRANSPORT
 * (`@/lib/proxy-client`), not at `support-api`, so every case below runs the
 * real path building and the real refusal mapping.
 *
 * Three things are load-bearing and each has cost a product a bug:
 *  - the bytes come through `proxyFetchBlob`, never an `<img src="/proxy/">`;
 *  - the object URL is REVOKED, or the tab leaks it for as long as it lives;
 *  - a refusal renders the placeholder ONCE and never retries.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

const { proxyFetch, proxyFetchBlob } = vi.hoisted(() => ({
  proxyFetch: vi.fn(),
  proxyFetchBlob: vi.fn(),
}));
vi.mock('@/lib/proxy-client', () => ({ proxyFetch, proxyFetchBlob }));

import { AttachmentImage } from './attachment-image';
import { SUPPORT_STRINGS } from '../strings';

const TICKET = '11111111-1111-4111-8111-111111111111';
const ATTACHMENT = '22222222-2222-4222-8222-222222222222';
const OTHER_ATTACHMENT = '33333333-3333-4333-8333-333333333333';

// jsdom implements neither half of the object-URL API, and both halves are
// exactly what this component is here to get right, so they are spies rather
// than a shim: the test asserts on the calls.
const createObjectURL = vi.fn(() => 'blob:test-url');
const revokeObjectURL = vi.fn();

const PATH = `api/admin/support/tickets/${TICKET}/attachments/${ATTACHMENT}`;

describe('AttachmentImage', () => {
  beforeEach(() => {
    proxyFetchBlob.mockReset();
    createObjectURL.mockClear();
    revokeObjectURL.mockClear();
    URL.createObjectURL =
      createObjectURL as unknown as typeof URL.createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;
  });

  it('fetches the bytes through the proxy and shows them as an object URL', async () => {
    const blob = new Blob(['bytes'], { type: 'image/png' });
    proxyFetchBlob.mockResolvedValue({ status: 200, blob });
    render(<AttachmentImage ticketId={TICKET} attachmentId={ATTACHMENT} />);

    // Until the bytes land, a placeholder holds the space.
    expect(
      screen.getByLabelText(SUPPORT_STRINGS.thread.attachmentPending),
    ).toBeInTheDocument();

    const image = await screen.findByRole('img', {
      name: SUPPORT_STRINGS.thread.attachmentAlt,
    });
    expect(image).toHaveAttribute('src', 'blob:test-url');
    // The bytes travelled through the proxy, on the ticket's own path.
    expect(proxyFetchBlob).toHaveBeenCalledTimes(1);
    expect(proxyFetchBlob).toHaveBeenCalledWith(PATH);
    expect(createObjectURL).toHaveBeenCalledWith(blob);
  });

  it('revokes the object URL on unmount', async () => {
    proxyFetchBlob.mockResolvedValue({
      status: 200,
      blob: new Blob(['bytes'], { type: 'image/png' }),
    });
    const { unmount } = render(
      <AttachmentImage ticketId={TICKET} attachmentId={ATTACHMENT} />,
    );
    await screen.findByRole('img', {
      name: SUPPORT_STRINGS.thread.attachmentAlt,
    });

    expect(revokeObjectURL).not.toHaveBeenCalled();
    unmount();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:test-url');
  });

  it('revokes the old URL and reads again when the attachment changes', async () => {
    proxyFetchBlob.mockResolvedValue({
      status: 200,
      blob: new Blob(['bytes'], { type: 'image/png' }),
    });
    const { rerender } = render(
      <AttachmentImage ticketId={TICKET} attachmentId={ATTACHMENT} />,
    );
    await screen.findByRole('img', {
      name: SUPPORT_STRINGS.thread.attachmentAlt,
    });

    createObjectURL.mockReturnValueOnce('blob:second-url');
    rerender(
      <AttachmentImage ticketId={TICKET} attachmentId={OTHER_ATTACHMENT} />,
    );
    // The old picture is derived away, not left on screen under a new id.
    expect(
      screen.getByLabelText(SUPPORT_STRINGS.thread.attachmentPending),
    ).toBeInTheDocument();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:test-url');

    await waitFor(() =>
      expect(
        screen.getByRole('img', {
          name: SUPPORT_STRINGS.thread.attachmentAlt,
        }),
      ).toHaveAttribute('src', 'blob:second-url'),
    );
    expect(proxyFetchBlob).toHaveBeenNthCalledWith(
      2,
      `api/admin/support/tickets/${TICKET}/attachments/${OTHER_ATTACHMENT}`,
    );
  });

  it('renders the placeholder once on a refusal, and never retries', async () => {
    proxyFetchBlob.mockResolvedValue({ status: 404, blob: null });
    render(<AttachmentImage ticketId={TICKET} attachmentId={ATTACHMENT} />);

    expect(
      await screen.findByText(SUPPORT_STRINGS.thread.attachmentUnavailable),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('img', {
        name: SUPPORT_STRINGS.thread.attachmentAlt,
      }),
    ).not.toBeInTheDocument();
    expect(createObjectURL).not.toHaveBeenCalled();

    // A thread of broken images must not hammer the backend: one request,
    // and the placeholder stays put.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(proxyFetchBlob).toHaveBeenCalledTimes(1);
    expect(
      screen.getByText(SUPPORT_STRINGS.thread.attachmentUnavailable),
    ).toBeInTheDocument();
  });

  it('creates no object URL for a read that was abandoned before it answered', async () => {
    // The leak this component exists to prevent: the cleanup has already run
    // and read `created === null`, so a URL minted AFTER it is one nothing
    // will ever revoke - it lives as long as the tab does.
    let deliver: (value: { status: number; blob: Blob }) => void = () => {};
    proxyFetchBlob.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          deliver = resolve;
        }),
    );
    const { unmount } = render(
      <AttachmentImage ticketId={TICKET} attachmentId={ATTACHMENT} />,
    );
    expect(
      screen.getByLabelText(SUPPORT_STRINGS.thread.attachmentPending),
    ).toBeInTheDocument();

    unmount();
    deliver({
      status: 200,
      blob: new Blob(['late'], { type: 'image/png' }),
    });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(createObjectURL).not.toHaveBeenCalled();
    expect(revokeObjectURL).not.toHaveBeenCalled();
  });

  it('drops a late answer to a superseded read instead of blanking the new picture', async () => {
    let deliver: (value: { status: number; blob: Blob }) => void = () => {};
    proxyFetchBlob.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          deliver = resolve;
        }),
    );
    const { rerender } = render(
      <AttachmentImage ticketId={TICKET} attachmentId={ATTACHMENT} />,
    );

    proxyFetchBlob.mockResolvedValueOnce({
      status: 200,
      blob: new Blob(['second'], { type: 'image/png' }),
    });
    createObjectURL.mockReturnValueOnce('blob:second-url');
    rerender(
      <AttachmentImage ticketId={TICKET} attachmentId={OTHER_ATTACHMENT} />,
    );
    const image = await screen.findByRole('img', {
      name: SUPPORT_STRINGS.thread.attachmentAlt,
    });
    expect(image).toHaveAttribute('src', 'blob:second-url');

    // The first read answers now, for an attachment nobody is showing.
    deliver({
      status: 200,
      blob: new Blob(['first'], { type: 'image/png' }),
    });
    await new Promise((resolve) => setTimeout(resolve, 0));

    // No second URL was minted, so none was leaked...
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    // ...and the picture in front of the operator was not derived away by a
    // state write stamped with an attachment they are no longer looking at.
    expect(
      screen.getByRole('img', { name: SUPPORT_STRINGS.thread.attachmentAlt }),
    ).toHaveAttribute('src', 'blob:second-url');
    expect(
      screen.queryByLabelText(SUPPORT_STRINGS.thread.attachmentPending),
    ).not.toBeInTheDocument();
  });

  it('treats a fetch that never left the browser the same way', async () => {
    proxyFetchBlob.mockRejectedValue(new Error('offline'));
    render(<AttachmentImage ticketId={TICKET} attachmentId={ATTACHMENT} />);

    expect(
      await screen.findByText(SUPPORT_STRINGS.thread.attachmentUnavailable),
    ).toBeInTheDocument();
    expect(proxyFetchBlob).toHaveBeenCalledTimes(1);
  });
});
