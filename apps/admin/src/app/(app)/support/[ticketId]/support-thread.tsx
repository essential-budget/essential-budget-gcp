'use client';

import { useEffect, useMemo, useState } from 'react';
import type {
  StaffAttachment,
  StaffMessageResponse,
  StaffThread,
  StaffThreadMessage,
  StaffTicket,
  TicketEvent,
} from '@my-eb-app/admin-shared';
import {
  SUPPORT_CATEGORY_LABELS,
  SupportCategorySchema,
  TicketStatusSchema,
} from '@my-eb-app/shared/schemas/support';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { getTicket } from '@/lib/support-api';
import { formatMoment } from '../format';
import { RefusalPanel } from '../refusal-panel';
import { SUPPORT_STRINGS, type Refusal } from '../strings';
import { AttachmentImage } from './attachment-image';
import { ContextCapsule } from './context-capsule';
import { ReplyComposer, useMacroLibrary } from './reply-composer';
import { TicketFields } from './ticket-fields';

/**
 * One ticket, whole (milestone R6, R7): the header, the context capsule, the
 * conversation with its attachments, and the ticket's history.
 *
 * ONE REQUEST BUILDS THE WHOLE VIEW (S6). `GET /tickets/:id` returns the
 * ticket with its capsule, every message (internal notes included), every
 * attachment row and every event, so this screen reads once. A second call
 * to fetch the capsule or the events would double the cost of opening a
 * ticket for data already in hand - and the route writes a
 * `viewed_by_staff` event, so a second read is also a second footprint on
 * the ticket's own history.
 *
 * AN INTERNAL NOTE IS NOT A REPLY, AND MUST NOT LOOK LIKE ONE. Every message
 * carries its audience; a note is marked in words and framed differently, so
 * an operator scanning the thread cannot mistake a colleague's aside for
 * something the customer has already read. That mistake does not break the
 * screen, it changes what the next reply says - which is why the marker is
 * asserted rather than left to styling.
 *
 * THE READ PATH IS THE MODULE'S: one effect over a stamped reading, exactly
 * as the queue does it. The stamp advances on Retry, so a refusal is derived
 * away rather than cleared from an effect, and a late answer to a superseded
 * read neither writes nor shows.
 *
 * A WRITE IS APPLIED FROM ITS OWN ANSWER, NEVER BY RE-READING (R8, R10). A
 * sent message and a patched ticket both come back in full, so the thread
 * folds the response into the state it already holds: no second
 * `GET /tickets/:id`, and no window in which the screen disagrees with the
 * write that just succeeded. Both folds refuse to write into a reading
 * nobody is on any more, for the same reason the read path does - the
 * operator may have navigated to another ticket while the write was in
 * flight, and a fold that ignored the stamp would splice one ticket's reply
 * into another ticket's conversation.
 */

/** The thread, stamped with the reading that fetched it. */
interface ThreadState {
  reading: string;
  thread: StaffThread;
}

/** A refusal, stamped the same way and for the same reason. */
interface ThreadFailure {
  reading: string;
  refusal: Refusal;
}

/**
 * What a `status_changed`, `category_changed` or `subject_changed` event
 * actually changed, in the words the rest of the desk uses. Exported because
 * it is a rule: the wire carries enum members (`pending`, `feature_request`)
 * that must never reach a screen, and the queue already names them.
 *
 * Every other kind answers null - `message_added` carries a message id and
 * `viewed_by_staff` carries nothing, neither of which is worth a line.
 */
export function formatEventChange(event: TicketEvent): string | null {
  const data = event.data;
  if (data === null) return null;
  const from = data.from;
  const to = data.to;
  if (typeof from !== 'string' || typeof to !== 'string') return null;

  const asWords = (value: string): string => {
    if (event.kind === 'status_changed') {
      const status = TicketStatusSchema.safeParse(value);
      return status.success ? SUPPORT_STRINGS.ticketStatus[status.data] : value;
    }
    if (event.kind === 'category_changed') {
      const category = SupportCategorySchema.safeParse(value);
      return category.success ? SUPPORT_CATEGORY_LABELS[category.data] : value;
    }
    return value;
  };

  return `${asWords(from)} ${SUPPORT_STRINGS.thread.changeArrow} ${asWords(to)}`;
}

/**
 * The attachments of each message. A row on this ticket always names the
 * message it was bound to (one statement sets `ticket_id` and `message_id`
 * together), so an unbound row is not part of the conversation and belongs
 * to no bubble.
 */
