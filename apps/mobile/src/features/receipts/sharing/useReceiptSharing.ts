/**
 * Account-level "share my receipts" settings hook (Plan 2 decisions 7/8/10).
 *
 * Fetches the per-user sharing toggle on mount and exposes a setter that
 * persists the choice (Share or Not now). The toggle is the opt-in that will
 * feed Plan 2.5's community pool; here it gates the Shared Receipts analytics
 * mode and records the first-scan decision. Degrades gracefully (treats a
 * fetch failure as the not-shared / not-decided default) so a transient error
 * never blocks scanning or the dashboard.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  DEFAULT_RECEIPT_SHARE_SETTINGS,
  type ReceiptShareSettings,
  type ReceiptShareArea,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { receiptApiService } from '../services/ReceiptApiService';

export interface UseReceiptSharing {
  settings: ReceiptShareSettings | null;
  isLoading: boolean;
  /** Persist a new toggle state; returns the saved settings (or null on
   * failure). Recording any choice (including `false`) marks `decided`. */
  setEnabled: (enabled: boolean) => Promise<ReceiptShareSettings | null>;
  /** Persist the user's community area; returns the saved settings (or null). */
  setArea: (area: ReceiptShareArea) => Promise<ReceiptShareSettings | null>;
  reload: () => void;
}

export function useReceiptSharing(): UseReceiptSharing {
  const [settings, setSettings] = useState<ReceiptShareSettings | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const reqId = useRef(0);

  const load = useCallback(() => {
    const id = ++reqId.current;
    setIsLoading(true);
    receiptApiService
      .getShareSettings()
      .then((s) => {
        if (id !== reqId.current) return;
        setSettings(s);
        setIsLoading(false);
      })
      .catch(() => {
        if (id !== reqId.current) return;
        // A fetch failure must not block the UI: fall back to the safe default
        // (not sharing, not decided) so nothing is silently opted in.
        setSettings({ ...DEFAULT_RECEIPT_SHARE_SETTINGS });
        setIsLoading(false);
      });
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const setEnabled = useCallback(async (enabled: boolean) => {
    try {
      const saved = await receiptApiService.setShareSettings(enabled);
      setSettings(saved);
      return saved;
    } catch {
      return null;
    }
  }, []);

  const setArea = useCallback(async (area: ReceiptShareArea) => {
    try {
      const saved = await receiptApiService.setShareArea(area);
      setSettings(saved);
      return saved;
    } catch {
      return null;
    }
  }, []);

  return { settings, isLoading, setEnabled, setArea, reload: load };
}
