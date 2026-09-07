import {
  SUPPORT_CONTEXT_FIELDS,
  type SupportContext,
} from '@my-eb-app/shared/schemas/support';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { formatDays, formatMoment } from '../format';
import { SUPPORT_STRINGS } from '../strings';

/**
 * The context capsule (milestone R6): the allowlisted facts the backend
 * captured when the ticket was opened, so an operator answers a question
 * without asking what version, what platform or whether the bank is linked.
 *
 * IT RENDERS FROM THE TICKET, NOT FROM A REQUEST. The capsule rides on
 * `GET /tickets/:id` (S6), so this component takes the `context` object and
 * issues nothing of its own; a second fetch here would double every visit
 * to a ticket for data the browser already holds.
 *
 * IT WALKS THE SHARED FIELD LIST, NOT ITS OWN. `SUPPORT_CONTEXT_FIELDS` is
 * derived from the capsule schema, and the labels below are typed as a TOTAL
 * map over it, so adding a field to the capsule fails the type-check here
 * until it has a label. The alternative - a hand-written list of rows - is
 * how a field gets captured, stored and never shown, which is the same as
 * not capturing it while still carrying its privacy cost (legal ledger L2).
 *
 * EVERY FIELD IS NULLABLE BY DESIGN: a lookup that fails nulls its field and
 * names itself in `_degraded`, and the ticket still saves. A null therefore
 * means "not recorded", never "false" or "zero", so it is rendered as its
 * own word rather than as an empty cell an operator would read as a value.
 */

type CapsuleField = (typeof SUPPORT_CONTEXT_FIELDS)[number];

/** Every capsule field except the one that is a list rather than a value. */
type ScalarField = Exclude<CapsuleField, 'recentErrors'>;

/** Total over the shared field list: a new capsule field fails to compile. */
const LABELS: Record<CapsuleField, string> = SUPPORT_STRINGS.capsule.fields;

/** The fields whose string value is an ISO 8601 instant, not free text. */
const MOMENT_FIELDS: ReadonlySet<string> = new Set([
  'lastLoginAt',
  'lastPlaidSyncAt',
]);

const SCALAR_FIELDS: ReadonlyArray<ScalarField> = SUPPORT_CONTEXT_FIELDS.filter(
  (field): field is ScalarField => field !== 'recentErrors',
);

/**
 * One capsule field as an operator reads it. Exported because the rules here
 * are rules, not rendering: a null is "not recorded" rather than false, a
 * boolean is a word rather than a checkbox, an account age carries its unit,
 * and a timestamp is localised rather than shown as the wire value.
 */
export function formatCapsuleValue(
  field: ScalarField,
  context: SupportContext,
): string {
  const value = context[field];
  if (value === null) return SUPPORT_STRINGS.capsule.unknown;
  if (typeof value === 'boolean') {
    return value ? SUPPORT_STRINGS.capsule.yes : SUPPORT_STRINGS.capsule.no;
  }
  if (typeof value === 'number') {
    return field === 'accountAgeDays' ? formatDays(value) : String(value);
  }
  return MOMENT_FIELDS.has(field) ? formatMoment(value) : value;
}

/**
 * The failed lookups, named the way the rest of the panel names them. The
 * list is the capsule builder's own, so a name it carries is not guaranteed
 * to be a capsule field; an unrecognised one is shown as it came rather than
 * dropped, because a field that failed silently is the one worth saying.
 */
function degradedLabels(degraded: ReadonlyArray<string>): string {
  return degraded
    .map((field) =>
      Object.hasOwn(LABELS, field) ? LABELS[field as CapsuleField] : field,
    )
    .join(', ');
}

/** The last 24 hours of frontend errors, capped and without stacks. */
function RecentErrors({ context }: { context: SupportContext }) {
  const errors = context.recentErrors;
  if (errors === null) {
    return (
      <p className="text-sm text-muted-foreground">
        {SUPPORT_STRINGS.capsule.unknown}
      </p>
    );
  }
  if (errors.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        {SUPPORT_STRINGS.capsule.noRecentErrors}
      </p>
    );
  }
  return (
    <ul className="flex flex-col gap-2">
      {errors.map((error, index) => (
        <li
          key={`${error.createdAt}-${index}`}
          className="text-sm"
          data-testid="capsule-error"
        >
          <span className="font-medium">{error.errorName}</span>{' '}
          <span>{error.errorMessage}</span>
          <span className="block text-xs text-muted-foreground">
            {error.url}
          </span>
          <span className="block text-xs text-muted-foreground">
            {formatMoment(error.createdAt)}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function ContextCapsule({ context }: { context: SupportContext }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{SUPPORT_STRINGS.capsule.title}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
          {SCALAR_FIELDS.map((field) => (
            <div key={field} className="flex justify-between gap-4 text-sm">
              <dt className="text-muted-foreground">{LABELS[field]}</dt>
              <dd className="text-right font-medium">
                {formatCapsuleValue(field, context)}
              </dd>
            </div>
          ))}
        </dl>
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">{LABELS.recentErrors}</h3>
          <RecentErrors context={context} />
        </div>
        {context._degraded.length > 0 && (
          <p className="text-sm text-muted-foreground" data-testid="degraded">
            {SUPPORT_STRINGS.capsule.degraded}{' '}
            {degradedLabels(context._degraded)}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
