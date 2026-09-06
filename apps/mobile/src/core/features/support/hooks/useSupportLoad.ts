import { useCallback, useEffect, useRef, useState } from 'react';
import { SupportApiError } from '../services/SupportApiError';

/**
 * The page-local read the two support pages share (support modal A2, S6):
 * load on mount, `reload` on demand, `loading` / `ready` / `error`, nothing
 * in a bootstrap context (AGENTS rule 9: a page consumes, it does not
 * initialise).
 *
 * Every load carries a generation: a response from an earlier load (an
 * older `reload`, a previous `ticketId`) is dropped, and nothing is set
 * after unmount, so a slow first answer can never overwrite a newer one.
 * `replace` lets a page apply a mutation's authoritative answer (a reply's
 * 201 body) to the loaded value without a refetch.
 */
export type SupportLoadStatus = 'loading' | 'ready' | 'error';

export interface SupportLoad<T> {
  status: SupportLoadStatus;
  data: T | null;
  error: SupportApiError | null;
  reload: () => Promise<void>;
  replace: (update: (current: T) => T) => void;
}

export function useSupportLoad<T>(
  load: () => Promise<T>,
  key: string,
): SupportLoad<T> {
  const [status, setStatus] = useState<SupportLoadStatus>('loading');
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<SupportApiError | null>(null);
  const generation = useRef(0);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const run = useCallback(async () => {
    const mine = ++generation.current;
    setStatus('loading');
    setError(null);
    try {
      const result = await load();
      if (!mounted.current || mine !== generation.current) return;
      setData(result);
      setStatus('ready');
    } catch (thrown) {
      if (!mounted.current || mine !== generation.current) return;
      setError(SupportApiError.fromUnknown(thrown));
      setStatus('error');
    }
    // `key` stands in for the arguments `load` closes over (a ticket id):
    // a new key is a new load, an unchanged key keeps the callback stable
    // even though a page passes a fresh `load` closure on every render.
  }, [key]);

  useEffect(() => {
    void run();
  }, [run]);

  const replace = useCallback((update: (current: T) => T) => {
    setData((current) => (current === null ? current : update(current)));
  }, []);

  return { status, data, error, reload: run, replace };
}
