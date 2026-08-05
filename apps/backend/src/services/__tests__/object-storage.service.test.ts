/**
 * Object storage I/O (recipe photos plan, slice P.3a).
 *
 * This code moved out of `receipt-image.service.ts` unchanged, and moving it
 * revealed that NOTHING had ever tested it: the receipt suites exercise the
 * sharp pipeline and the jobs inject these functions as collaborators, so the
 * bytes-moving layer itself was invisible. It was only ever covered by the e2e
 * capture flow, which depends entirely on the filesystem driver.
 *
 * Both drivers are tested here. The filesystem driver runs against a real temp
 * directory, because its whole job is producing real files at canonical paths.
 * The bucket driver runs against a hand-written double, injected through the
 * `deps` parameter rather than `mock.module`, which Bun applies process-wide and
 * which leaks into every later file in the run.
 */

import { describe, test, expect, beforeEach, afterEach } from 'bun:test';
import { mkdtemp, rm, mkdir, writeFile, readFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  uploadObjectPair,
  uploadObject,
  downloadObject,
  deleteObjects,
  deleteObjectsReporting,
  listObjectPaths,
  copyObject,
  REAL_STORAGE_DEPS,
  type ObjectStorageDeps,
} from '../object-storage.service';

let dir: string;

/** Deps pinned to the filesystem driver, independent of ambient env. */
const fsDeps = (): ObjectStorageDeps => ({
  storageDir: () => dir,
  getBucket: () => {
    throw new Error('bucket must not be reached when a storage dir is set');
  },
});

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'object-storage-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('filesystem driver', () => {
  test('uploadObjectPair writes both objects and creates missing directories', async () => {
    // The nested prefix matters: nothing pre-creates these directories in
    // production either, so a missing recursive mkdir fails only on the first
    // upload to a new budget.
    await uploadObjectPair(
      {
        imagePath: 'recipes/b1/r1/i1.jpg',
        thumbnailPath: 'recipes/b1/r1/i1_thumb.jpg',
      },
      Buffer.from('full'),
      Buffer.from('thumb'),
      fsDeps(),
    );

    expect((await readFile(join(dir, 'recipes/b1/r1/i1.jpg'))).toString()).toBe(
      'full',
    );
    expect(
      (await readFile(join(dir, 'recipes/b1/r1/i1_thumb.jpg'))).toString(),
    ).toBe('thumb');
  });

  test('uploadObject writes a single object', async () => {
    await uploadObject(
      'recipes/b1/r1/x.jpg',
      Buffer.from('one'),
      'image/jpeg',
      fsDeps(),
    );
    expect((await readFile(join(dir, 'recipes/b1/r1/x.jpg'))).toString()).toBe(
      'one',
    );
  });

  test('downloadObject round-trips the exact bytes', async () => {
    // Binary, not text: a driver that decoded to a string somewhere would pass
    // an ASCII round trip and corrupt real JPEGs.
    const bytes = Buffer.from([0xff, 0xd8, 0xff, 0x00, 0x01, 0xfe]);
    await uploadObject('recipes/bin.jpg', bytes, 'image/jpeg', fsDeps());
    expect(await downloadObject('recipes/bin.jpg', fsDeps())).toEqual(bytes);
  });

  test('deleteObjects removes what exists and tolerates what does not', async () => {
    await uploadObject(
      'recipes/a.jpg',
      Buffer.from('a'),
      'image/jpeg',
      fsDeps(),
    );

    await deleteObjects(
      ['recipes/a.jpg', 'recipes/never-existed.jpg'],
      fsDeps(),
    );

    expect(await listObjectPaths('recipes/', fsDeps())).toEqual([]);
  });

  test('deleteObjects on an empty list does nothing and does not touch the driver', async () => {
    // The early return runs before the driver is chosen, so this also proves an
    // empty queue drain cannot fail on a missing bucket.
    await deleteObjects([], {
      storageDir: () => {
        throw new Error('driver must not be consulted for an empty list');
      },
      getBucket: () => {
        throw new Error('bucket must not be consulted for an empty list');
      },
    });
  });

  test('deleteObjectsReporting counts a MISSING object as success', async () => {
    // This is the rule the outbox drain depends on: a missing object is the
    // desired end state, so reporting it as failure would keep the row forever
    // and retry until it hit the poison threshold.
    await uploadObject(
      'recipes/a.jpg',
      Buffer.from('a'),
      'image/jpeg',
      fsDeps(),
    );

    const outcomes = await deleteObjectsReporting(
      ['recipes/a.jpg', 'recipes/gone.jpg'],
      fsDeps(),
    );

    expect(outcomes).toEqual([
      { path: 'recipes/a.jpg', ok: true },
      { path: 'recipes/gone.jpg', ok: true },
    ]);
  });

  test('deleteObjectsReporting on an empty list returns an empty array', async () => {
    expect(await deleteObjectsReporting([], fsDeps())).toEqual([]);
  });

  test('listObjectPaths returns canonical prefixed paths, recursively', async () => {
    // The returned strings must be storage paths, not filesystem paths: the
    // sweep matches them against a pattern and joins them against DB rows, so a
    // leaked absolute path would fail the pattern and be deleted as an orphan.
    await mkdir(join(dir, 'recipes/b1/r1'), { recursive: true });
    await writeFile(join(dir, 'recipes/b1/r1/one.jpg'), 'x');
    await writeFile(join(dir, 'recipes/b1/r1/two.jpg'), 'y');
    await mkdir(join(dir, 'recipes/b2'), { recursive: true });
    await writeFile(join(dir, 'recipes/b2/three.jpg'), 'z');

    const paths = await listObjectPaths('recipes/', fsDeps());

    expect(paths.sort()).toEqual([
      'recipes/b1/r1/one.jpg',
      'recipes/b1/r1/two.jpg',
      'recipes/b2/three.jpg',
    ]);
  });

  test('listObjectPaths returns empty for a prefix that does not exist', async () => {
    // Not a throw: the sweep runs before any object of a new kind exists, and a
    // throw there would fail the whole weekly job.
    expect(await listObjectPaths('published/', fsDeps())).toEqual([]);
  });

  test('listObjectPaths does not cross into a sibling prefix', async () => {
    // The sweep DELETES anything under a scanned prefix that fails its pattern,
    // so a listing that reached into receipts/ while sweeping recipes/ would
    // destroy live receipt objects.
    await mkdir(join(dir, 'receipts/b1'), { recursive: true });
    await writeFile(join(dir, 'receipts/b1/r.jpg'), 'receipt');
    await mkdir(join(dir, 'recipes/b1'), { recursive: true });
    await writeFile(join(dir, 'recipes/b1/p.jpg'), 'photo');

    expect(await listObjectPaths('recipes/', fsDeps())).toEqual([
      'recipes/b1/p.jpg',
    ]);
  });
});

