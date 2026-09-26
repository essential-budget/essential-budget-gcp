/**
 * MessageBubble (support modal A2, R10).
 *
 * What is pinned: the author is named by ROLE from the string table (the
 * contract carries no staff identity and the bubble must never invent one),
 * the body renders verbatim, the age uses the app's one "time ago" helper,
 * and only the attachments the page handed this message render - each
 * through `AttachmentImage`, with the message's own ticket id.
 */
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type {
  SupportAttachment,
  SupportMessage,
} from '@my-eb-app/shared/schemas/support';

vi.mock('./AttachmentImage', () => ({
  default: ({
    ticketId,
    attachmentId,
  }: {
    ticketId: string;
    attachmentId: string;
  }) => (
    <div
      data-testid="attachment"
      data-ticket={ticketId}
      data-attachment={attachmentId}
    />
  ),
}));

import MessageBubble from './MessageBubble';
import { SUPPORT_STRINGS } from '../supportStrings';

const TICKET_ID = '3b7a4b2e-1f6d-4c8a-9f2b-5d6e7a8b9c01';

function buildMessage(overrides: Partial<SupportMessage> = {}): SupportMessage {
  return {
    id: 'm-1',
    ticketId: TICKET_ID,
    authorRole: 'user',
    body: 'The chart is blank after I add a flow.',
    createdAt: new Date(Date.now() - 60_000).toISOString(),
    ...overrides,
  } as SupportMessage;
}

function buildAttachment(id: string): SupportAttachment {
  return {
    id,
    ticketId: TICKET_ID,
    messageId: 'm-1',
    mime: 'image/png',
    sizeBytes: 1234,
    createdAt: new Date().toISOString(),
  };
}

describe('MessageBubble', () => {
  it('names the user side "You" and renders the body', () => {
    render(<MessageBubble message={buildMessage()} attachments={[]} />);
    const bubble = screen.getByTestId('support-message');
    expect(bubble).toHaveAttribute('data-author', 'user');
    expect(bubble).toHaveTextContent(SUPPORT_STRINGS.thread.you);
    expect(bubble).toHaveTextContent('The chart is blank after I add a flow.');
  });

  it('names the staff side "Support", never a person', () => {
    render(
      <MessageBubble
        message={buildMessage({ authorRole: 'staff', body: 'Fixed in 1.9.2.' })}
        attachments={[]}
      />,
    );
    const bubble = screen.getByTestId('support-message');
    expect(bubble).toHaveAttribute('data-author', 'staff');
    expect(bubble).toHaveTextContent(SUPPORT_STRINGS.thread.staff);
    expect(bubble).not.toHaveTextContent(SUPPORT_STRINGS.thread.you);
  });

  it('renders the age through the shared "time ago" helper', () => {
    render(<MessageBubble message={buildMessage()} attachments={[]} />);
    expect(screen.getByTestId('support-message')).toHaveTextContent(/ago/);
  });

  it('renders one AttachmentImage per attachment, with the message ticket id', () => {
    render(
      <MessageBubble
        message={buildMessage()}
        attachments={[buildAttachment('a-1'), buildAttachment('a-2')]}
      />,
    );
    const images = screen.getAllByTestId('attachment');
    expect(images).toHaveLength(2);
    expect(images[0]).toHaveAttribute('data-ticket', TICKET_ID);
    expect(images.map((el) => el.getAttribute('data-attachment'))).toEqual([
      'a-1',
      'a-2',
    ]);
  });

  it('renders no attachment area for a message that carries none', () => {
    render(<MessageBubble message={buildMessage()} attachments={[]} />);
    expect(screen.queryByTestId('attachment')).toBeNull();
  });

  it('marks the author on the bubble, the hook its alignment and accent key on (R016)', () => {
    const { unmount } = render(
      <MessageBubble message={buildMessage()} attachments={[]} />,
    );
    expect(screen.getByTestId('support-message')).toHaveClass('is-user');
    unmount();
    render(
      <MessageBubble
        message={buildMessage({ authorRole: 'staff' })}
        attachments={[]}
      />,
    );
    const staff = screen.getByTestId('support-message');
    expect(staff).toHaveClass('is-staff');
    expect(staff).not.toHaveClass('is-user');
  });
});
