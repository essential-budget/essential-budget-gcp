'use client';

import { useEffect, useState } from 'react';
import type { QueuePage, QueueQuery, QueueRow } from '@my-eb-app/admin-shared';
import {
  SUPPORT_CATEGORIES,
  SUPPORT_CATEGORY_LABELS,
  TICKET_STATUSES,
  type SupportCategory,
  type TicketStatus,
} from '@my-eb-app/shared/schemas/support';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { listTickets } from '@/lib/support-api';
import { SUPPORT_STRINGS, type Refusal } from './strings';

/**
 * The ticket queue (milestone R4, R5): one page of `GET /tickets` at a time,
 * newest first, with a status filter, a category filter and cursor paging
 * that appends.
 *
 * THE ORDER IS THE SERVER'S. The route returns the page already sorted and
 * hands back the cursor that continues it; re-sorting here would reorder the
 * page against the cursor and silently skip or repeat tickets at the seam.
 *
 * A FILTER CHANGE STARTS A NEW PAGE. A cursor encodes a position in ONE
 * ordered result set, so carrying it across a filter change asks the backend
 * to continue a list that no longer exists: the operator reads the wrong
 * page and nothing on screen says so. Every filter control therefore drops
 * the cursor as it changes the filter.
 *
 * ONE EFFECT IS THE ONLY READ PATH. The first page, the next page, a retry
 * and a filter change are all the same effect re-running over the state that
 * says what to read, so there is no second implementation of the append rule
 * and no way for two paths to disagree about the cursor.
 *
 * Two guards keep a slow answer honest, because both failures are real: the
 * effect's cleanup flag stops a superseded read from WRITING, and the
 * `reading` stamp on the rows and on the refusal stops an older read's
 * result from being SHOWN under the new filter.
 *
 * A READING IS ONE VISIT, NOT ONE FILTER COMBINATION. The stamp carries a
 * generation that advances every time a read starts, because an operator
 * returns to a filter they already used, and a stamp that repeats would let
 * the refusal from the earlier visit come back over the page just fetched -
 * asserting the backend is unreachable while its rows are on screen, and
 * withdrawing Show more so the next page looks like it does not exist.
 */

/** The unset value of a filter. A Base UI select needs a value for "no filter". */
const ANY = 'any';

type StatusFilter = TicketStatus | typeof ANY;
type CategoryFilter = SupportCategory | typeof ANY;

/**
 * The rows accumulated so far and what continues them, stamped with the
 * READING they belong to (the filters plus the generation). A page from a
 * superseded reading is derived away rather than cleared, so no effect ever
 * has to set state synchronously to keep the screen honest.
 */
interface QueueState {
  reading: string;
  rows: QueueRow[];
  nextCursor: string | null;
}

/** A refusal, stamped the same way and for the same reason. */
interface QueueFailure {
  reading: string;
  refusal: Refusal;
}

const STATUS_OPTIONS: ReadonlyArray<{ value: StatusFilter; label: string }> = [
  { value: ANY, label: SUPPORT_STRINGS.queue.anyStatus },
  ...TICKET_STATUSES.map((status) => ({
    value: status,
    label: SUPPORT_STRINGS.ticketStatus[status],
  })),
];

const CATEGORY_OPTIONS: ReadonlyArray<{
  value: CategoryFilter;
  label: string;
}> = [
  { value: ANY, label: SUPPORT_STRINGS.queue.anyCategory },
  ...SUPPORT_CATEGORIES.map((category) => ({
    value: category,
    label: SUPPORT_CATEGORY_LABELS[category],
  })),
];

/**
 * The query for a request. A filter left unset is OMITTED rather than sent
 * empty, and the cursor is only ever the one the caller passes.
 */
export function queueQuery(
  status: StatusFilter,
  category: CategoryFilter,
  cursor?: string,
): QueueQuery {
  const query: QueueQuery = {};
  if (status !== ANY) query.status = status;
  if (category !== ANY) query.category = category;
  if (cursor !== undefined) query.cursor = cursor;
  return query;
}