export function attachmentsByMessage(
  attachments: ReadonlyArray<StaffAttachment>,
): Map<string, StaffAttachment[]> {
  const byMessage = new Map<string, StaffAttachment[]>();
  for (const attachment of attachments) {
    if (attachment.messageId === null) continue;
    const list = byMessage.get(attachment.messageId) ?? [];
    list.push(attachment);
    byMessage.set(attachment.messageId, list);
  }
  return byMessage;
}

/** One row of the ticket header: a label and its value. */
function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right font-medium">{value}</span>
    </div>
  );
}

function TicketHeader({ ticket }: { ticket: StaffThread['ticket'] }) {
  return (
    // The status and the category are ALSO on the field editor below, as its
    // current values; the marker keeps a test able to say which of the two it
    // is reading.
    <Card data-testid="ticket-header">
      <CardHeader>
        <CardTitle>{ticket.subject}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="secondary">
            {SUPPORT_STRINGS.ticketStatus[ticket.status]}
          </Badge>
          <Badge variant="outline">
            {SUPPORT_CATEGORY_LABELS[ticket.category]}
          </Badge>
        </div>
        <Fact label={SUPPORT_STRINGS.thread.owner} value={ticket.userEmail} />
        <Fact
          label={SUPPORT_STRINGS.thread.opened}
          value={formatMoment(ticket.createdAt)}
        />
        <Fact
          label={SUPPORT_STRINGS.thread.updated}
          value={formatMoment(ticket.updatedAt)}
        />
        {ticket.firstResponseAt !== null && (
          <Fact
            label={SUPPORT_STRINGS.thread.firstResponse}
            value={formatMoment(ticket.firstResponseAt)}
          />
        )}
        {ticket.solvedAt !== null && (
          <Fact
            label={SUPPORT_STRINGS.thread.solved}
            value={formatMoment(ticket.solvedAt)}
          />
        )}
        {ticket.closedAt !== null && (
          <Fact
            label={SUPPORT_STRINGS.thread.closed}
            value={formatMoment(ticket.closedAt)}
          />
        )}
      </CardContent>
    </Card>
  );
}

