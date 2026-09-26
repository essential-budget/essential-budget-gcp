import React, { useCallback, useMemo, useState } from 'react';
import {
  IonButton,
  IonContent,
  IonItem,
  IonList,
  IonNote,
  IonPage,
  IonTextarea,
} from '@ionic/react';
import { Redirect, useParams } from 'react-router-dom';
import { chevronBackOutline } from 'ionicons/icons';
import {
  SUPPORT_MESSAGE_MAX,
  type CreateMessage,
  type SupportAttachment,
} from '@my-eb-app/shared/schemas/support';
import AppHeader from '@/core/components/AppHeader/AppHeader';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import { EBToolbar } from '@/core/components/EBToolbar';
import FieldLabel from '@/core/components/FieldLabel';
import { IconButton } from '@/core/components/IconButton';
import { useApiRequest } from '@/core/hooks/useApiRequest';
import { useAppToast } from '@/core/hooks/useAppToast';
import { useNavigation } from '@/core/hooks/useNavigation';
import { ROUTES, supportTicketPath } from '@/core/features/app/Routes';
import MessageBubble from '../components/MessageBubble';
import TicketStatusChip from '../components/TicketStatusChip';
import SupportAttachmentPicker from '../SupportAttachmentPicker';
import { useSupportAttachments } from '../hooks/useSupportAttachments';
import { useSupportTicket } from '../hooks/useSupportTicket';
import { useSupportModal } from '../SupportModalContext';
import { supportApiService } from '../services/SupportApiService';
import { SUPPORT_STRINGS } from '../supportStrings';
import './SupportTicketPage.scss';

/**
 * `/user/support/:ticketId`: one conversation (support modal A2, R10 / S6 /
 * S7 / S11).
 *
 * One `GET /tickets/:id` on mount through `useSupportTicket`; a reply's 201
 * body is applied to that same loaded thread (`applyReply`) instead of a
 * refetch or a second copy, so the page has exactly one source of truth for
 * the conversation.
 *
 * Closed-ness is the SERVER's answer, not a guess: the loaded status closes
 * the composer, and a reply the server refuses with `409 TICKET_CLOSED`
 * (someone closed the ticket while this page was open) switches to the same
 * notice rather than losing the user's words to a generic error.
 *
 * A 404 is a state, not a crash: the thread the notification pointed at may
 * belong to another account or be gone, and the page offers the way back to
 * the list.
 *
 * LAYOUT (R016, bug batch L12). The app header carries only the feature
 * name: the ticket's subject is a wrapping heading in the content (as a
 * header subtitle it was clipped to one line and styled as a budget chip),
 * and the back control sits in the page's own toolbar under the header
 * (`additionalToolbar`, the slot the setup pages use for their segment bar),
 * because the header is not for navigation. The status is plain text, and
 * the reply is an `eb-form` field with a `FieldLabel` in an inset list (the
 * app's textarea pattern, as in the error log's note), with no separator
 * rule above it.
 */
