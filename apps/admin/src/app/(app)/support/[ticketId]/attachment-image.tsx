'use client';

import { useEffect, useState } from 'react';
import { fetchAttachment } from '@/lib/support-api';
import { SUPPORT_STRINGS } from '../strings';

/**
 * One screenshot on a ticket (milestone R7, S8).
 *
 * THE BYTES TRAVEL THROUGH THE PROXY. `GET /tickets/:id/attachments/:aid`
 * needs the admin key and the staff identity, which the proxy route attaches
 * server-side; an `<img src="/proxy/...">` works today only because the
 * browser happens to send the session cookie, and breaks the moment the
 * proxy needs a header it will not attach to an image request. So the blob
 * is fetched through the data layer, turned into an object URL, and REVOKED
 * when this component unmounts or its attachment changes - an object URL the
 * document never releases is a leak that lives as long as the tab.
 *
 * A FAILURE IS FINAL, NOT A RETRY LOOP. The effect depends on the two ids
 * alone, so a refusal renders the placeholder once and stops. A thread with
 * three broken images would otherwise hammer the backend for as long as the
 * ticket is open.
 *
 * THE STATE IS STAMPED with the attachment it describes, the way the queue
 * stamps a page: a prop change derives the old picture away instead of
 * clearing it with a synchronous `setState` inside the effect, which is the
 * cascading render `react-hooks/set-state-in-effect` refuses.
 */

interface AttachmentState {
  /** The `ticketId|attachmentId` this outcome belongs to. */
  key: string;
  /** The object URL, or null when the fetch was refused. */
  url: string | null;
}

export function AttachmentImage({
  ticketId,
  attachmentId,
}: {
  ticketId: string;
  attachmentId: string;
}) {
  const [state, setState] = useState<AttachmentState | null>(null);
  const key = `${ticketId}|${attachmentId}`;

  useEffect(() => {
    const reading = `${ticketId}|${attachmentId}`;
    let created: string | null = null;
    let live = true;
    void fetchAttachment(ticketId, attachmentId).then((result) => {
      // A late answer to a superseded read is dropped whole: the stamp hides
      // it, but letting it write would still replace the picture on screen.
      if (!live) return;
      if (!result.ok) {
        setState({ key: reading, url: null });
        return;
      }
      created = URL.createObjectURL(result.data);
      setState({ key: reading, url: created });
    });
    return () => {
      live = false;
      if (created !== null) URL.revokeObjectURL(created);
    };
  }, [ticketId, attachmentId]);

  const shown = state !== null && state.key === key ? state : null;

  if (shown === null) {
    return (
      <div
        className="h-24 w-24 animate-pulse rounded-md bg-muted"
        aria-label={SUPPORT_STRINGS.thread.attachmentPending}
        aria-busy="true"
      />
    );
  }
  if (shown.url === null) {
    return (
      <p className="text-sm text-muted-foreground">
        {SUPPORT_STRINGS.thread.attachmentUnavailable}
      </p>
    );
  }
  return (
    // A blob object URL is not a `next/image` source, and these bytes must
    // come through the proxy rather than from a remote loader, so the rule
    // that would replace this tag cannot apply here.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      className="max-h-64 rounded-md border"
      src={shown.url}
      alt={SUPPORT_STRINGS.thread.attachmentAlt}
    />
  );
}