/** A minimal stand-in for the Firebase bucket, recording what it was asked. */
function fakeBucket(
  overrides: {
    failOn?: string;
    files?: string[];
    contents?: Buffer;
  } = {},
) {
  const saved: Array<{ path: string; contentType: string; bytes: Buffer }> = [];
  const deleted: Array<{ path: string; ignoreNotFound?: boolean }> = [];

  const bucket = {
    file(path: string) {
      return {
        save: async (
          data: Buffer,
          options: { contentType: string; resumable: boolean },
        ) => {
          saved.push({ path, contentType: options.contentType, bytes: data });
          // resumable:false matters for small objects; a resumable upload adds
          // a round trip per file and this path uploads two at a time.
          expect(options.resumable).toBe(false);
        },
        download: async (): Promise<[Buffer]> => [
          overrides.contents ?? Buffer.from('remote'),
        ],
        delete: async (options?: { ignoreNotFound?: boolean }) => {
          if (overrides.failOn === path) throw new Error('boom');
          deleted.push({ path, ignoreNotFound: options?.ignoreNotFound });
        },
      };
    },
    getFiles: async (options: { prefix: string }) => {
      const names = (overrides.files ?? []).filter((f) =>
        f.startsWith(options.prefix),
      );
      return [names.map((name) => ({ name }))] as [Array<{ name: string }>];
    },
  };

  const deps: ObjectStorageDeps = {
    storageDir: () => null, // forces the bucket branch
    getBucket: async () => bucket,
  };

  return { deps, saved, deleted };
}

