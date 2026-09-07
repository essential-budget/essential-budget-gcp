'use client';

import { useEffect, useRef, useState } from 'react';
import type {
  Macro,
  MessageVisibility,
  StaffMessageResponse,
} from '@my-eb-app/admin-shared';
import type {
  SupportCategory,
  TicketStatus,
} from '@my-eb-app/shared/schemas/support';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Textarea } from '@/components/ui/textarea';
import { listMacros, postMessage } from '@/lib/support-api';

import { LabelledSelect } from '../labelled-select';
import { InlineRefusal } from '../refusal-panel';
import { SUPPORT_STRINGS, type Refusal } from '../strings';

/**
 * Where a staff member writes on a ticket (milestone R8, R9, S5).
 *
 * NEITHER AUDIENCE IS PRESELECTED, and Send stays disabled until one is
 * chosen. This is the slice's most important line: a composer that opens on
 * "public reply" sends an internal aside to the customer the first time an
 * operator types without looking, and nothing on the screen would have asked
 * them to decide. The empty body is the second half of the same guard.
 *
 * A MACRO FILLS THE FIELD; IT NEVER SENDS. Picking one splices its body in
 * at the cursor, because a canned reply is a starting point, not an answer.
 * Focus stays where Base UI leaves it after the select commits, on the
 * trigger. (An earlier comment here claimed the spliced text came back
 * selected for editing; it never did, and the claim is removed rather than
 * implemented, because nothing asked for it.) The picker returns to its
 * unselected label after every pick: its value is an ACTION, not a field,
 * and the textarea is the only state a macro touches.
 *
 * THE LIBRARY IS READ BY THE THREAD AND FILTERED HERE (S4, S6). It arrives as
 * a prop because it has no data dependency on the ticket and must not queue
 * behind `GET /tickets/:id` (see `useMacroLibrary`). The ones offered for
 * this ticket are its own category's plus the global (null-category) ones, so
 * choosing a macro costs no request and changing the ticket's category does
 * not re-read the library.
 *
 * A REFUSAL HERE CARRIES NO RETRY OF ITS OWN. Send is the retry, and a
 * second control beside it would be two buttons doing one thing; the words
 * still come from the module's one mapper (`InlineRefusal`).
 */

/** The unset value of the macro picker: a Base UI select needs one. */
const NO_MACRO = 'none';

/** `body` with `text` spliced in over the selection `[start, end)`. */
export function insertAt(
  body: string,
  start: number,
  end: number,
  text: string,
): string {
  return `${body.slice(0, start)}${text}${body.slice(end)}`;
}

/**
 * The macros offered for a ticket of `category`: the ones scoped to it, plus
 * every global macro (S4 - a null `category` means "for any ticket").
 */
export function macrosFor(
  macros: ReadonlyArray<Macro>,
  category: SupportCategory,
): Macro[] {
  return macros.filter(
    (macro) => macro.category === null || macro.category === category,
  );
}

/** The picker's options: the unselected label first, then what is offered. */
export function macroOptions(
  macros: ReadonlyArray<Macro>,
): Array<{ value: string; label: string }> {
  return [
    { value: NO_MACRO, label: SUPPORT_STRINGS.composer.macroNone },
    ...macros.map((macro) => ({ value: macro.id, label: macro.title })),
  ];
}

/**
 * The macro library as its own read, started by the THREAD rather than by
 * this component (branch review, AGENTS.md rule 9). `listMacros()` takes no
 * argument - the category filter is entirely client-side - so it has no data
 * dependency on `GET /tickets/:id` and must not queue behind it. Mounting the
 * composer only after the thread resolves made two round trips out of one
 * wall-clock.
 *
 * The state is explicit for the same rule: `reading` is not `ready with no
 * macros`. Collapsing them made every ticket paint "No canned reply applies
 * to this ticket yet" before the answer arrived - a factual claim rendered
 * before it was known - and made the test for that sentence pass at t=0
 * whether or not the read ever happened.
 */
export type MacroLibrary =
  | { status: 'reading' }
  | { status: 'ready'; macros: Macro[] }
  | { status: 'failed'; refusal: Refusal };

export function useMacroLibrary(): MacroLibrary {
  const [library, setLibrary] = useState<MacroLibrary>({ status: 'reading' });

  useEffect(() => {
    let live = true;
    void listMacros().then((result) => {
      if (!live) return;
      setLibrary(
        result.ok
          ? { status: 'ready', macros: result.data.macros }
          : { status: 'failed', refusal: result.refusal },
      );
    });
    return () => {
      live = false;
    };
  }, []);

  return library;
}

