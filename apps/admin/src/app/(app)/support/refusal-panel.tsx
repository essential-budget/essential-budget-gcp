'use client';

import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { SUPPORT_STRINGS, type Refusal } from './strings';

/**
 * How every screen in the support module shows a refusal (milestone R5).
 *
 * The queue built this first; the thread needs exactly the same thing, and a
 * second copy is how two screens end up disagreeing about whether Retry is
 * even offered for a `403`. One component, one rule, imported by both -
 * which is also why `isRetryable` lives here rather than beside either
 * screen.
 *
 * The WORDS are never chosen here: `strings.ts` maps a refusal to its text
 * code-first, so `NOT_ALLOWLISTED` and `NOT_STAFF` - both `403` - send the
 * operator to two different people for the fix.
 */

/**
 * Retrying a refusal the operator caused nothing to change would be a lie:
 * a `401` needs a new session or the admin key, a `403` needs staff access
 * on the account. Everything else may well be transient (R5).
 */
export function isRetryable(refusal: Refusal): boolean {
  return refusal.status !== 401 && refusal.status !== 403;
}

export function RefusalPanel({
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
