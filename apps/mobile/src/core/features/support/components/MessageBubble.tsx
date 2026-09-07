import React from 'react';
import type {
  SupportAttachment,
  SupportMessage,
} from '@my-eb-app/shared/schemas/support';
import {
  formatTimeAgo,
  parseTimestamp,
} from '@/core/features/notifications/utils/notificationPresentation';
import AttachmentImage from './AttachmentImage';
import { SUPPORT_STRINGS } from '../supportStrings';
import './MessageBubble.scss';

/**
 * One message in a support thread (support modal A2, R10).
 *
 * The author is named by role, never by a staff member's identity: the user
 * side of the contract carries `authorRole` only, and the thread reads "You"
 * or "Support". The relative time is the app's one "time ago" helper, so a
 * support thread and a notification row cannot word the same age differently.
 * Screenshots bound to this message render through `AttachmentImage` (the
 * bytes need the bearer token, S7).
 */
interface MessageBubbleProps {
  message: SupportMessage;
  /** The attachments bound to THIS message (the page filters them). */
  attachments: SupportAttachment[];
}

const MessageBubble: React.FC<MessageBubbleProps> = ({
  message,
  attachments,
}) => {
  const bySupport = message.authorRole === 'staff';
  const { thread } = SUPPORT_STRINGS;

  return (
    <li
      className={`support-message ${bySupport ? 'is-staff' : 'is-user'}`}
      data-testid="support-message"
      data-author={message.authorRole}
    >
      <div className="support-message__header">
        <span className="support-message__author">
          {bySupport ? thread.staff : thread.you}
        </span>
        <span className="support-message__time">
          {formatTimeAgo(parseTimestamp(message.createdAt))}
        </span>
      </div>
      <p className="support-message__body">{message.body}</p>
      {attachments.length > 0 && (
        <div className="support-message__attachments">
          {attachments.map((attachment) => (
            <AttachmentImage
              key={attachment.id}
              ticketId={message.ticketId}
              attachmentId={attachment.id}
            />
          ))}
        </div>
      )}
    </li>
  );
};

export default MessageBubble;
