/** A transaction already on an event, as the planner sends it. */
export interface ExistingSpend {
  amount: number;
  date: Date | string;
  rcptId?: string;
  bnk?: boolean;
  /** Still waiting to move the account balance. */
  def?: boolean;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function day(value: Date | string): number {
  const date = typeof value === 'string' ? new Date(value) : value;
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

/** Same date and amount window the bank-charge review uses. */
export function spendCorresponds(
  amountCents: number,
  date: Date | string,
  existing: ExistingSpend,
): boolean {
  const left = Math.abs(amountCents);
  const right = Math.abs(existing.amount);
  const tolerance = Math.max(500, Math.round(right * 0.05));
  if (Math.abs(left - right) > tolerance) return false;
  return Math.abs(day(date) - day(existing.date)) <= 5 * DAY_MS;
}

export function closestSpend(
  amountCents: number,
  date: Date | string,
  existing: ExistingSpend[],
): ExistingSpend | null {
  const hits = existing.filter((tx) => spendCorresponds(amountCents, date, tx));
  if (hits.length === 0) return null;
  hits.sort(
    (a, b) =>
      Math.abs(Math.abs(a.amount) - Math.abs(amountCents)) -
      Math.abs(Math.abs(b.amount) - Math.abs(amountCents)),
  );
  return hits[0];
}

export function duplicateWarning(
  amountCents: number,
  date: Date | string,
  existing: ExistingSpend[],
  format: (cents: number) => string,
): string | null {
  const hit = closestSpend(amountCents, date, existing);
  if (!hit) return null;
  const amount = format(Math.abs(hit.amount));
  if (hit.rcptId) {
    return `A receipt for ${amount} is already on this event. Saving adds another transaction.`;
  }
  if (hit.bnk) {
    return `A bank charge for ${amount} is already on this event. Saving adds another transaction.`;
  }
  return `You entered ${amount} on this event. Saving adds another transaction.`;
}
