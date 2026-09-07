'use client';

import { useEffect, useState } from 'react';
import {
  MACRO_TITLE_MAX,
  type CreateMacro,
  type Macro,
  type PatchMacro,
} from '@my-eb-app/admin-shared';
import {
  SUPPORT_CATEGORIES,
  SUPPORT_CATEGORY_LABELS,
  SUPPORT_MESSAGE_MAX,
  type SupportCategory,
} from '@my-eb-app/shared/schemas/support';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import {
  createMacro,
  deleteMacro,
  listMacros,
  patchMacro,
} from '@/lib/support-api';
import { LabelledSelect } from '../labelled-select';
import { InlineRefusal, RefusalPanel } from '../refusal-panel';
import { SUPPORT_STRINGS, type Refusal } from '../strings';

/**
 * The canned-reply library (milestone Amendment 4, R2): the consumer of
 * `POST`, `PATCH` and `DELETE /macros`. Without it those three routes have
 * no caller at all and a macro can only be authored through a SQL client -
 * which is exactly the workflow this milestone set out to replace.
 *
 * ONE READ, THEN THE ANSWERS THEMSELVES. `GET /macros` returns the whole
 * library (S4, S6) and every write comes back with the row it wrote, so a
 * create prepends, a save replaces and a delete removes - all folded into
 * the list already on screen. Re-reading after each write would cost a
 * request per keystroke-sized edit and open a window where the screen
 * disagrees with the write that just succeeded.
 *
 * A DELETE IS ASKED FIRST. A macro is shared team data and there is no undo:
 * the API is not called until the operator has confirmed, which is the whole
 * reason the row has three modes rather than a bare Delete button.
 *
 * ONLY WHAT CHANGED IS SENT, exactly as `ticket-fields.tsx` does it:
 * `macroPatch` answers the fields that actually differ and `null` when none
 * do, which is also what disables Save. Sending all three on every edit
 * would overwrite a colleague's edit made a second earlier.
 *
 * A REFUSAL ON A WRITE CARRIES NO RETRY OF ITS OWN (`InlineRefusal`): the
 * button the operator just pressed IS the retry. Only the initial read, which
 * has no such button, gets a `RefusalPanel`.
 */

/** The category control's value for "no category": a select needs one. */
const GLOBAL = 'global';

type CategoryChoice = SupportCategory | typeof GLOBAL;

const CATEGORY_OPTIONS: ReadonlyArray<{
  value: CategoryChoice;
  label: string;
}> = [
  { value: GLOBAL, label: SUPPORT_STRINGS.macros.global },
  ...SUPPORT_CATEGORIES.map((category) => ({
    value: category,
    label: SUPPORT_CATEGORY_LABELS[category],
  })),
];

/** The three editable fields as the operator currently has them. */
export interface MacroDraft {
  category: CategoryChoice;
  title: string;
  body: string;
}

const EMPTY_DRAFT: MacroDraft = { category: GLOBAL, title: '', body: '' };

/** The wire value of a category choice: `null` is a global macro (S4). */
export function categoryOf(choice: CategoryChoice): SupportCategory | null {
  return choice === GLOBAL ? null : choice;
}

/** The control's value for a macro's category, the other way round. */
export function choiceOf(category: SupportCategory | null): CategoryChoice {
  return category === null ? GLOBAL : category;
}

/** A draft holding exactly what a macro says. */
export function draftOf(macro: Macro): MacroDraft {
  return {
    category: choiceOf(macro.category),
    title: macro.title,
    body: macro.body,
  };
}

/**
 * The body of a create. The fields are trimmed here because the schema trims
 * them anyway, so what is sent is what the row will hold.
 */
export function createBody(draft: MacroDraft): CreateMacro {
  return {
    category: categoryOf(draft.category),
    title: draft.title.trim(),
    body: draft.body.trim(),
  };
}

/**
 * The fields that differ, or null when none do. Values are compared TRIMMED
 * because the stored ones already are, so trailing whitespace is not an
 * edit; an emptied field IS a difference and is sent as one, so the data
 * layer's own `PatchMacroSchema` parse refuses it before the request leaves
 * the browser rather than Save silently doing nothing.
 */
export function macroPatch(macro: Macro, draft: MacroDraft): PatchMacro | null {
  const patch: PatchMacro = {};
  const category = categoryOf(draft.category);
  if (category !== macro.category) patch.category = category;
  if (draft.title.trim() !== macro.title) patch.title = draft.title.trim();
  if (draft.body.trim() !== macro.body) patch.body = draft.body.trim();
  return Object.keys(patch).length === 0 ? null : patch;
}

/**
 * The three fields, on the create form and inside a row alike - one
 * implementation, so the two cannot disagree about the bounds or about what
 * "no category" is called. `idPrefix` keeps each instance's labels bound to
 * its own controls when both are on screen.
 */
