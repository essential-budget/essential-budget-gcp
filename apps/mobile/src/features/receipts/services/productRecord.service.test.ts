/**
 * The product-record client (barcode identity C.5, R13; photo-first capture
 * C.2, P1, P3, P7).
 *
 * The transport is stubbed at `ApiClient`, so each test states what the SERVER
 * answered and asserts what the client sent and did with it. What the answer
 * MEANS (which held read a capture matches, whose record row a line resolves
 * to) is decided in SQL and proved against a real Postgres in the backend's
 * integration suites.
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
const PHOTO = { base64: 'AAAA', mimeType: 'image/jpeg' } as const;

beforeEach(() => {
  mockRequest.mockReset();
});

describe('readPackageFront: the read that is held (P1)', () => {
  it('posts ONE photograph to the budget being scanned in and returns the held read', async () => {
    const result = {
      readId: '4d1a2f7c-6d0e-4b0e-9a1a-2f6f1e0c9b11',
      facts: {
        nm: 'Coke Zero',
        sizeQuantity: 12,
        sizeUnit: 'floz',
        packCount: 12,
      },
      expiresAt: '2026-08-16T12:00:00.000Z',
    };
    mockRequest.mockResolvedValue(result);

    expect(
      await productRecordService.readPackageFront(BUDGET, PHOTO, {
        correlationId: 'corr-1',
      }),
    ).toEqual(result);
    // The photograph rides as BYTES under `photoData`, the shape the read route
    // validates; the budget is in the path because the read is edit-gated on
    // it and held under it.
    expect(mockRequest).toHaveBeenCalledWith(
      'POST',
      `/api/budgets/${BUDGET}/receipts/package-reads`,
      { photoData: PHOTO },
      { correlationId: 'corr-1' },
    );
  });

  it('THROWS on failure rather than answering an empty read', async () => {
    // The camera decides what a failed read means: it offers "Try again" or
    // "Continue without details". A client that swallowed the failure and
    // answered nulls would look exactly like a package the model read nothing
    // off, and the person would never be told to try again.
    mockRequest.mockRejectedValue(new Error('offline'));
    await expect(
      productRecordService.readPackageFront(BUDGET, PHOTO),
    ).rejects.toThrow('offline');
  });
});

describe('recordScannedProduct: the write (R2, R13, P3)', () => {
  it('posts the barcode-only request to the line the barcode was scanned on', async () => {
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

  it('carries the capture as the request states it: bytes, the read id and the confirmed values, never a location or a provenance', async () => {
    mockRequest.mockResolvedValue({ record: { id: 'rec-1' } });

    await productRecordService.recordScannedProduct(BUDGET, 'receipt-1', 1, {
      gtin: COKE,
      gtinSrc: 'decoder_verified',
      capture: {
        photoData: PHOTO,
        readId: '4d1a2f7c-6d0e-4b0e-9a1a-2f6f1e0c9b11',
        nm: 'Coke Zero',
        sizeQuantity: 12,
        sizeUnit: 'floz',
        packCount: 12,
      },
      replaceLineName: true,
    });

    const body = mockRequest.mock.calls[0][2] as Record<string, unknown>;
    expect(body.capture).toEqual({
      photoData: PHOTO,
      readId: '4d1a2f7c-6d0e-4b0e-9a1a-2f6f1e0c9b11',
      nm: 'Coke Zero',
      sizeQuantity: 12,
      sizeUnit: 'floz',
      packCount: 12,
    });
    expect(body.replaceLineName).toBe(true);
    // The address is derived on the server from a PostgreSQL user id, which is
    // not a value this side of the app holds; and where a value came from is
    // the server's to derive, never the client's to claim.
    expect(body.photo).toBeUndefined();
    expect(body.photoData).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain('products/');
    expect(JSON.stringify(body)).toContain('"gtinSrc"');
    expect(JSON.stringify(body)).not.toContain('nmSrc');
    expect(JSON.stringify(body)).not.toContain('sizeSrc');
  });

  it('has no "already photographed" ask any more (P7)', () => {
    // The flow photographs first, so nothing needs that answer; the method,
    // its route and its seam are deleted rather than left as dead code.
    expect(
      (productRecordService as unknown as Record<string, unknown>)
        .isFrontOfPackagePhotographed,
    ).toBeUndefined();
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
