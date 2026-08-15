/**
 * The product-record client (barcode identity C.5; R11, R13).
 *
 * The transport is stubbed at `ApiClient`, so each test states what the SERVER
 * answered and asserts what the client did with it. What the server's answer
 * MEANS - whose record row it came from, the person's before their budget's -
 * is SQL, proved against a real Postgres in C.2's integration suite.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockRequest } = vi.hoisted(() => ({ mockRequest: vi.fn() }));

vi.mock('@/services/api/ApiClient', () => ({
  ApiClient: { getInstance: () => ({ request: mockRequest }) },
}));

import { productRecordService } from './productRecord.service';

/** Coca-Cola, whose check digit holds (gtin ground truth section 2). */
const COKE = '00049000028911';
const BUDGET = 'budget-1';

beforeEach(() => {
  mockRequest.mockReset();
});

describe('isFrontOfPackagePhotographed: the ask before the capture (R11)', () => {
  it('asks the budget being scanned in, keyed on the barcode', async () => {
    mockRequest.mockResolvedValue({ photographed: true });

    expect(
      await productRecordService.isFrontOfPackagePhotographed(BUDGET, COKE),
    ).toBe(true);
    // The budget is in the question because it is what lets a household
    // member's photograph answer for this member.
    expect(mockRequest).toHaveBeenCalledWith(
      'GET',
      `/api/budgets/${BUDGET}/receipts/product-records/${COKE}`,
      undefined,
      { correlationId: undefined },
    );
  });

  it('reports a trade item nobody has photographed as needing one', async () => {
    mockRequest.mockResolvedValue({ photographed: false });
    expect(
      await productRecordService.isFrontOfPackagePhotographed(BUDGET, COKE),
    ).toBe(false);
  });

  it('treats a FAILED lookup as already photographed, never as new', async () => {
    // A false answer is what makes the camera ask for a photo, so a network
    // failure reported as false would ask a shopper to photograph a package
    // their household already has - the exact second capture R11 removes. The
    // scan still records; it simply carries no photograph, which is the same
    // state as a user who declined (B8).
    mockRequest.mockRejectedValue(new Error('offline'));
    expect(
      await productRecordService.isFrontOfPackagePhotographed(BUDGET, COKE),
    ).toBe(true);
  });
});

describe('recordScannedProduct: the write (R2, R13)', () => {
  it('posts the facts to the line the barcode was scanned on', async () => {
    mockRequest.mockResolvedValue({ record: { id: 'rec-1', gtin: COKE } });

    const record = await productRecordService.recordScannedProduct(
      BUDGET,
      'receipt-1',
      7,
      { gtin: COKE, gtinSrc: 'decoder_verified' },
      { correlationId: 'corr-9' },
    );

    expect(record).toEqual({ id: 'rec-1', gtin: COKE });
    expect(mockRequest).toHaveBeenCalledWith(
      'POST',
      `/api/budgets/${BUDGET}/receipts/receipt-1/lines/7/product-record`,
      { gtin: COKE, gtinSrc: 'decoder_verified' },
      { correlationId: 'corr-9' },
    );
  });

  it('carries the photograph as bytes, and never a location for it', async () => {
    mockRequest.mockResolvedValue({ record: { id: 'rec-1' } });

    await productRecordService.recordScannedProduct(BUDGET, 'receipt-1', 1, {
      gtin: COKE,
      gtinSrc: 'decoder_verified',
      photoData: { base64: 'AAAA', mimeType: 'image/jpeg' },
    });

    const body = mockRequest.mock.calls[0][2] as Record<string, unknown>;
    expect(body.photoData).toEqual({ base64: 'AAAA', mimeType: 'image/jpeg' });
    // The address is derived on the server from a PostgreSQL user id, which is
    // not a value this side of the app holds.
    expect(body.photo).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain('products/');
  });
});

describe('listForReceipt: what each line already resolves to (R4, C.6)', () => {
  it('reads the receipt’s product records, keyed by line number', async () => {
    mockRequest.mockResolvedValue({
      products: [
        { line: 1, rec: { id: 'rec-1', gtin: COKE, photoSrc: 'camera_read' } },
      ],
    });

    const products = await productRecordService.listForReceipt(
      BUDGET,
      'receipt-1',
      { correlationId: 'corr-3' },
    );

    expect(products).toEqual([
      { line: 1, rec: { id: 'rec-1', gtin: COKE, photoSrc: 'camera_read' } },
    ]);
    expect(mockRequest).toHaveBeenCalledWith(
      'GET',
      `/api/budgets/${BUDGET}/receipts/receipt-1/product-records`,
      undefined,
      { correlationId: 'corr-3' },
    );
  });

  it('THROWS on failure rather than answering "no products"', async () => {
    // The caller decides what a failed read means for its screen, and for a
    // review page that is "no thumbnails" - never "this receipt has nothing on
    // it", which is what an empty answer here would have every consumer show.
    mockRequest.mockRejectedValue(new Error('offline'));
    await expect(
      productRecordService.listForReceipt(BUDGET, 'receipt-1'),
    ).rejects.toThrow('offline');
  });
});
