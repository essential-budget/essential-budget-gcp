/**
 * Tax-report image ZIP export (receipt plan 1, 7.10) - the deductible-export
 * format that previously had no test. Asserts the archive: one entry per
 * DISTINCT deductible receipt (a receipt with several deductible lines appears
 * once), named `{budgetId}-{receiptId}.jpg`; receipts with no stored image are
 * skipped; an unreadable/missing object is skipped, never failing the archive
 * (the image-unavailable rule, 7.11).
 */

import { describe, it, expect, mock } from 'bun:test';
import JSZip from 'jszip';
import type { TaxReport } from '../receipt-tax-report.service';

// db/config reads DATABASE_URL at import time (the service chain pulls it in);
// taxReportImagesZip never queries, so a placeholder URL is never dialed.
process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.FIREBASE_PROJECT_ID ||= 'test';

// The only receipt-image.service export the tax-report service uses.
mock.module('../receipt-image.service', () => ({
  downloadReceiptImage: async (path: string) => {
    if (path === 'good/r1.jpg') return Buffer.from('FAKE-JPEG-BYTES');
    throw new Error('object not found'); // r3's path: unreadable -> skipped
  },
}));

const { taxReportImagesZip } = await import('../receipt-tax-report.service');

const line = (receiptId: string) =>
  ({
    receiptId,
    amountCents: 100,
    allocatedTaxCents: 0,
  }) as unknown as TaxReport['lines'][number];

describe('taxReportImagesZip', () => {
  it('zips one image per distinct receipt, skipping missing/unreadable ones', async () => {
    const report = {
      lines: [line('r1'), line('r1'), line('r2'), line('r3')],
    } as unknown as TaxReport;

    const imagePaths: Record<string, string | null> = {
      r1: 'good/r1.jpg', // present + readable -> included
      r2: null, // no stored image -> skipped
      r3: 'missing/r3.jpg', // path present but download throws -> skipped
    };
    const loadImagePath = async (id: string) => imagePaths[id] ?? null;

    const buf = await taxReportImagesZip(report, 'bud', loadImagePath);
    const zip = await JSZip.loadAsync(buf);
    const names = Object.keys(zip.files).sort();

    // r1 only (deduped across its two lines); r2/r3 skipped, archive still built.
    expect(names).toEqual(['bud-r1.jpg']);
    expect(await zip.file('bud-r1.jpg')!.async('text')).toBe('FAKE-JPEG-BYTES');
  });

  it('produces a valid empty archive when no receipt has an image', async () => {
    const report = { lines: [line('r2')] } as unknown as TaxReport;
    const buf = await taxReportImagesZip(report, 'bud', async () => null);
    const zip = await JSZip.loadAsync(buf);
    expect(Object.keys(zip.files)).toHaveLength(0);
  });
});