export function ReplyComposer({
  ticketId,
  category,
  onPosted,
  library,
}: {
  ticketId: string;
  category: SupportCategory;
  onPosted: (response: StaffMessageResponse) => void;
  /** Read by the thread so it does not queue behind `GET /tickets/:id`. */
  library: MacroLibrary;
}) {
  const [body, setBody] = useState('');
  /** Null until the operator chooses. There is no default, and must not be. */
  const [visibility, setVisibility] = useState<MessageVisibility | null>(null);
  const [sending, setSending] = useState(false);
  /** The status the backend reported after the last successful send. */
  const [sentStatus, setSentStatus] = useState<TicketStatus | null>(null);
  const [failure, setFailure] = useState<Refusal | null>(null);
  const fieldRef = useRef<HTMLTextAreaElement>(null);

  const offered =
    library.status === 'ready' ? macrosFor(library.macros, category) : [];

  const pick = (macroId: string) => {
    const macro = offered.find((candidate) => candidate.id === macroId);
    if (macro === undefined) return;
    const field = fieldRef.current;
    // With no field to read (it is always mounted, so this is the defensive
    // half), the macro goes to the end rather than nowhere.
    const start = field === null ? body.length : field.selectionStart;
    const end = field === null ? body.length : field.selectionEnd;
    setBody(insertAt(body, start, end, macro.body));
  };

  const canSend = !sending && visibility !== null && body.trim() !== '';

  const send = async () => {
    if (visibility === null) return;
    setSending(true);
    setFailure(null);
    setSentStatus(null);
    const result = await postMessage(ticketId, {
      body: body.trim(),
      visibility,
    });
    setSending(false);
    if (!result.ok) {
      // The text stays in the field: a refused send must not cost the
      // operator what they wrote.
      setFailure(result.refusal);
      return;
    }
    setBody('');
    // Back to no audience, so the next message chooses its own (S5).
    setVisibility(null);
    setSentStatus(result.data.status);
    onPosted(result.data);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>{SUPPORT_STRINGS.composer.title}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {library.status === 'failed' && (
            <InlineRefusal refusal={library.refusal} />
          )}
          {/* `reading` is its own branch: saying the library is empty before
              the answer arrives states something not yet known. */}
          {library.status === 'reading' && (
            <span className="text-sm text-muted-foreground">
              {SUPPORT_STRINGS.composer.macroReading}
            </span>
          )}
          {library.status === 'ready' &&
            (offered.length === 0 ? (
              <span className="text-sm text-muted-foreground">
                {SUPPORT_STRINGS.composer.macroEmpty}
              </span>
            ) : (
              // Held at the unselected value on purpose: picking a macro is
              // an action on the textarea, not a value this control
              // remembers, so its label reads the same after every pick.
              <LabelledSelect
                label={SUPPORT_STRINGS.composer.macro}
                value={NO_MACRO}
                options={macroOptions(offered)}
                onChange={pick}
              />
            ))}
        </div>

        <Label htmlFor="reply-body">{SUPPORT_STRINGS.composer.body}</Label>
        <Textarea
          id="reply-body"
          ref={fieldRef}
          rows={6}
          value={body}
          placeholder={SUPPORT_STRINGS.composer.bodyPlaceholder}
          onChange={(changed) => setBody(changed.target.value)}
        />

        <RadioGroup
          aria-label={SUPPORT_STRINGS.composer.visibility}
          value={visibility}
          onValueChange={(next) => setVisibility(next as MessageVisibility)}
          className="flex flex-row gap-4"
        >
          {/* Each word is a real label bound to its radio by id, rather than
              plain text beside it. This is the one control in the module
              where a mis-click sends an internal note to a customer, and the
              16px dot alone was the wrong hit target for that. */}
          <span className="flex items-center gap-2 text-sm">
            <RadioGroupItem
              id="reply-visibility-public"
              value="public"
              aria-label={SUPPORT_STRINGS.composer.public}
            />
            <Label htmlFor="reply-visibility-public" className="font-normal">
              {SUPPORT_STRINGS.composer.public}
            </Label>
          </span>
          <span className="flex items-center gap-2 text-sm">
            <RadioGroupItem
              id="reply-visibility-internal"
              value="internal"
              aria-label={SUPPORT_STRINGS.composer.internal}
            />
            <Label htmlFor="reply-visibility-internal" className="font-normal">
              {SUPPORT_STRINGS.composer.internal}
            </Label>
          </span>
        </RadioGroup>
        {visibility === null && (
          <p className="text-sm text-muted-foreground">
            {SUPPORT_STRINGS.composer.visibilityHint}
          </p>
        )}

        {failure !== null && <InlineRefusal refusal={failure} />}
        {sentStatus !== null && (
          <p className="text-sm text-muted-foreground">
            {SUPPORT_STRINGS.composer.sent}{' '}
            {SUPPORT_STRINGS.ticketStatus[sentStatus]}
          </p>
        )}

        <Button
          className="self-start"
          disabled={!canSend}
          onClick={() => void send()}
        >
          {sending
            ? SUPPORT_STRINGS.composer.sending
            : SUPPORT_STRINGS.composer.send}
        </Button>
      </CardContent>
    </Card>
  );
}
