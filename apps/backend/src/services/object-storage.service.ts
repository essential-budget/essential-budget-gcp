/**
 * Object storage I/O, prefix-neutral.
 *
 * This is the receipt storage layer with the receipt taken out of it. Every
 * function here was previously exported from `receipt-image.service.ts` under a
 * receipt-specific name, but none of them ever inspected a path: they take a
 * path string and move bytes. Recipe photos (recipe photos plan, slice P.3a)
 * needed the same six operations, and copying them would have been the exact
 * duplication that guarantees a fix lands in one copy and not the other.
 *
 * `receipt-image.service.ts` re-exports all of these under their original names,
 * so no receipt caller changed in the extracting slice. That is deliberate: the
 * extraction is behaviour-preserving or it does not merge, and the proof is that
 * the existing receipt, deletion-drain and orphan-sweep tests pass untouched.
 *
 * TWO DRIVERS, one interface. Production uses the Firebase bucket. When
 * `RECEIPT_STORAGE_DIR` is set, objects live under that directory using the same
 * canonical paths, which is what makes the e2e capture flow hermetic: there is
 * no Storage emulator in that harness. The env var keeps its receipt-era name on
 * purpose, because the e2e harness and CI already set it and renaming it would
 * break them for no benefit.
 *
 * PATHS ARE NEVER DERIVED HERE. Callers pass a path they computed from
 * authorized ids. This module must not gain a helper that builds a path from
 * user input, because that is precisely the boundary that keeps a crafted id
 * from addressing a foreign object.
 */

import '../lib/firebase-admin'; // ensures the admin app is initialized
import { getReceiptStorageBucketName } from './receipt-storage.service';

/** The slice of the Firebase file API this module uses. Narrow on purpose: it
 *  is the whole contract a test double has to satisfy. */
interface StorageFile {
  save(
    data: Buffer,
    options: { contentType: string; resumable: boolean },
  ): Promise<unknown>;
  download(): Promise<[Buffer]>;
  delete(options?: { ignoreNotFound?: boolean }): Promise<unknown>;
}

interface StorageBucket {
  file(path: string): StorageFile;
  getFiles(options: { prefix: string }): Promise<[Array<{ name: string }>]>;
}

/**
 * Collaborators, injected so BOTH drivers are reachable from a test.
 *
 * Every function takes this as a trailing optional argument defaulting to the
 * real implementation, which is the same seam the scheduled-job definitions
 * use. It exists because the alternative is `mock.module`, which Bun applies
 * process-wide and which then leaks into every later test file in the run. That
 * has bitten this repo twice, so it is a locked decision not to use it.
 */
export interface ObjectStorageDeps {
  getBucket: () => Promise<StorageBucket>;
  /** Directory for the filesystem driver, or null to use the bucket. */
  storageDir: () => string | null;
}

async function defaultGetBucket(): Promise<StorageBucket> {
  const { getStorage } = await import('firebase-admin/storage');
  return getStorage().bucket(
    getReceiptStorageBucketName(),
  ) as unknown as StorageBucket;
}

/**
 * Filesystem storage driver for e2e and credential-free local dev. Null means
 * "use the bucket", which is the production path.
 */
function fsStorageDir(): string | null {
  return process.env.RECEIPT_STORAGE_DIR || null;
}

export const REAL_STORAGE_DEPS: ObjectStorageDeps = {
  getBucket: defaultGetBucket,
  storageDir: fsStorageDir,
};

/** Upload a full-size object and its thumbnail together, both as JPEG. */
export async function uploadObjectPair(
  paths: { imagePath: string; thumbnailPath: string },
  image: Buffer,
  thumbnail: Buffer,
  deps: ObjectStorageDeps = REAL_STORAGE_DEPS,
): Promise<void> {
  const dir = deps.storageDir();
  if (dir) {
    const { mkdir, writeFile } = await import('fs/promises');
    const { dirname, join } = await import('path');
    await mkdir(dirname(join(dir, paths.imagePath)), { recursive: true });
    await Promise.all([
      writeFile(join(dir, paths.imagePath), image),
      writeFile(join(dir, paths.thumbnailPath), thumbnail),
    ]);
    return;
  }
  const bucket = await deps.getBucket();
  await Promise.all([
    bucket.file(paths.imagePath).save(image, {
      contentType: 'image/jpeg',
      resumable: false,
    }),
    bucket.file(paths.thumbnailPath).save(thumbnail, {
      contentType: 'image/jpeg',
      resumable: false,
    }),
  ]);
}

/** Upload a single object. */
export async function uploadObject(
  path: string,
  data: Buffer,
  contentType = 'image/jpeg',
  deps: ObjectStorageDeps = REAL_STORAGE_DEPS,
): Promise<void> {
  const dir = deps.storageDir();
  if (dir) {
    const { mkdir, writeFile } = await import('fs/promises');
    const { dirname, join } = await import('path');
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), data);
    return;
  }
  const bucket = await deps.getBucket();
  await bucket.file(path).save(data, {
    contentType,
    resumable: false,
  });
}