const SupportTicketPage: React.FC = () => {
  const { ticketId } = useParams<{ ticketId: string }>();
  const { status, thread, error, reload, applyReply } =
    useSupportTicket(ticketId);
  const { navigate, goBack } = useNavigation();
  const { request } = useApiRequest();
  const { present } = useAppToast();
  const support = useSupportModal();
  const attachments = useSupportAttachments();
  const { attachmentIds, isUploading, reset: resetAttachments } = attachments;

  const [reply, setReply] = useState('');
  const [isSending, setIsSending] = useState(false);
  /** A 409 seen on this page: the loaded ticket does not know it yet. */
  const [closedLive, setClosedLive] = useState(false);

  const messages = thread?.messages ?? [];
  const lastAuthorRole = messages[messages.length - 1]?.authorRole;
  const isClosed = closedLive || thread?.ticket.status === 'closed';

  /** The attachments of one message; unbound rows belong to no bubble. */
  const attachmentsByMessage = useMemo(() => {
    const byMessage = new Map<string, SupportAttachment[]>();
    for (const attachment of thread?.attachments ?? []) {
      if (!attachment.messageId) continue;
      const list = byMessage.get(attachment.messageId) ?? [];
      list.push(attachment);
      byMessage.set(attachment.messageId, list);
    }
    return byMessage;
  }, [thread]);

  const trimmedReply = reply.trim();
  const canSend = trimmedReply.length > 0 && !isUploading && !isSending;

  const handleSend = useCallback(async () => {
    if (!canSend) return;
    const body: CreateMessage = {
      body: trimmedReply,
      ...(attachmentIds.length > 0 ? { attachmentIds } : {}),
    };
    setIsSending(true);
    const result = await request(
      (opts) => supportApiService.addMessage(ticketId, body, opts),
      {
        context: 'send support reply',
        onSettled: () => setIsSending(false),
      },
    );
    // A false result is offline or a thrown failure: the hook toasted it.
    if (!result.ok) return;
    const outcome = result.data;
    if (outcome.ok) {
      applyReply(outcome.response);
      setReply('');
      resetAttachments();
      return;
    }
    if (outcome.reason === 'closed') {
      // The notice IS the message: no toast on top of it (R10).
      setClosedLive(true);
      return;
    }
    present({ message: outcome.error.message, color: 'danger' });
  }, [
    canSend,
    trimmedReply,
    attachmentIds,
    ticketId,
    request,
    applyReply,
    resetAttachments,
    present,
  ]);

  const startNewMessage = useCallback(() => {
    support?.open({
      onCreated: (created) => navigate(supportTicketPath(created.ticket.id)),
    });
  }, [support, navigate]);

  const pageToolbar = (
    <EBToolbar
      testId="support-thread-toolbar"
      disableOverflow
      leftContent={
        <IconButton
          ionIcon={chevronBackOutline}
          ariaLabel={SUPPORT_STRINGS.thread.back}
          testId="support-thread-back"
          onClick={goBack}
        />
      }
    />
  );

  // Same as the list (R12): a 403 is not a retryable load failure.
  if (error?.isGateOff) return <Redirect to={ROUTES.HOME} />;
  return (
    <IonPage>
      <AppHeader
        featureName={SUPPORT_STRINGS.featureName}
        additionalToolbar={pageToolbar}
      />
      <IonContent className="support-thread">
        {status === 'loading' && <DelayedSpinner delay={0} inline />}

        {status === 'error' && error?.isNotFound && (
          <div
            className="support-thread__state"
            data-testid="support-thread-missing"
          >
            <IonNote color="medium">{SUPPORT_STRINGS.thread.notFound}</IonNote>
            <IonButton
              size="small"
              fill="outline"
              data-testid="support-thread-back-to-list"
              onClick={() => navigate(ROUTES.USER_SUPPORT)}
            >
              {SUPPORT_STRINGS.thread.backToList}
            </IonButton>
          </div>
        )}

        {status === 'error' && !error?.isNotFound && (
          <div
            className="support-thread__state"
            data-testid="support-thread-error"
          >
            <IonNote color="danger">{SUPPORT_STRINGS.list.loadFailed}</IonNote>
            <IonButton
              size="small"
              fill="outline"
              data-testid="support-thread-retry"
              onClick={() => void reload()}
            >
              {SUPPORT_STRINGS.list.retry}
            </IonButton>
          </div>
        )}

        {status === 'ready' && thread && (
          <>
            <div className="support-thread__heading">
              <h2
                className="support-thread__subject"
                data-testid="support-thread-subject"
              >
                {thread.ticket.subject}
              </h2>
              <TicketStatusChip
                status={closedLive ? 'closed' : thread.ticket.status}
                lastAuthorRole={lastAuthorRole}
              />
            </div>

            <ul className="support-thread__messages">
              {messages.map((message) => (
                <MessageBubble
                  key={message.id}
                  message={message}
                  attachments={attachmentsByMessage.get(message.id) ?? []}
                />
              ))}
            </ul>

            {isClosed ? (
              <div
                className="support-thread__closed"
                data-testid="support-thread-closed"
              >
                <IonNote color="medium">
                  {SUPPORT_STRINGS.thread.closedNotice}
                </IonNote>
                {support && (
                  <IonButton
                    size="small"
                    data-testid="support-thread-new-message"
                    onClick={startNewMessage}
                  >
                    {SUPPORT_STRINGS.thread.startNewMessage}
                  </IonButton>
                )}
              </div>
            ) : (
              <div className="support-thread__composer">
                <IonList inset className="eb-form support-thread__reply">
                  <IonItem lines="none">
                    <div className="support-thread__field">
                      <FieldLabel
                        label={SUPPORT_STRINGS.thread.replyLabel}
                        stacked
                      />
                      <IonTextarea
                        className="no-underline"
                        value={reply}
                        onIonInput={(event) =>
                          setReply(event.detail.value ?? '')
                        }
                        aria-label={SUPPORT_STRINGS.thread.replyLabel}
                        placeholder={SUPPORT_STRINGS.thread.composerPlaceholder}
                        maxlength={SUPPORT_MESSAGE_MAX}
                        rows={3}
                        autoGrow
                        counter
                      />
                    </div>
                  </IonItem>
                  <IonItem lines="none">
                    <SupportAttachmentPicker
                      attachments={attachments}
                      disabled={isSending}
                    />
                  </IonItem>
                </IonList>
                <div className="support-thread__actions">
                  <IonButton
                    expand="block"
                    disabled={!canSend}
                    data-testid="support-thread-send"
                    onClick={() => void handleSend()}
                  >
                    {SUPPORT_STRINGS.thread.send}
                  </IonButton>
                </div>
              </div>
            )}
          </>
        )}
      </IonContent>
    </IonPage>
  );
};

export default SupportTicketPage;
