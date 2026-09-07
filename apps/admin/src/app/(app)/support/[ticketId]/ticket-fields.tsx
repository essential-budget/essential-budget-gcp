'use client';

import { useState } from 'react';
import type { PatchTicket, StaffTicket } from '@my-eb-app/admin-shared';
import {
  SUPPORT_CATEGORIES,
  SUPPORT_CATEGORY_LABELS,
  SUPPORT_SUBJECT_MAX,
  TICKET_STATUSES,
  type SupportCategory,
  type TicketStatus,
} from '@my-eb-app/shared/schemas/support';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { patchTicket } from '@/lib/support-api';
import { LabelledSelect } from '../labelled-select';
import { InlineRefusal } from '../refusal-panel';
import { SUPPORT_STRINGS, type Refusal } from '../strings';

/**
 * The three staff-editable ticket fields (milestone R10): status, category
 * and subject.
 *
 * ONLY WHAT CHANGED IS SENT. `PATCH /tickets/:id` writes an event per field
 * it receives and overwrites every field it receives, so sending the whole
 * ticket on every edit would silently undo a colleague's change made a
 * second earlier and log three events for one. `ticketPatch` is therefore
 * the component's centre: it answers the fields that actually differ, and
 * `null` when none do, which is also what disables Save. An empty patch is
 * refused before it can be built, and `PatchTicketSchema` refuses `{}` on
 * both sides of the wire besides.
 *
 * THE DRAFT IS DERIVED FROM THE TICKET, NOT SYNCHRONISED WITH IT, AND IT IS
 * DERIVED PER FIELD. It carries the ticket it was taken from; each of the
 * three fields independently takes the server's value when the server's
 * value has MOVED since the draft was taken (a colleague's edit, or this
 * operator's own save landing), and otherwise keeps what the operator typed.
 * The comparison is on the field values, never on the ticket object's
 * identity: `applyPostedMessage` rebuilds that object on every sent reply and
 * a public reply also moves the status to `pending`, so both an identity
 * check and a whole-ticket value check discarded a half-typed subject the
 * moment the operator sent a message, with nothing on screen to say so
 * (branch review). No effect writes state, which is what
 * `react-hooks/set-state-in-effect` refuses and what makes a save's answer
 * land without a render loop.
 */

/** The editable fields as the operator currently has them. */
interface TicketDraft {
  /** The ticket this draft was taken from: the per-field baseline. */
  source: StaffTicket;
  status: TicketStatus;
  category: SupportCategory;
  subject: string;
}

const STATUS_OPTIONS: ReadonlyArray<{ value: TicketStatus; label: string }> =
  TICKET_STATUSES.map((status) => ({
    value: status,
    label: SUPPORT_STRINGS.ticketStatus[status],
  }));

const CATEGORY_OPTIONS: ReadonlyArray<{
  value: SupportCategory;
  label: string;
}> = SUPPORT_CATEGORIES.map((category) => ({
  value: category,
  label: SUPPORT_CATEGORY_LABELS[category],
}));

/** A draft holding exactly what the ticket says. */
function draftOf(ticket: StaffTicket): TicketDraft {
  return {
    source: ticket,
    status: ticket.status,
    category: ticket.category,
    subject: ticket.subject,
  };
}

/**
 * The fields that differ, or null when none do. The subject is compared
 * TRIMMED, because the backend trims it too, so trailing whitespace is not
 * an edit - but a subject the operator has emptied IS a difference, and it
 * is sent as such so the data layer's own `PatchTicketSchema` parse refuses
 * it before the request leaves the browser rather than the field silently
 * doing nothing.
 */
export function ticketPatch(
  ticket: StaffTicket,
  draft: TicketDraft,
): PatchTicket | null {
  const patch: PatchTicket = {};
  if (draft.status !== ticket.status) patch.status = draft.status;
  if (draft.category !== ticket.category) patch.category = draft.category;
  if (draft.subject.trim() !== ticket.subject) {
    patch.subject = draft.subject.trim();
  }
  return Object.keys(patch).length === 0 ? null : patch;
}

export function TicketFields({
  ticket,
  onPatched,
}: {
  ticket: StaffTicket;
  onPatched: (ticket: StaffTicket) => void;
}) {
  const [draft, setDraft] = useState<TicketDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [failure, setFailure] = useState<Refusal | null>(null);

  // Derived per FIELD, not per ticket. A field takes the server's value only
  // when the server's value has MOVED since this draft was taken (a
  // colleague's edit, or this operator's own save landing); otherwise it
  // keeps what the operator typed.
  //
  // Comparing the ticket OBJECT's identity, as this once did, threw the whole
  // draft away on every sent reply, because `applyPostedMessage` rebuilds
  // that object each time. Comparing the whole ticket BY VALUE would still
  // have thrown it away, because a public reply moves the status to
  // `pending`. Both lost a half-typed subject the moment the operator sent a
  // message, with nothing on screen to say so (branch review).
  const current: TicketDraft =
    draft === null
      ? draftOf(ticket)
      : {
          source: ticket,
          status:
            draft.source.status === ticket.status
              ? draft.status
              : ticket.status,
          category:
            draft.source.category === ticket.category
              ? draft.category
              : ticket.category,
          subject:
            draft.source.subject === ticket.subject
              ? draft.subject
              : ticket.subject,
        };
  const patch = ticketPatch(ticket, current);

  /** One edit. The "saved" note belongs to the save it followed, not to what
   *  the operator has typed since. */
  const edit = (change: Partial<Omit<TicketDraft, 'source'>>) => {
    setDraft({ ...current, ...change });
    setSaved(false);
  };

  const save = async () => {
    if (patch === null) return;
    setSaving(true);
    setFailure(null);
    setSaved(false);
    const result = await patchTicket(ticket.id, patch);
    setSaving(false);
    if (!result.ok) {
      setFailure(result.refusal);
      return;
    }
    setSaved(true);
    onPatched(result.data.ticket);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>{SUPPORT_STRINGS.fields.title}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <LabelledSelect
            label={SUPPORT_STRINGS.fields.status}
            value={current.status}
            options={STATUS_OPTIONS}
            disabled={saving}
            onChange={(status) => edit({ status })}
          />
          <LabelledSelect
            label={SUPPORT_STRINGS.fields.category}
            value={current.category}
            options={CATEGORY_OPTIONS}
            disabled={saving}
            onChange={(category) => edit({ category })}
          />
        </div>

        <Label htmlFor="ticket-subject">{SUPPORT_STRINGS.fields.subject}</Label>
        <Input
          id="ticket-subject"
          value={current.subject}
          maxLength={SUPPORT_SUBJECT_MAX}
          // Locked while the save is in flight: text typed during the round
          // trip would be rebased away when the answer lands.
          disabled={saving}
          onChange={(changed) => edit({ subject: changed.target.value })}
        />

        {failure !== null && <InlineRefusal refusal={failure} />}
        {saved && (
          <p className="text-sm text-muted-foreground">
            {SUPPORT_STRINGS.fields.saved}
          </p>
        )}

        <Button
          className="self-start"
          variant="outline"
          disabled={saving || patch === null}
          onClick={() => void save()}
        >
          {saving ? SUPPORT_STRINGS.fields.saving : SUPPORT_STRINGS.fields.save}
        </Button>
      </CardContent>
    </Card>
  );
}