export async function downloadObject(
  path: string,
  deps: ObjectStorageDeps = REAL_STORAGE_DEPS,
): Promise<Buffer> {
  const dir = deps.storageDir();
  if (dir) {
    const { readFile } = await import('fs/promises');
    const { join } = await import('path');
    return readFile(join(dir, path));
  }
  const bucket = await deps.getBucket();
  const [contents] = await bucket.file(path).download();
  return contents;
}

/**
 * Copy one object to another path, both paths derived by the caller.
 *
 * Implemented as download-then-upload rather than a bucket-native copy so it
 * works identically under both drivers, which is what lets the e2e harness
 * exercise the publish-copies-photos path with no Storage emulator. The bytes
 * pass through the process, which is acceptable at the sizes involved (a photo
 * is capped at 2000px/quality 80) and at the frequency involved (publishing is a
 * deliberate user action, not a hot path). A bucket-native copy is the obvious
 * optimization if either of those stops being true.
 *
 * THROWS if the source is missing. A caller copying a set of objects wants to
 * know that one did not arrive, rather than silently publishing a gallery with
 * holes in it.
 */
export async function copyObject(
  fromPath: string,
  toPath: string,
  deps: ObjectStorageDeps = REAL_STORAGE_DEPS,
): Promise<void> {
  const data = await downloadObject(fromPath, deps);
  await uploadObject(toPath, data, 'image/jpeg', deps);
}

/**
 * Fire-and-forget delete. Every error is swallowed by `allSettled`, so callers
 * learn nothing about what happened; use `deleteObjectsReporting` when the
 * outcome drives a decision.
 */
export async function deleteObjects(
  paths: string[],
  deps: ObjectStorageDeps = REAL_STORAGE_DEPS,
): Promise<void> {
  if (paths.length === 0) return;
  const dir = deps.storageDir();
  if (dir) {
    const { rm } = await import('fs/promises');
    const { join } = await import('path');
    await Promise.allSettled(
      paths.map((p) => rm(join(dir, p), { force: true })),
    );
    return;
  }
  const bucket = await deps.getBucket();
  await Promise.allSettled(paths.map((p) => bucket.file(p).delete()));
}

/** Per-path outcome for the durable deletion outbox drain (Fix A). */
export interface StorageDeleteOutcome {
  path: string;
  ok: boolean;
  error?: string;
}

/**
 * Delete objects reporting per-path success, for the durable deletion outbox
 * drain (Fix A, 2026-06-21-receipt-storage-and-contribution-integrity.md). A
 * MISSING object counts as success - that is the desired end state, and it also
 * absorbs the case where the post-commit best-effort attempt already removed it.
 * Unlike `deleteObjects` (fire-and-forget; allSettled swallows every error),
 * this reports genuine failures so the drain removes only confirmed rows and
 * retries the rest with backoff.
 */
export async function deleteObjectsReporting(
  paths: string[],
  deps: ObjectStorageDeps = REAL_STORAGE_DEPS,
): Promise<StorageDeleteOutcome[]> {
  if (paths.length === 0) return [];
  const dir = deps.storageDir();
  if (dir) {
    const { rm } = await import('fs/promises');
    const { join } = await import('path');
    return Promise.all(
      paths.map(async (p) => {
        try {
          await rm(join(dir, p), { force: true }); // force: missing = ok
          return { path: p, ok: true };
        } catch (error) {
          return {
            path: p,
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          };
        }
      }),
    );
  }
  const bucket = await deps.getBucket();
  return Promise.all(
    paths.map(async (p) => {
      try {
        await bucket.file(p).delete({ ignoreNotFound: true });
        return { path: p, ok: true };
      } catch (error) {
        return {
          path: p,
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    }),
  );
}

/**
 * List every object path under a prefix, for the weekly orphan sweep.
 *
 * The prefix is REQUIRED here, unlike the receipt-era wrapper that defaulted to
 * `receipts/`. The sweep deletes anything under a scanned prefix that fails its
 * pattern, so a caller that forgets the argument and silently gets someone
 * else's prefix is a data-loss bug. Making it explicit is the cheapest possible
 * guard against that.
 */
export async function listObjectPaths(
  prefix: string,
  deps: ObjectStorageDeps = REAL_STORAGE_DEPS,
): Promise<string[]> {
  const dir = deps.storageDir();
  if (dir) {
    const { readdir } = await import('fs/promises');
    const { join, relative } = await import('path');
    try {
      const entries = await readdir(join(dir, prefix), {
        recursive: true,
        withFileTypes: true,
      });
      return entries
        .filter((e) => e.isFile())
        .map((e) =>
          join(prefix, relative(join(dir, prefix), join(e.parentPath, e.name))),
        );
    } catch {
      return [];
    }
  }
  const bucket = await deps.getBucket();
  const [files] = await bucket.getFiles({ prefix });
  return files.map((f) => f.name);
}
