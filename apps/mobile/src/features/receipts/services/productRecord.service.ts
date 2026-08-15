/**
 * The product-record client (barcode identity milestone, slice C.5; R11, R13).
 *
 * Two calls, and the ORDER BETWEEN THEM IS THE REQUIREMENT, not a convenience:
 *
 *   1. `isFrontOfPackagePhotographed` asks, while the camera is still open and
 *      the package is still in the user's hand, whether this trade item's front
 *      has already been photographed for them. A new product asks for the
 *      photo; one already visible to the scanner is decode only, no flip and no
 *      second capture (R11).
 *   2. `recordScannedProduct` writes what the barcode said, and carries the
 *      photograph as BYTES when one was taken.
 *
 * THE ASK MUST PRECEDE THE WRITE. Both server-side lookups resolve the person's
 * own record row before their budget's, so the moment a second household member
 * records a decode-only scan, their own photo-less row outranks the budget's
 * photographed row and a product that WAS visible reads as new. Asking first is
 * what makes the second member's scan decode-only; asking afterwards would ask
 * them to photograph a package their household has already photographed.
 *
 * NO OBJECT PATH AND NO USER ID CROSSES THIS SEAM in either direction. The
 * photograph's address is derived on the server from the PostgreSQL user id and
 * the trade item, neither of which a client holds, so this module sends the
 * image and never a location for it.
 */

import { ApiClient } from '@/services/api/ApiClient';
import type { CapturedStill } from '../utils/cameraCapture';
import type {
  ReceiptProductRecord,
  ReceiptProductRecordFacts,
} from '@my-eb-app/shared/schemas/budget-tracker';
import type { ApiCallOptions } from '@/core/hooks/useApiRequest';

/**
 * What a scan may send: the shared facts contract minus the two fields the
 * client cannot know, plus the photograph itself. `CapturedStill` is already
 * `{ base64, mimeType }`, which is the wire shape, so the camera's own result
 * travels unchanged rather than through a second type that says the same thing.
 */
export type ScannedProductFacts = Omit<
  ReceiptProductRecordFacts,
  'photo' | 'photoSrc'
> & { photoData?: CapturedStill };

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
   * Has the front of this package already been photographed for this scanner:
   * by them, or by anyone in the budget they are scanning in (R11)?
   *
   * A false answer is what makes the camera ask for the photo, so a FAILED
   * lookup must not be reported as false: that would ask a shopper to
   * photograph a package the household already has, which is precisely the
   * second capture R11 exists to prevent. A failure is therefore treated as
   * "already photographed" - the scan still records, it simply carries no
   * photograph, which is the same state as a user who declined (B8).
   */
  async isFrontOfPackagePhotographed(
    budgetId: string,
    gtin: string,
    opts?: ApiCallOptions,
  ): Promise<boolean> {
    try {
      const { photographed } = await this.apiClient.request<{
        photographed: boolean;
      }>(
        'GET',
        `/api/budgets/${budgetId}/receipts/product-records/${gtin}`,
        undefined,
        { correlationId: opts?.correlationId },
      );
      return photographed;
    } catch {
      return true;
    }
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

  /** Bind one trade item to the receipt line a barcode was scanned on. */
  async recordScannedProduct(
    budgetId: string,
    receiptId: string,
    lineNo: number,
    facts: ScannedProductFacts,
    opts?: ApiCallOptions,
  ): Promise<ReceiptProductRecord> {
    const { record } = await this.apiClient.request<{
      record: ReceiptProductRecord;
    }>(
      'POST',
      `/api/budgets/${budgetId}/receipts/${receiptId}/lines/${lineNo}/product-record`,
      facts,
      { correlationId: opts?.correlationId },
    );
    return record;
  }
}

export const productRecordService = new ProductRecordService();
