/**
 * Bulk-backfill upload orchestration (Plan 3, phase B-1 client side).
 *
 * Runs the cheapest dedup layers first, then a bounded-concurrency upload
 * with exponential-backoff retries, then a terminal complete signal:
 *
 *   0. sha256 each file; skip byte-identical files within THIS selection.
 *   1. precheck the unique shas; skip any already in the budget (no upload).
 *   2/3 (near + semantic duplicates) are server-side and surface in triage.
 *
 * The orchestration is pure over an injected `deps` object (hash, precheck,
 * uploadOne, complete, genBatchId, sleep) so it unit-tests with no crypto,
 * network, or real timers. `defaultBatchUploadDeps` wires it to the live
 * ReceiptApiService.
 */

import { RECEIPT_PRECHECK_MAX_HASHES } from '@my-eb-app/shared/schemas/budget-tracker';
import { NEVER_RETRY_CODES } from '@/services/api/ApiClient';
import { receiptApiService } from './ReceiptApiService';

/** Selections of this many files or more enter the batch flow; fewer use
 * the immediate per-file upload (no triage overhead for "I took 2 shots"). */
export const RECEIPT_BATCH_MIN_FILES = 5;

/** Concurrent uploads (client). The server independently bounds backfill
 * PARSE concurrency; this only paces the upload requests. */
export const BATCH_UPLOAD_CONCURRENCY = 3;

/** Backoff before each retry of a transient upload failure (initial attempt
 * + up to 3 retries: 1s / 4s / 16s), per Plan 3 section 6. */
export const BATCH_RETRY_BACKOFF_MS = [1000, 4000, 16000];

export interface BatchUploadFile {
  base64: string;
  mimeType: string;
}

/** Thrown by uploadOne; `retryable: false` (4xx: premium/quota/validation)
 * skips the backoff retries and fails the file immediately. */
export interface BatchUploadError extends Error {
  retryable?: boolean;
}

export interface BatchUploadDeps {
  hash(base64: string): Promise<string>;
  precheck(shas: string[]): Promise<string[]>;
  uploadOne(
    file: BatchUploadFile,
    batchId: string,
    index: number,
  ): Promise<void>;
  complete(batchId: string): Promise<void>;
  genBatchId(): string;
  sleep(ms: number): Promise<void>;
}

export interface BatchUploadProgress {
  phase: 'hashing' | 'uploading' | 'finalizing' | 'done';
  /** Files remaining to upload after layers 0/1 (the denominator). */
  total: number;
  uploaded: number;
  failed: number;
  skippedDuplicateInSelection: number;
  skippedAlreadyUploaded: number;
}

export interface BatchUploadResult extends BatchUploadProgress {
  batchId: string;
  /** Original selection size (before any dedup). */
  selected: number;
  failures: Array<{ index: number; reason: string }>;
}

/** sha256 (hex) of the bytes a base64 image decodes to - the SAME bytes the
 * client sends, which is exactly what the server hashes, so layer-1
 * precheck and exact-file dedup line up across client and server. */
export async function sha256OfBase64(base64: string): Promise<string> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function precheckChunked(
  deps: BatchUploadDeps,
  shas: string[],
): Promise<Set<string>> {
  const known = new Set<string>();
  for (let i = 0; i < shas.length; i += RECEIPT_PRECHECK_MAX_HASHES) {
    const chunk = shas.slice(i, i + RECEIPT_PRECHECK_MAX_HASHES);
    for (const sha of await deps.precheck(chunk)) known.add(sha);
  }
  return known;
}

async function uploadWithRetry(
  deps: BatchUploadDeps,
  file: BatchUploadFile,
  batchId: string,
  index: number,
): Promise<void> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= BATCH_RETRY_BACKOFF_MS.length; attempt++) {
    try {
      await deps.uploadOne(file, batchId, index);
      return;
    } catch (error) {
      lastError = error;
      // Non-retryable (premium/quota/validation): fail this file now.
      if ((error as BatchUploadError)?.retryable === false) throw error;
      if (attempt < BATCH_RETRY_BACKOFF_MS.length) {
        await deps.sleep(BATCH_RETRY_BACKOFF_MS[attempt]);
      }
    }
  }
  throw lastError;
}

