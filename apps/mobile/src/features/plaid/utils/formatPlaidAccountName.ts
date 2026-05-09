/**
 * Plaid sometimes returns account names that already include the mask
 * (e.g. "Everyday Checking ...7056"). Naively appending the mask would
 * produce duplicates like "Everyday Checking ...7056 ....7056".
 */
export function formatPlaidAccountName(
  name: string,
  mask: string | null | undefined,
): string {
  if (!mask) return name;
  if (name.includes(mask)) return name;
  return `${name} ....${mask}`;
}
