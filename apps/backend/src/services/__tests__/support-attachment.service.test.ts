/**
 * Support attachments (support tickets A1, slice B.2; milestone R10, S7, S8).
 *
 * The milestone's must-fail: PNG bytes labelled `image/jpeg` are refused,
 * because the stored type is what the bytes say, never the client's claim.
 * Also: each of the four signatures is recognised and nothing else is; the
 * decoded size is capped at the database CHECK's limit; the path is derived
 * from the caller and a fresh id and never returned; a failed upload
 * removes the staged row and is `STORAGE_UNAVAILABLE`; a storage fault's
 * message is fixed text, with the driver's error (which names the path,
 * the root, the bucket) kept in `cause` for the log and out of the message.
 *
 * Storage is the filesystem driver under a temp directory (the seam the
 * receipts tests use), the repository a recording double.
 */

import { describe, it, expect, afterAll } from 'bun:test';
import { mkdtemp, readFile, rm, stat } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import type { SupportAttachment } from '@my-eb-app/shared/schemas/support';
import { SUPPORT_ATTACHMENT_BYTES_MAX } from '@my-eb-app/shared/schemas/support';
import { REAL_STORAGE_DEPS } from '../object-storage.service';
import {
  attachmentExtension,
  attachmentObjectPath,
  createSupportAttachmentDeps,
  decodeAttachment,
  loadAttachment,
  sniffImageType,
  stageAttachment,
  STORAGE_FAULT_MESSAGES,
  SupportAttachmentError,
  type SupportAttachmentDeps,
} from '../support-attachment.service';
import type { SupportRepository } from '../../repositories/support.repository';

const PG_USER = '11111111-1111-4111-8111-111111111111';
const ATT_ID = '66666666-6666-4666-8666-666666666666';

/** Real-looking headers followed by padding, long enough for the 100-char base64 floor. */
function withHeader(header: number[], length = 120): Buffer {
  const bytes = Buffer.alloc(length, 0x41);
  Buffer.from(header).copy(bytes);
  return bytes;
}