function MacroFields({
  idPrefix,
  draft,
  onChange,
}: {
  idPrefix: string;
  draft: MacroDraft;
  onChange: (draft: MacroDraft) => void;
}) {
  return (
    <>
      <LabelledSelect
        label={SUPPORT_STRINGS.macros.category}
        value={draft.category}
        options={CATEGORY_OPTIONS}
        onChange={(category) => onChange({ ...draft, category })}
      />
      <Label htmlFor={`${idPrefix}-title`}>
        {SUPPORT_STRINGS.macros.title}
      </Label>
      <Input
        id={`${idPrefix}-title`}
        value={draft.title}
        maxLength={MACRO_TITLE_MAX}
        onChange={(changed) =>
          onChange({ ...draft, title: changed.target.value })
        }
      />
      <Label htmlFor={`${idPrefix}-body`}>{SUPPORT_STRINGS.macros.body}</Label>
      <Textarea
        id={`${idPrefix}-body`}
        rows={5}
        value={draft.body}
        maxLength={SUPPORT_MESSAGE_MAX}
        placeholder={SUPPORT_STRINGS.macros.bodyPlaceholder}
        onChange={(changed) =>
          onChange({ ...draft, body: changed.target.value })
        }
      />
    </>
  );
}

/**
 * The create form. `POST /macros` answers the row it wrote, so the new macro
 * is handed straight up rather than re-read, and the form empties for the
 * next one.
 */
function MacroCreator({ onCreated }: { onCreated: (macro: Macro) => void }) {
  const [draft, setDraft] = useState<MacroDraft>(EMPTY_DRAFT);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Refusal | null>(null);

  const create = async () => {
    setBusy(true);
    setFailure(null);
    const result = await createMacro(createBody(draft));
    setBusy(false);
    if (!result.ok) {
      // What the operator typed stays in the form: a refused create must
      // not cost them the text they wrote.
      setFailure(result.refusal);
      return;
    }
    setDraft(EMPTY_DRAFT);
    onCreated(result.data);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>{SUPPORT_STRINGS.macros.add}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <MacroFields idPrefix="macro-new" draft={draft} onChange={setDraft} />
        {failure !== null && <InlineRefusal refusal={failure} />}
        <Button
          className="self-start"
          disabled={busy}
          onClick={() => void create()}
        >
          {busy
            ? SUPPORT_STRINGS.macros.creating
            : SUPPORT_STRINGS.macros.create}
        </Button>
      </CardContent>
    </Card>
  );
}

/** One macro: what it says, and the two things that can be done to it. */
function MacroRow({
  macro,
  onPatched,
  onRemoved,
}: {
  macro: Macro;
  onPatched: (macro: Macro) => void;
  onRemoved: (macroId: string) => void;
}) {
  /** Non-null while the row is being edited; the editor closes on a save. */
  const [draft, setDraft] = useState<MacroDraft | null>(null);
  /** True once Delete was pressed and before the answer to it. */
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Refusal | null>(null);

  const patch = draft === null ? null : macroPatch(macro, draft);

  const save = async () => {
    if (patch === null) return;
    setBusy(true);
    setFailure(null);
    const result = await patchMacro(macro.id, patch);
    setBusy(false);
    if (!result.ok) {
      setFailure(result.refusal);
      return;
    }
    setDraft(null);
    onPatched(result.data);
  };

  /** Reached only from the confirmation: nothing else calls `DELETE`. */
  const remove = async () => {
    setBusy(true);
    setFailure(null);
    const result = await deleteMacro(macro.id);
    setBusy(false);
    if (!result.ok) {
      setFailure(result.refusal);
      return;
    }
    setConfirming(false);
    onRemoved(macro.id);
  };

  return (
    <Card>
      <CardContent className="flex flex-col gap-3">
        <span className="flex flex-wrap items-center gap-2">
          <Badge variant="secondary">
            {macro.category === null
              ? SUPPORT_STRINGS.macros.global
              : SUPPORT_CATEGORY_LABELS[macro.category]}
          </Badge>
          <span className="font-medium">{macro.title}</span>
        </span>

        {draft === null ? (
          <p className="whitespace-pre-wrap text-sm text-muted-foreground">
            {macro.body}
          </p>
        ) : (
          <MacroFields
            idPrefix={`macro-${macro.id}`}
            draft={draft}
            onChange={setDraft}
          />
        )}

        {failure !== null && <InlineRefusal refusal={failure} />}

        {confirming && (
          <p role="alert" className="text-sm">
            {SUPPORT_STRINGS.macros.confirmRemove}
          </p>
        )}

        <span className="flex flex-wrap items-center gap-2">
          {draft !== null && (
            <>
              <Button
                variant="outline"
                size="sm"
                disabled={busy || patch === null}
                onClick={() => void save()}
              >
                {busy
                  ? SUPPORT_STRINGS.macros.saving
                  : SUPPORT_STRINGS.macros.save}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setDraft(null)}>
                {SUPPORT_STRINGS.macros.cancel}
              </Button>
            </>
          )}
          {draft === null && !confirming && (
            <>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setDraft(draftOf(macro))}
              >
                {SUPPORT_STRINGS.macros.edit}
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setConfirming(true)}
              >
                {SUPPORT_STRINGS.macros.remove}
              </Button>
            </>
          )}
          {confirming && (
            <>
              <Button
                variant="destructive"
                size="sm"
                disabled={busy}
                onClick={() => void remove()}
              >
                {busy
                  ? SUPPORT_STRINGS.macros.removing
                  : SUPPORT_STRINGS.macros.removeConfirmed}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setConfirming(false)}
              >
                {SUPPORT_STRINGS.macros.cancel}
              </Button>
            </>
          )}
        </span>
      </CardContent>
    </Card>
  );
}