/**
 * Orchestrate a backfill batch. Resolves when every file has been uploaded,
 * permanently failed, or skipped, and the complete signal has been sent.
 * Never rejects on a single file's failure - failures are collected and
 * surfaced (those receipts simply never get created; the user retries).
 */
export async function runBatchUpload(
  files: BatchUploadFile[],
  deps: BatchUploadDeps,
  onProgress?: (p: BatchUploadProgress) => void,
): Promise<BatchUploadResult> {
  const batchId = deps.genBatchId();
  const progress: BatchUploadProgress = {
    phase: 'hashing',
    total: files.length,
    uploaded: 0,
    failed: 0,
    skippedDuplicateInSelection: 0,
    skippedAlreadyUploaded: 0,
  };
  const emit = () => onProgress?.({ ...progress });
  emit();

  // Layer 0: hash + within-selection exact-file dedup.
  const seen = new Set<string>();
  const hashed: Array<{ file: BatchUploadFile; sha: string; index: number }> =
    [];
  for (let i = 0; i < files.length; i++) {
    const sha = await deps.hash(files[i].base64);
    if (seen.has(sha)) {
      progress.skippedDuplicateInSelection++;
      continue;
    }
    seen.add(sha);
    hashed.push({ file: files[i], sha, index: i });
  }

  // Layer 1: precheck; skip files already uploaded to this budget.
  const known = await precheckChunked(
    deps,
    hashed.map((h) => h.sha),
  );
  const toUpload = hashed.filter((h) => !known.has(h.sha));
  progress.skippedAlreadyUploaded = hashed.length - toUpload.length;
  progress.total = toUpload.length;

  // Nothing left to upload (every selected file was a duplicate): short-circuit
  // to a completed state so the progress UI never divides uploaded/total by 0
  // (NaN / "0 of 0"). No complete signal: no batch rows were created.
  if (toUpload.length === 0) {
    progress.phase = 'done';
    emit();
    return { ...progress, batchId, selected: files.length, failures: [] };
  }

  progress.phase = 'uploading';
  emit();

  // Bounded-concurrency upload with per-file retries.
  const failures: Array<{ index: number; reason: string }> = [];
  let cursor = 0;
  const worker = async (): Promise<void> => {
    while (cursor < toUpload.length) {
      const item = toUpload[cursor++];
      try {
        await uploadWithRetry(deps, item.file, batchId, item.index);
        progress.uploaded++;
      } catch (error) {
        progress.failed++;
        failures.push({
          index: item.index,
          reason: error instanceof Error ? error.message : String(error),
        });
      }
      emit();
    }
  };
  await Promise.all(
    Array.from(
      { length: Math.min(BATCH_UPLOAD_CONCURRENCY, toUpload.length) },
      worker,
    ),
  );

  // Terminal signal (best-effort: the client view is authoritative).
  progress.phase = 'finalizing';
  emit();
  try {
    await deps.complete(batchId);
  } catch {
    /* swallow: focus/reconnect refetch heals other clients */
  }
  progress.phase = 'done';
  emit();

  return { ...progress, batchId, selected: files.length, failures };
}

/** Live deps wired to ReceiptApiService + the real crypto/timers. */
export function defaultBatchUploadDeps(budgetId: string): BatchUploadDeps {
  return {
    hash: sha256OfBase64,
    precheck: (shas) => receiptApiService.precheck(budgetId, shas),
    uploadOne: async (file, batchId) => {
      try {
        await receiptApiService.uploadToBatch(
          budgetId,
          file.base64,
          file.mimeType,
          batchId,
        );
      } catch (error) {
        // ApiClient throws SanitizedApiError ({ message, code }), NOT an error
        // with an HTTP `status`. Classify on the sanitized code: the terminal
        // 4xx-class codes (premium/quota/validation: RATE_LIMITED, BAD_REQUEST,
        // ...) fail the file immediately; anything else (TIMEOUT, network, 5xx)
        // is transient and gets the backoff retries.
        const code = (error as { code?: string })?.code;
        const retryable = !(
          code !== undefined &&
          (NEVER_RETRY_CODES as readonly string[]).includes(code)
        );
        (error as BatchUploadError).retryable = retryable;
        throw error;
      }
    },
    complete: async (batchId) => {
      await receiptApiService.completeBatch(budgetId, batchId);
    },
    genBatchId: () => crypto.randomUUID(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  };
}