const JPEG = withHeader([0xff, 0xd8, 0xff, 0xe0]);
const PNG = withHeader([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const WEBP = withHeader([
  ...Buffer.from('RIFF'),
  0x10,
  0x00,
  0x00,
  0x00,
  ...Buffer.from('WEBP'),
]);
const heic = (brand: string) =>
  withHeader([
    0x00,
    0x00,
    0x00,
    0x18,
    ...Buffer.from('ftyp'),
    ...Buffer.from(brand),
  ]);

const tempDirs: string[] = [];
afterAll(async () => {
  await Promise.all(
    tempDirs.map((d) => rm(d, { recursive: true, force: true })),
  );
});

describe('sniffImageType (S8)', () => {
  it('names each of the four types from its signature', () => {
    expect(sniffImageType(JPEG)).toBe('image/jpeg');
    expect(sniffImageType(PNG)).toBe('image/png');
    expect(sniffImageType(WEBP)).toBe('image/webp');
    for (const brand of [
      'heic',
      'heix',
      'hevc',
      'hevx',
      'heif',
      'mif1',
      'msf1',
    ]) {
      expect(sniffImageType(heic(brand))).toBe('image/heic');
    }
  });

  it('is null for anything else: a GIF, a PDF, a RIFF that is not WEBP, an ftyp that is a video, text, empty, too short', () => {
    expect(sniffImageType(withHeader([...Buffer.from('GIF89a')]))).toBeNull();
    expect(sniffImageType(withHeader([...Buffer.from('%PDF-1.4')]))).toBeNull();
    expect(
      sniffImageType(
        withHeader([
          ...Buffer.from('RIFF'),
          0,
          0,
          0,
          0,
          ...Buffer.from('WAVE'),
        ]),
      ),
    ).toBeNull();
    expect(sniffImageType(heic('mp42'))).toBeNull();
    expect(sniffImageType(Buffer.from('hello world, this is text'))).toBeNull();
    expect(sniffImageType(new Uint8Array(0))).toBeNull();
    expect(sniffImageType(new Uint8Array([0xff, 0xd8]))).toBeNull();
    expect(sniffImageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBeNull();
    expect(sniffImageType(Buffer.from('RIFF....WEB'))).toBeNull();
  });
});

describe('the derived path (spec §4)', () => {
  it('is support/{user}/{id}.{ext} with the extension from the sniffed type', () => {
    expect(attachmentExtension('image/jpeg')).toBe('jpg');
    expect(attachmentExtension('image/png')).toBe('png');
    expect(attachmentExtension('image/webp')).toBe('webp');
    expect(attachmentExtension('image/heic')).toBe('heic');
    expect(attachmentObjectPath(PG_USER, ATT_ID, 'image/jpeg')).toBe(
      `support/${PG_USER}/${ATT_ID}.jpg`,
    );
  });
});

describe('decodeAttachment (R10)', () => {
  it('returns the bytes, the sniffed type and the size when the claim matches', () => {
    const decoded = decodeAttachment({
      imageBase64: PNG.toString('base64'),
      mimeType: 'image/png',
    });
    expect(decoded.mime).toBe('image/png');
    expect(decoded.sizeBytes).toBe(PNG.length);
    expect(decoded.bytes.equals(PNG)).toBe(true);
  });

  it('refuses PNG bytes labelled jpeg: sniffing wins over the client type', () => {
    expect(() =>
      decodeAttachment({
        imageBase64: PNG.toString('base64'),
        mimeType: 'image/jpeg',
      }),
    ).toThrow(
      expect.objectContaining({
        name: 'SupportAttachmentError',
        code: 'ATTACHMENT_REJECTED',
        message: 'The image is image/png, not the declared image/jpeg',
      }),
    );
  });

  it('refuses bytes with no recognised signature', () => {
    const text = Buffer.from('x'.repeat(120));
    expect(() =>
      decodeAttachment({
        imageBase64: text.toString('base64'),
        mimeType: 'image/png',
      }),
    ).toThrow(expect.objectContaining({ code: 'ATTACHMENT_REJECTED' }));
  });

  it('refuses a string that is not base64 (a data URL prefix, whitespace, a stray character)', () => {
    const b64 = PNG.toString('base64');
    for (const bad of [
      `data:image/png;base64,${b64}`,
      `${b64.slice(0, 40)} ${b64.slice(40)}`,
      `${b64}!`,
    ]) {
      expect(() =>
        decodeAttachment({ imageBase64: bad, mimeType: 'image/png' }),
      ).toThrow(
        expect.objectContaining({
          code: 'ATTACHMENT_REJECTED',
          message: 'The image is not valid base64',
        }),
      );
    }
  });

  it('refuses more decoded bytes than the database CHECK allows, and accepts exactly the cap', () => {
    const over = withHeader(
      [0xff, 0xd8, 0xff],
      SUPPORT_ATTACHMENT_BYTES_MAX + 1,
    );
    expect(() =>
      decodeAttachment({
        imageBase64: over.toString('base64'),
        mimeType: 'image/jpeg',
      }),
    ).toThrow(
      expect.objectContaining({
        code: 'ATTACHMENT_REJECTED',
        message: `The image is larger than ${SUPPORT_ATTACHMENT_BYTES_MAX} bytes`,
      }),
    );
    const atCap = withHeader([0xff, 0xd8, 0xff], SUPPORT_ATTACHMENT_BYTES_MAX);
    expect(
      decodeAttachment({
        imageBase64: atCap.toString('base64'),
        mimeType: 'image/jpeg',
      }).sizeBytes,
    ).toBe(SUPPORT_ATTACHMENT_BYTES_MAX);
  });
});

interface RepoCalls {
  created: Array<{ pgUserId: string; input: unknown }>;
  deleted: Array<{ pgUserId: string; id: string }>;
}

function fakeRepository(calls: RepoCalls): SupportAttachmentDeps['repository'] {
  return {
    async createStagedAttachment(pgUserId, input) {
      calls.created.push({ pgUserId, input });
      const row: SupportAttachment = {
        id: input.id,
        ticketId: null,
        messageId: null,
        mime: input.mime,
        sizeBytes: input.sizeBytes,
        createdAt: '2026-09-05T10:00:00.000Z',
      };
      return row;
    },
    async deleteStagedAttachment(pgUserId, id) {
      calls.deleted.push({ pgUserId, id });
      return true;
    },
  };
}

async function tempStorage() {
  const dir = await mkdtemp(join(tmpdir(), 'support-att-'));
  tempDirs.push(dir);
  return {
    dir,
    storage: {
      getBucket: async () => {
        throw new Error('bucket unused');
      },
      storageDir: () => dir,
    },
  };
}

describe('stageAttachment (R10)', () => {
  it('inserts the staged row under the derived path, uploads the bytes there, and answers id, mime and size only', async () => {
    const { dir, storage } = await tempStorage();
    const calls: RepoCalls = { created: [], deleted: [] };
    const deps: SupportAttachmentDeps = {
      repository: fakeRepository(calls),
      storage,
      newId: () => ATT_ID,
    };

    const response = await stageAttachment(
      PG_USER,
      { imageBase64: WEBP.toString('base64'), mimeType: 'image/webp' },
      deps,
    );

    expect(calls.created).toEqual([
      {
        pgUserId: PG_USER,
        input: {
          id: ATT_ID,
          gcsPath: `support/${PG_USER}/${ATT_ID}.webp`,
          mime: 'image/webp',
          sizeBytes: WEBP.length,
        },
      },
    ]);
    expect(calls.deleted).toEqual([]);
    expect(response).toEqual({
      attachmentId: ATT_ID,
      mime: 'image/webp',
      sizeBytes: WEBP.length,
    });
    expect(JSON.stringify(response)).not.toContain('support/');
    const stored = await readFile(
      join(dir, `support/${PG_USER}/${ATT_ID}.webp`),
    );
    expect(stored.equals(WEBP)).toBe(true);

    // And the stream side reads the same bytes back by the row's path.
    const loaded = await loadAttachment(
      `support/${PG_USER}/${ATT_ID}.webp`,
      storage,
    );
    expect(loaded.equals(WEBP)).toBe(true);
  });

  it('rejects before touching the repository or storage when the bytes are refused', async () => {
    const { dir, storage } = await tempStorage();
    const calls: RepoCalls = { created: [], deleted: [] };

    await expect(
      stageAttachment(
        PG_USER,
        { imageBase64: PNG.toString('base64'), mimeType: 'image/jpeg' },
        { repository: fakeRepository(calls), storage, newId: () => ATT_ID },
      ),
    ).rejects.toMatchObject({ code: 'ATTACHMENT_REJECTED' });

    expect(calls.created).toEqual([]);
    await expect(stat(join(dir, 'support'))).rejects.toThrow();
  });

  it('removes the staged row and answers STORAGE_UNAVAILABLE when the upload fails', async () => {
    const calls: RepoCalls = { created: [], deleted: [] };
    const deps: SupportAttachmentDeps = {
      repository: fakeRepository(calls),
      storage: {
        getBucket: async () => {
          throw new Error('bucket unreachable');
        },
        storageDir: () => null,
      },
      newId: () => ATT_ID,
    };

    const error = await stageAttachment(
      PG_USER,
      { imageBase64: JPEG.toString('base64'), mimeType: 'image/jpeg' },
      deps,
    ).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(SupportAttachmentError);
    const fault = error as SupportAttachmentError;
    expect(fault.code).toBe('STORAGE_UNAVAILABLE');
    // The message is the fixed text; the driver's error is the cause.
    expect(fault.message).toBe(STORAGE_FAULT_MESSAGES.store);
    expect(fault.message).not.toContain('bucket unreachable');
    expect((fault.cause as Error).message).toBe('bucket unreachable');
    expect(calls.created).toHaveLength(1);
    expect(calls.deleted).toEqual([{ pgUserId: PG_USER, id: ATT_ID }]);
  });
});

describe('loadAttachment (S7)', () => {
  it('is still STORAGE_UNAVAILABLE when the staged-row cleanup itself throws (code review F3)', async () => {
    const calls: RepoCalls = { created: [], deleted: [] };
    const deps: SupportAttachmentDeps = {
      repository: {
        ...fakeRepository(calls),
        deleteStagedAttachment: async () => {
          throw new Error('db down');
        },
      },
      storage: {
        getBucket: async () => {
          throw new Error('bucket unreachable');
        },
        storageDir: () => null,
      },
      newId: () => ATT_ID,
    };
    const warns: string[] = [];
    const warn = console.warn;
    console.warn = (message: unknown) => {
      warns.push(String(message));
    };
    try {
      const error = await stageAttachment(
        PG_USER,
        { imageBase64: JPEG.toString('base64'), mimeType: 'image/jpeg' },
        deps,
      ).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(SupportAttachmentError);
      expect((error as SupportAttachmentError).code).toBe(
        'STORAGE_UNAVAILABLE',
      );
      expect(warns.some((w) => w.includes('could not be removed'))).toBe(true);
    } finally {
      console.warn = warn;
    }
  });

  it('is STORAGE_UNAVAILABLE with the fixed message when the object is missing: the path and the root stay in the cause', async () => {
    const { dir, storage } = await tempStorage();
    const objectPath = `support/${PG_USER}/${ATT_ID}.png`;

    const error = await loadAttachment(objectPath, storage).catch(
      (e: unknown) => e,
    );

    expect(error).toBeInstanceOf(SupportAttachmentError);
    const fault = error as SupportAttachmentError;
    expect(fault.code).toBe('STORAGE_UNAVAILABLE');
    expect(fault.message).toBe(STORAGE_FAULT_MESSAGES.read);
    expect(fault.message).not.toContain('support/');
    expect(fault.message).not.toContain(dir);
    expect(fault.message).not.toContain('ENOENT');
    // The filesystem driver's ENOENT names the absolute object path; it is
    // kept for the server log.
    const cause = fault.cause as Error & { code?: string };
    expect(cause.code).toBe('ENOENT');
    expect(cause.message).toContain(join(dir, objectPath));
  });
});

describe('createSupportAttachmentDeps', () => {
  it('wires the real storage driver and a uuid id generator around the given repository', () => {
    const repository = {} as SupportRepository;
    const deps = createSupportAttachmentDeps(repository);
    expect(deps.repository).toBe(repository);
    expect(deps.storage).toBe(REAL_STORAGE_DEPS);
    expect(deps.newId()).toMatch(/^[0-9a-f-]{36}$/);
    expect(deps.newId()).not.toBe(deps.newId());
  });
});