/** The library while it is being read, so the screen has its shape first. */
function LibraryLoading() {
  return (
    <Card>
      <CardContent
        className="flex flex-col gap-3"
        aria-label={SUPPORT_STRINGS.state.loading}
        aria-busy="true"
      >
        <Skeleton className="h-5 w-full" />
        <Skeleton className="h-5 w-2/3" />
      </CardContent>
    </Card>
  );
}

/** The list, stamped with the reading it belongs to (the queue's rule). */
interface Library {
  reading: number;
  macros: Macro[];
}

interface LibraryFailure {
  reading: number;
  refusal: Refusal;
}

export function MacroManager() {
  /** Advances once per read, so a retry's stamp is never an earlier one. */
  const [reading, setReading] = useState(0);
  const [library, setLibrary] = useState<Library | null>(null);
  const [failure, setFailure] = useState<LibraryFailure | null>(null);

  // THE ONE READ PATH: the first read and a retry are this effect re-running.
  useEffect(() => {
    let live = true;
    void listMacros().then((result) => {
      // An answer to a superseded read is dropped whole: its stamp would
      // hide it anyway, but letting it write would replace the list the
      // operator is reading.
      if (!live) return;
      if (!result.ok) {
        setFailure({ reading, refusal: result.refusal });
        return;
      }
      setLibrary({ reading, macros: result.data.macros });
    });
    return () => {
      live = false;
    };
  }, [reading]);

  // A list and a refusal from a reading nobody is on are derived away rather
  // than cleared from an effect (`react-hooks/set-state-in-effect`).
  const current =
    library !== null && library.reading === reading ? library : null;
  const refusal =
    failure !== null && failure.reading === reading ? failure.refusal : null;
  const loading = current === null && refusal === null;

  /**
   * Every write folds its own answer into the list on screen; nothing
   * re-reads after a write. The stamp is checked inside the update rather
   * than outside it, so two writes answering in the same tick both land.
   *
   * A write whose answer has NOWHERE to land - the first read is still in
   * flight, or it was refused, so there is no list - would otherwise be
   * invisible: a macro created against a refused library would exist on the
   * backend and on no screen. That case re-reads, which is the only path
   * that can show it.
   */
  const fold = (change: (macros: Macro[]) => Macro[]) => {
    setLibrary((held) =>
      held !== null && held.reading === reading
        ? { reading, macros: change(held.macros) }
        : held,
    );
    if (current === null) setReading((count) => count + 1);
  };

  return (
    <div className="flex flex-col gap-4">
      <MacroCreator
        onCreated={(macro) => fold((macros) => [macro, ...macros])}
      />
      {refusal !== null && (
        <RefusalPanel
          refusal={refusal}
          onRetry={() => setReading((count) => count + 1)}
        />
      )}
      {loading && <LibraryLoading />}
      {current !== null &&
        (current.macros.length === 0 ? (
          <Card>
            <CardContent>
              <p className="text-sm text-muted-foreground">
                {SUPPORT_STRINGS.state.empty}
              </p>
            </CardContent>
          </Card>
        ) : (
          <ul className="flex flex-col gap-3">
            {current.macros.map((macro) => (
              <li key={macro.id}>
                <MacroRow
                  macro={macro}
                  onPatched={(saved) =>
                    fold((macros) =>
                      macros.map((held) =>
                        held.id === saved.id ? saved : held,
                      ),
                    )
                  }
                  onRemoved={(macroId) =>
                    fold((macros) =>
                      macros.filter((held) => held.id !== macroId),
                    )
                  }
                />
              </li>
            ))}
          </ul>
        ))}
    </div>
  );
}
