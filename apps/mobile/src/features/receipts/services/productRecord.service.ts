/**
 * The product-record client (barcode identity C.5, R13; photo-first capture
 * C.2, P1, P3, P7).
 *
 * The photo-first capture flow is two requests in a fixed order:
 *
 *   1. `readPackageFront` sends ONE photograph of the front of a package and
 *      gets back what the model read off it (name, size, pack count), the id
 *      of the read the server is HOLDING, and when that read stops being
 *      usable. The person confirms or edits the values in the camera.
 *   2. `recordScannedProduct` writes what the barcode said, and carries the
 *      capture with it: the SAME photograph again, the read id, and the
 *      confirmed values. The server hashes the bytes, matches them to the held
 *      read, and derives every provenance itself (a confirmed value equal to
 *      the read is `camera_read`, anything else is `typed`). Without a
 *      capture it is the barcode-only write (D2).
 *
 * THE CLIENT NEVER STATES WHERE A VALUE CAME FROM. `RecordProductScanRequest`
 * is strict and carries no `nmSrc` or `sizeSrc`; the server refuses a body
 * that tries (P3), because a client-claimed `camera_read` is exactly the value
 * that decides what may leave a budget (B10).
 *
 * NO OBJECT PATH AND NO USER ID CROSSES THIS SEAM in either direction. The
 * photograph's address is derived on the server from the PostgreSQL user id and
 * the trade item, neither of which a client holds, so this module sends the
 * image and never a location for it.
 *
 * The "is this product already photographed" ask the barcode identity milestone
 * shipped is gone (P7): the flow photographs first, so there is no moment at
 * which the camera needs that answer.
 */

import { ApiClient } from '@/services/api/ApiClient';
import type { CapturedStill } from '../utils/cameraCapture';
import type {
  PackageReadResult,
  ReceiptProductRecord,
  RecordProductScanRequest,
} from '@my-eb-app/shared/schemas/budget-tracker';
import type { ApiCallOptions } from '@/core/hooks/useApiRequest';

/**
 * One receipt line and the trade item it resolves to, as the receipt's
 * product-record read returns it.
 *
 * `photo` is absent by construction: the read stopped carrying the object path
 * in C.6, and `Omit` is what stops a consumer being written against a field the
 * server no longer sends.
 */
export interface ReceiptLineProductRecord {
  /** The printed line's number on this receipt, not its id. */
  line: number;
  rec: Omit<ReceiptProductRecord, 'photo'>;
}

class ProductRecordService {
  private apiClient = ApiClient.getInstance();

  /**
   * Read the front of a package (P1): the model's name, size and pack count,
   * the held read's id, and its expiry.
   *
   * `CapturedStill` is already `{ base64, mimeType }`, which is the wire shape
   * of a photograph, so the camera's own result travels unchanged. THROWS on
   * failure (a spent AI budget or the daily photo cap answers 429 with the
   * server's own words, a model that could not read the package answers 502);
   * the caller offers "Try again" or "Continue without details", and a capture
   * that continues without a read is written with every value typed.
   */
  async readPackageFront(
    budgetId: string,
    photo: CapturedStill,
    opts?: ApiCallOptions,
  ): Promise<PackageReadResult> {
    return this.apiClient.request<PackageReadResult>(
      'POST',
      `/api/budgets/${budgetId}/receipts/package-reads`,
      { photoData: photo },
      { correlationId: opts?.correlationId },
    );
  }

  /**
   * The trade item each line of one receipt already resolves to, with no second
   * scan (R4), for the rows a review screen is about to show.
   *
   * KEYED BY LINE NUMBER, which is what the server pairs on; a caller wanting
   * line IDs maps them through the rows it already loaded.
   *
   * NO OBJECT PATH COMES BACK (C.6). A record that has a photograph says so
   * with `photoSrc`, and the photograph itself is fetched by TRADE ITEM
   * through `receiptApiService.getProductPhotoUrl`. The address is under the
   * photographer's prefix and is never a value a client holds - the same rule
   * that keeps `recordScannedProduct` sending bytes rather than a location.
   *
   * THROWS on failure rather than answering empty. The caller decides what a
   * failed read means for its screen, and for a review page that is "no
   * thumbnails", never "this receipt has no products".
   */
  async listForReceipt(
    budgetId: string,
    receiptId: string,
    opts?: ApiCallOptions,
  ): Promise<ReceiptLineProductRecord[]> {
    const { products } = await this.apiClient.request<{
      products: ReceiptLineProductRecord[];
    }>(
      'GET',
      `/api/budgets/${budgetId}/receipts/${receiptId}/product-records`,
      undefined,
      { correlationId: opts?.correlationId },
    );
    return products;
  }

  /**
   * Bind one trade item to the receipt line a barcode was scanned on, with the
   * capture when the session took one (P3, P4) and the "use the package name"
   * answer when the person gave it (P6).
   */
  async recordScannedProduct(
    budgetId: string,
    receiptId: string,
    lineNo: number,
    request: RecordProductScanRequest,
    opts?: ApiCallOptions,
  ): Promise<ReceiptProductRecord> {
    const { record } = await this.apiClient.request<{
      record: ReceiptProductRecord;
    }>(
      'POST',
      `/api/budgets/${budgetId}/receipts/${receiptId}/lines/${lineNo}/product-record`,
      request,
      { correlationId: opts?.correlationId },
    );
    return record;
  }
}

export const productRecordService = new ProductRecordService();