/**
 * When a ticket last moved, in the operator's own locale and timezone.
 * `lastMessageAt` is a `timestamptz` the repository renders as ISO, and null
 * for a ticket nobody has written to since it was opened.
 */
const MOMENT = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});

export function formatMoment(iso: string | null): string {
  return iso === null
    ? SUPPORT_STRINGS.queue.noMessages
    : MOMENT.format(new Date(iso));
}

/**
 * Retrying a refusal the operator caused nothing to change would be a lie:
 * a `401` needs a new session or the admin key, a `403` needs staff access
 * on the account. Everything else may well be transient (R5).
 */
export function isRetryable(refusal: Refusal): boolean {
  return refusal.status !== 401 && refusal.status !== 403;
}

/** One filter control. Generic so its value type survives the round trip. */
function QueueFilter<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  onChange: (value: T) => void;
}) {
  return (
    <Select
      items={[...options]}
      value={value}
      // Base UI hands back the item's value as `unknown`; every item in
      // `options` is a `T`, so this is the one place the narrowing happens.
      onValueChange={(next) => onChange(next as T)}
    >
      <SelectTrigger size="sm" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** The refusal panel: the words the mapper chose, and Retry when it can help. */
function QueueRefusal({
  refusal,
  onRetry,
}: {
  refusal: Refusal;
  onRetry: () => void;
}) {
  return (
    <Card>
      <CardContent className="flex items-center justify-between gap-4">
        <p role="alert" className="text-sm text-destructive">
          {refusal.message}
        </p>
        {isRetryable(refusal) && (
          <Button variant="outline" size="sm" onClick={onRetry}>
            {SUPPORT_STRINGS.state.retry}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

/** The first-page placeholder, so the table's shape is there before its rows. */
function QueueLoading() {
  return (
    <Card>
      <CardContent
        className="flex flex-col gap-3"
        aria-label={SUPPORT_STRINGS.state.loading}
        aria-busy="true"
      >
        <Skeleton className="h-5 w-full" />
        <Skeleton className="h-5 w-full" />
        <Skeleton className="h-5 w-2/3" />
      </CardContent>
    </Card>
  );
}

function QueueTable({ rows }: { rows: QueueRow[] }) {
  return (
    <Card>
      <CardContent>
        <Table>
          <TableCaption>{SUPPORT_STRINGS.module.queueTitle}</TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead>{SUPPORT_STRINGS.queue.category}</TableHead>
              <TableHead>{SUPPORT_STRINGS.queue.subject}</TableHead>
              <TableHead>{SUPPORT_STRINGS.queue.status}</TableHead>
              <TableHead>{SUPPORT_STRINGS.queue.owner}</TableHead>
              <TableHead>{SUPPORT_STRINGS.queue.lastMessage}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.id}>
                <TableCell>{SUPPORT_CATEGORY_LABELS[row.category]}</TableCell>
                <TableCell className="font-medium">{row.subject}</TableCell>
                <TableCell>
                  <Badge variant="secondary">
                    {SUPPORT_STRINGS.ticketStatus[row.status]}
                  </Badge>
                </TableCell>
                <TableCell>
                  <span className="flex items-center gap-2">
                    <span>{row.userEmail}</span>
                    {row.isPremium === true && (
                      <Badge>{SUPPORT_STRINGS.queue.premium}</Badge>
                    )}
                  </span>
                </TableCell>
                <TableCell>{formatMoment(row.lastMessageAt)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

/**
 * The rows after a read. A paged read APPENDS onto the reading it continues;
 * a first read (no cursor) replaces, and so does a read whose answer belongs
 * to a reading nobody is looking at any more.
 */
export function mergePage(
  current: QueueState | null,
  reading: string,
  cursor: string | null,
  page: QueuePage,
): QueueState {
  const base =
    cursor !== null && current !== null && current.reading === reading
      ? current.rows
      : [];
  return {
    reading,
    rows: [...base, ...page.rows],
    nextCursor: page.nextCursor,
  };
}

export function SupportQueue() {
  const [status, setStatus] = useState<StatusFilter>(ANY);
  const [category, setCategory] = useState<CategoryFilter>(ANY);
  /** Advances once per read start, so no two readings ever share a stamp. */
  const [generation, setGeneration] = useState(0);
  /** Where the next read starts; null is the first page. */
  const [cursor, setCursor] = useState<string | null>(null);
  const [queue, setQueue] = useState<QueueState | null>(null);
  const [failure, setFailure] = useState<QueueFailure | null>(null);

  /**
   * What is being read right now. Rows and a refusal are STAMPED with it and
   * read back through it, so a filter change invalidates both by deriving
   * them away rather than by clearing state from an effect - which is the
   * cascading render React's own lint refuses. The cursor is deliberately
   * NOT part of it: paging advances within one reading.
   *
   * The GENERATION is what makes the stamp unique. The filters alone repeat
   * - an operator narrows to Solved and comes straight back to Any status -
   * and a repeating stamp is a resurrection: the refusal recorded on the
   * first visit would match again and reappear over rows just fetched. The
   * filters stay in the stamp anyway, so a filter added later without a
   * generation still changes the reading.
   */
  const reading = `${status}|${category}|${generation}`;

  // THE ONE READ PATH. Every page - the first, the next, a retry, a filter
  // change - is this effect re-running on the state that describes what to
  // read. Nothing else calls the API, so there is no second copy of the
  // append rule and no way for two paths to disagree about the cursor.
  useEffect(() => {
    let live = true;
    listTickets(queueQuery(status, category, cursor ?? undefined)).then(
      (result) => {
        // An answer to a superseded read is dropped whole: the stamp hides
        // its rows, but letting it write would still replace the page the
        // operator is reading and leave the screen loading forever.
        if (!live) return;
        if (!result.ok) {
          setFailure({ reading, refusal: result.refusal });
          return;
        }
        const page = result.data;
        setQueue((current) => mergePage(current, reading, cursor, page));
      },
    );
    return () => {
      live = false;
    };
  }, [reading, status, category, cursor]);

  /**
   * Start a new reading: back to the first page (a cursor encodes a position
   * in the result set being left behind) under a stamp nothing has used
   * before (so no rows and no refusal from an earlier visit can match it).
   * Both filter changes and Retry are exactly this, which is why there is
   * one definition of it.
   */
  const startReading = () => {
    setCursor(null);
    setGeneration((count) => count + 1);
  };
  const changeStatus = (next: StatusFilter) => {
    setStatus(next);
    startReading();
  };
  const changeCategory = (next: CategoryFilter) => {
    setCategory(next);
    startReading();
  };

  const page = queue !== null && queue.reading === reading ? queue : null;
  const refusal =
    failure !== null && failure.reading === reading ? failure.refusal : null;
  // Neither a page nor a refusal for this reading means one is on its way.
  const loading = page === null && refusal === null;
  const more = page?.nextCursor ?? null;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <QueueFilter
          label={SUPPORT_STRINGS.queue.status}
          value={status}
          options={STATUS_OPTIONS}
          onChange={changeStatus}
        />
        <QueueFilter
          label={SUPPORT_STRINGS.queue.category}
          value={category}
          options={CATEGORY_OPTIONS}
          onChange={changeCategory}
        />
      </div>
      {refusal !== null && (
        <QueueRefusal refusal={refusal} onRetry={startReading} />
      )}
      {loading && <QueueLoading />}
      {page !== null &&
        (page.rows.length === 0 ? (
          <Card>
            <CardContent>
              <p className="text-sm text-muted-foreground">
                {SUPPORT_STRINGS.state.empty}
              </p>
            </CardContent>
          </Card>
        ) : (
          <QueueTable rows={page.rows} />
        ))}
      {/*
        While a refusal is on screen the only offer is Retry: clicking Show
        more again would set the cursor it already holds, which React bails
        out of, so the button would sit there doing nothing.
      */}
      {more !== null && refusal === null && (
        <Button
          variant="outline"
          className="self-start"
          onClick={() => setCursor(more)}
        >
          {SUPPORT_STRINGS.queue.more}
        </Button>
      )}
    </div>
  );
}
