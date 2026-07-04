/**
 * Once-ever registry for the post-scan clarify dialog (per device).
 *
 * The dialog auto-presents the FIRST time a receipt with unclear products is
 * opened and never again; later opens reach it through the banner's edit-mode
 * Clarify/Rename button instead. Persisted via Capacitor Preferences as a
 * capped FIFO of receipt ids (newest last) so the store cannot grow unbounded.
 */

import { StorageUtils } from '@/core/utils/StorageUtils';

const KEY = 'receipt-clarify-prompted-ids';
const MAX_IDS = 300;

async function readIds(): Promise<string[]> {
  const raw = await StorageUtils.get(KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === 'string')
      : [];
  } catch {
    return []; // A corrupt value just resets the registry.
  }
}

export async function wasClarifyPrompted(receiptId: string): Promise<boolean> {
  return (await readIds()).includes(receiptId);
}

export async function markClarifyPrompted(receiptId: string): Promise<void> {
  const ids = await readIds();
  if (!ids.includes(receiptId)) ids.push(receiptId);
  await StorageUtils.set(KEY, JSON.stringify(ids.slice(-MAX_IDS)));
}