describe('bucket driver', () => {
  test('uploadObjectPair saves both objects as JPEG', async () => {
    const { deps, saved } = fakeBucket();

    await uploadObjectPair(
      { imagePath: 'recipes/i.jpg', thumbnailPath: 'recipes/i_thumb.jpg' },
      Buffer.from('full'),
      Buffer.from('thumb'),
      deps,
    );

    expect(saved.map((s) => s.path).sort()).toEqual([
      'recipes/i.jpg',
      'recipes/i_thumb.jpg',
    ]);
    expect(saved.every((s) => s.contentType === 'image/jpeg')).toBe(true);
  });

  test('uploadObject honours the content type it was given', async () => {
    const { deps, saved } = fakeBucket();
    await uploadObject('recipes/x.webp', Buffer.from('w'), 'image/webp', deps);
    expect(saved[0]!.contentType).toBe('image/webp');
  });

  test('uploadObject defaults to JPEG', async () => {
    const { deps, saved } = fakeBucket();
    await uploadObject('recipes/x.jpg', Buffer.from('j'), undefined, deps);
    expect(saved[0]!.contentType).toBe('image/jpeg');
  });

  test('downloadObject returns the bucket contents', async () => {
    const { deps } = fakeBucket({ contents: Buffer.from('bytes') });
    expect((await downloadObject('recipes/x.jpg', deps)).toString()).toBe(
      'bytes',
    );
  });

  test('deleteObjects swallows a failure', async () => {
    // Fire-and-forget by design: the rows are already gone, and the orphan
    // sweep reclaims whatever this misses. It must not throw into its caller.
    const { deps } = fakeBucket({ failOn: 'recipes/bad.jpg' });
    await deleteObjects(['recipes/bad.jpg', 'recipes/ok.jpg'], deps);
  });

  test('deleteObjectsReporting reports a failure instead of swallowing it', async () => {
    const { deps } = fakeBucket({ failOn: 'recipes/bad.jpg' });

    const outcomes = await deleteObjectsReporting(
      ['recipes/ok.jpg', 'recipes/bad.jpg'],
      deps,
    );

    expect(outcomes[0]).toEqual({ path: 'recipes/ok.jpg', ok: true });
    expect(outcomes[1]!.ok).toBe(false);
    expect(outcomes[1]!.error).toContain('boom');
  });

  test('deleteObjectsReporting asks the bucket to ignore missing objects', async () => {
    // Without ignoreNotFound the SDK throws a 404 for an already-deleted
    // object, which the drain would record as a failure and retry forever.
    const { deps, deleted } = fakeBucket();
    await deleteObjectsReporting(['recipes/x.jpg'], deps);
    expect(deleted[0]!.ignoreNotFound).toBe(true);
  });

  test('listObjectPaths returns the bucket file names under the prefix', async () => {
    const { deps } = fakeBucket({
      files: ['recipes/a.jpg', 'recipes/b.jpg', 'receipts/c.jpg'],
    });
    expect(await listObjectPaths('recipes/', deps)).toEqual([
      'recipes/a.jpg',
      'recipes/b.jpg',
    ]);
  });
});

describe('REAL_STORAGE_DEPS', () => {
  const saved = process.env.RECEIPT_STORAGE_DIR;
  afterEach(() => {
    if (saved === undefined) delete process.env.RECEIPT_STORAGE_DIR;
    else process.env.RECEIPT_STORAGE_DIR = saved;
  });

  test('storageDir reflects RECEIPT_STORAGE_DIR, and empty means the bucket', () => {
    // The env var keeps its receipt-era name because the e2e harness and CI
    // already set it. Production leaves it unset, which selects the bucket, so
    // an empty string must NOT be read as "use the filesystem at /".
    process.env.RECEIPT_STORAGE_DIR = '/tmp/some-dir';
    expect(REAL_STORAGE_DEPS.storageDir()).toBe('/tmp/some-dir');

    process.env.RECEIPT_STORAGE_DIR = '';
    expect(REAL_STORAGE_DEPS.storageDir()).toBeNull();

    delete process.env.RECEIPT_STORAGE_DIR;
    expect(REAL_STORAGE_DEPS.storageDir()).toBeNull();
  });

  test('getBucket returns a real Firebase bucket handle', async () => {
    // firebase-admin hands back a lazy handle without contacting anything, so
    // this resolves even with no credentials. The point is that the default
    // deps are wired to the real client and satisfy the interface the driver
    // calls: a typo here would surface only in production, where the
    // filesystem driver is off and nothing else exercises this path.
    const bucket = await REAL_STORAGE_DEPS.getBucket();
    expect(typeof bucket.file).toBe('function');
    expect(typeof bucket.getFiles).toBe('function');
  });
});

