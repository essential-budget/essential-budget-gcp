/**
 * useReceiptBatchUpload (Plan 3, phase B-1): drives a bulk-backfill upload
 * and exposes live upload progress. The orchestration itself
 * (hash -> layer-0/1 dedup -> bounded-concurrency upload -> complete) lives
 * in receiptBatchUpload.ts and is unit-tested without React.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  runBatchUpload,
  defaultBatchUploadDeps,
  type BatchUploadFile,
  type BatchUploadProgress,
  type BatchUploadResult,
} from '../services/receiptBatchUpload';

export function useReceiptBatchUpload(budgetId: string) {
  const [progress, setProgress] = useState<BatchUploadProgress | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const runningRef = useRef(false);
  // A backfill runs for many seconds; if the user navigates away mid-batch the
  // in-flight onProgress / final setState would land on an unmounted component
  // (React warns, and it is wasted work). Guard every setState behind this.
  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const startBatch = useCallback(
    async (files: BatchUploadFile[]): Promise<BatchUploadResult | null> => {
      if (files.length === 0 || runningRef.current) return null;
      runningRef.current = true;
      if (isMountedRef.current) {
        setIsRunning(true);
        setProgress(null);
      }
      try {
        return await runBatchUpload(
          files,
          defaultBatchUploadDeps(budgetId),
          (p) => {
            if (isMountedRef.current) setProgress(p);
          },
        );
      } finally {
        runningRef.current = false;
        if (isMountedRef.current) setIsRunning(false);
      }
    },
    [budgetId],
  );

  return { startBatch, progress, isRunning };
}