function ThreadMessage({
  message,
  attachments,
}: {
  message: StaffThreadMessage;
  attachments: StaffAttachment[];
}) {
  const isInternal = message.visibility === 'internal';
  return (
    <li
      data-testid="thread-message"
      data-visibility={message.visibility}
      className={
        isInternal
          ? 'rounded-md border border-dashed border-amber-500/60 bg-amber-500/5 p-3'
          : 'rounded-md border p-3'
      }
    >
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium">
          {message.authorRole === 'staff'
            ? SUPPORT_STRINGS.thread.fromStaff
            : SUPPORT_STRINGS.thread.fromCustomer}
        </span>
        {isInternal && (
          <Badge variant="outline">{SUPPORT_STRINGS.thread.internal}</Badge>
        )}
        <span className="text-muted-foreground">
          {formatMoment(message.createdAt)}
        </span>
      </div>
      <p className="mt-2 whitespace-pre-wrap text-sm">{message.body}</p>
      {attachments.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2">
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
}

function Conversation({ thread }: { thread: StaffThread }) {
  const byMessage = useMemo(
    () => attachmentsByMessage(thread.attachments),
    [thread.attachments],
  );
  return (
    <Card>
      <CardHeader>
        <CardTitle>{SUPPORT_STRINGS.thread.conversation}</CardTitle>
      </CardHeader>
      <CardContent>
        {thread.messages.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {SUPPORT_STRINGS.state.empty}
          </p>
        ) : (
          <ol className="flex flex-col gap-3">
            {thread.messages.map((message) => (
              <ThreadMessage
                key={message.id}
                message={message}
                attachments={byMessage.get(message.id) ?? []}
              />
            ))}
          </ol>
        )}
      </CardContent>
    </Card>
  );
}

function History({ events }: { events: TicketEvent[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{SUPPORT_STRINGS.thread.history}</CardTitle>
      </CardHeader>
      <CardContent>
        {events.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {SUPPORT_STRINGS.state.empty}
          </p>
        ) : (
          <ol className="flex flex-col gap-2">
            {events.map((event) => {
              const change = formatEventChange(event);
              return (
                <li
                  key={event.id}
                  data-testid="thread-event"
                  className="flex flex-wrap justify-between gap-2 text-sm"
                >
                  <span>
                    {SUPPORT_STRINGS.eventKind[event.kind]}
                    {change !== null && (
                      <span className="text-muted-foreground"> {change}</span>
                    )}
                  </span>
                  <span className="text-muted-foreground">
                    {formatMoment(event.createdAt)}
                  </span>
                </li>
              );
            })}
          </ol>
        )}
      </CardContent>
    </Card>
  );
}

/** The placeholder, so the page has its shape before the ticket arrives. */
function ThreadLoading() {
  return (
    <Card>
      <CardContent
        className="flex flex-col gap-3"
        aria-label={SUPPORT_STRINGS.state.loading}
        aria-busy="true"
      >
        <Skeleton className="h-6 w-1/2" />
        <Skeleton className="h-5 w-full" />
        <Skeleton className="h-5 w-2/3" />
      </CardContent>
    </Card>
  );
}

/**
 * The thread after a staff message lands: the message appended in order and
 * the ticket's status as the backend reported it (a public reply moves an
 * `open` ticket to `pending`; an internal note moves nothing). An answer
 * belonging to another reading is dropped whole.
 */
export function applyPostedMessage(
  current: ThreadState | null,
  reading: string,
  response: StaffMessageResponse,
): ThreadState | null {
  if (current === null || current.reading !== reading) return current;
  return {
    reading,
    thread: {
      ...current.thread,
      ticket: { ...current.thread.ticket, status: response.status },
      messages: [...current.thread.messages, response.message],
    },
  };
}

/** The thread after a field edit: the ticket the PATCH answered with. */
export function applyPatchedTicket(
  current: ThreadState | null,
  reading: string,
  ticket: StaffTicket,
): ThreadState | null {
  if (current === null || current.reading !== reading) return current;
  return { reading, thread: { ...current.thread, ticket } };
}

export function SupportThread({ ticketId }: { ticketId: string }) {
  /** Advances once per read start, so no two readings share a stamp. */
  const [generation, setGeneration] = useState(0);
  const [loaded, setLoaded] = useState<ThreadState | null>(null);
  const [failure, setFailure] = useState<ThreadFailure | null>(null);

  const reading = `${ticketId}|${generation}`;

  useEffect(() => {
    let live = true;
    void getTicket(ticketId).then((result) => {
      if (!live) return;
      if (!result.ok) {
        setFailure({ reading, refusal: result.refusal });
        return;
      }
      setLoaded({ reading, thread: result.data });
    });
    return () => {
      live = false;
    };
  }, [reading, ticketId]);

  // Started on mount too, so it is in flight WHILE `GET /tickets/:id` is
  // (AGENTS.md rule 9). It has no data dependency on the ticket - the
  // category filter is client-side - so mounting the composer only after the
  // thread resolved turned one wall-clock into two round trips.
  //
  // Deliberately registered AFTER the ticket's effect: both requests leave in
  // the same commit either way, but the ticket read is the primary one and
  // going first keeps it the first call the tests' mock sees.
  const library = useMacroLibrary();

  const thread = loaded !== null && loaded.reading === reading ? loaded : null;
  const refusal =
    failure !== null && failure.reading === reading ? failure.refusal : null;
  // Neither a thread nor a refusal for this reading means one is on its way.
  const loading = thread === null && refusal === null;

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold">
        {thread?.thread.ticket.subject ?? SUPPORT_STRINGS.module.threadTitle}
      </h1>
      {refusal !== null && (
        <RefusalPanel
          refusal={refusal}
          onRetry={() => setGeneration((count) => count + 1)}
        />
      )}
      {loading && <ThreadLoading />}
      {thread !== null && (
        <>
          <TicketHeader ticket={thread.thread.ticket} />
          <TicketFields
            ticket={thread.thread.ticket}
            onPatched={(patched) =>
              setLoaded((current) =>
                applyPatchedTicket(current, reading, patched),
              )
            }
          />
          <ContextCapsule context={thread.thread.ticket.context} />
          <Conversation thread={thread.thread} />
          <ReplyComposer
            ticketId={ticketId}
            category={thread.thread.ticket.category}
            library={library}
            onPosted={(response) =>
              setLoaded((current) =>
                applyPostedMessage(current, reading, response),
              )
            }
          />
          <History events={thread.thread.events} />
        </>
      )}
    </div>
  );
}
