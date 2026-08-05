/**
 * The `ver` field to send with an update, or nothing.
 *
 * Sending a version is what makes the backend reject a save that lost a race
 * with a collaborator instead of silently overwriting their work: both
 * `flow.repository.update` and `category.repository.update` only run their
 * optimistic-lock check when `ver` is present.
 *
 * The schemas require a POSITIVE integer, and legacy rows can carry `ver: 0`
 * (the hazard called out in `BudgetTrackerService.updateFlow`). Sending that
 * would fail validation and block the save outright, which is worse than the
 * race it guards against, so a non-positive or missing version sends nothing
 * and keeps the old last-write-wins behaviour for those rows.
 */
export function conflictVersion(ver: number | undefined): { ver?: number } {
  return typeof ver === 'number' && Number.isInteger(ver) && ver > 0
    ? { ver }
    : {};
}