describe('filesystem driver failure reporting', () => {
  test('deleteObjectsReporting reports a genuine failure rather than claiming success', async () => {
    // `rm` with force:true treats a MISSING path as success, so the only way to
    // provoke a real failure is a path that exists and cannot be removed by a
    // non-recursive delete: a non-empty directory. The drain depends on this
    // branch existing, because a failure reported as success deletes the queue
    // row and orphans the object permanently.
    await mkdir(join(dir, 'recipes/stuck'), { recursive: true });
    await writeFile(join(dir, 'recipes/stuck/child.jpg'), 'x');

    const outcomes = await deleteObjectsReporting(['recipes/stuck'], fsDeps());

    expect(outcomes[0]!.path).toBe('recipes/stuck');
    expect(outcomes[0]!.ok).toBe(false);
    expect(outcomes[0]!.error).toBeTruthy();
  });
});

describe('copyObject (publishing copies photos, P.9a decision 8)', () => {
  test('duplicates the bytes at the destination and leaves the source in place', async () => {
    // Publishing COPIES rather than references, so the publisher deleting their
    // original afterwards cannot change what a reader of the published page
    // sees. The source surviving is half of that guarantee.
    const bytes = Buffer.from([0xff, 0xd8, 0xff, 0x00, 0x10, 0x42]);
    await uploadObject('recipes/b/r/img.jpg', bytes, 'image/jpeg', fsDeps());

    await copyObject('recipes/b/r/img.jpg', 'published/p/img.jpg', fsDeps());

    expect(await downloadObject('published/p/img.jpg', fsDeps())).toEqual(
      bytes,
    );
    expect(await downloadObject('recipes/b/r/img.jpg', fsDeps())).toEqual(
      bytes,
    );
  });

  test('creates the destination directory tree', async () => {
    // The published prefix does not exist until the first publish into it.
    await uploadObject(
      'recipes/b/r/img.jpg',
      Buffer.from('x'),
      'image/jpeg',
      fsDeps(),
    );
    await copyObject(
      'recipes/b/r/img.jpg',
      'published/brand/new/img.jpg',
      fsDeps(),
    );
    expect(
      (
        await downloadObject('published/brand/new/img.jpg', fsDeps())
      ).toString(),
    ).toBe('x');
  });

  test('THROWS when the source is missing, rather than writing an empty object', async () => {
    // A caller copying a gallery has to learn one did not arrive; silently
    // producing a zero-byte object would publish a broken picture instead.
    await expect(
      copyObject('recipes/b/r/gone.jpg', 'published/p/gone.jpg', fsDeps()),
    ).rejects.toThrow();
    await expect(
      downloadObject('published/p/gone.jpg', fsDeps()),
    ).rejects.toThrow();
  });

  test('moves bytes through the bucket driver too', async () => {
    const saved: Array<{ path: string; data: Buffer }> = [];
    const bytes = Buffer.from('bucket-bytes');
    const deps: ObjectStorageDeps = {
      storageDir: () => null,
      getBucket: async () => ({
        file: (path: string) => ({
          save: async (data: Buffer) => {
            saved.push({ path, data });
          },
          download: async () => [bytes] as [Buffer],
          delete: async () => undefined,
        }),
        getFiles: async () => [[]] as [Array<{ name: string }>],
      }),
    };

    await copyObject('recipes/b/r/img.jpg', 'published/p/img.jpg', deps);

    expect(saved).toEqual([{ path: 'published/p/img.jpg', data: bytes }]);
  });
});
