/**
 * New versus known product, in a real browser (barcode identity C.5, R11).
 *
 * WHAT THIS PROVES THAT THE UNIT SUITE CANNOT. In jsdom the answer to "has
 * this package already been photographed?" is whatever a mock was told to say.
 * Here it is decided by the real route, the real repository read and the real
 * `receipt_product_records` rows, and the photograph is filed by the real
 * sharp pipeline into the real object store. The loop is the point: the FIRST
 * scan of a trade item is asked for its front, and the SECOND scan of the same
 * barcode is asked for nothing, because the first one's photograph is now
 * there to be found.
 *
 * THE HOUSEHOLD HALF IS NOT DRIVEN HERE, and that is a boundary rather than an
 * omission. Two members of one shared budget would need a second seeded
 * account with edit permission on the receipts sandbox, which belongs to the
 * seed script. What makes a household member's photograph answer for another
 * member is one SQL read - `findStoredPhoto` taking the person's row before
 * the budget's - and it is proved against a real Postgres in C.2's
 * `integration-tests/receipt-product-photo.test.ts`, over the route in
 * `integration-tests/receipt-product-scan-route.test.ts`, and at the handler
 * boundary in the route unit tests, where a budget-owned answer (`mine: false`)
 * reads as "already photographed". This spec proves the half those cannot: the
 * camera in front of a person obeys that answer.
 *
 * THE CAMERA and THE BARCODE are B.3's, deliberately: the same canvas
 * `captureStream` stub and the same verified UPC-A symbol, so this spec adds no
 * asset and no second way of faking a camera. `product A` is UPC-A
 * 012345000065, GTIN 00012345000065.
 *
 * Runs against the stubbed parse (E2E_STUB_PARSE=1): zero AI spend, and the
 * receipt is itemized the moment it opens.
 *
 * THIS SPEC NEEDS A RESET DATABASE, which every `bun run test:e2e*` entry point
 * gives it and a bare `playwright test` does not. A product record outlives the
 * receipt it was scanned on - `findStoredPhoto` asks about a trade item and a
 * person, not a receipt - so the photograph the first half files is exactly what
 * makes a SECOND bare run see product A as already known, and the first half
 * then fails for the one reason that is not a bug. Re-run it as
 * `./scripts/database/e2e/reset-e2e-db.sh && npx playwright test ...`.
 */

import { resolve } from 'path';
import { test, expect } from '../../fixtures/auth.fixture';
import { RECEIPTS_BUDGET_ID } from '../../fixtures/test-users';

const FIXTURE_IMAGE = resolve(__dirname, '../../fixtures/receipt-sample.jpg');

/** UPC-A 012345000065 -> GTIN 00012345000065 (B.3's verified symbol). */
const BARCODE_A_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAcQAAADcCAAAAADLxo6BAAAE4ElEQVR4XmP8z0AYMAKVgNTBaJgORigDXQ5ZHKQEWR86mwHJbGSXIJtJyF6YGcjuwqafEckCmL8ZsdhPTTls4YYtTBiwhCW6v3HFFBPDKBjyITAaicMgEY9G4mgkjpbFgyEERnPiaE4czYmjOXE0DVAlBEaL09HidDQrjRano2lgtDgdTQOQEBitE0frxNG8MFonjqaB0TpxNA2M1onDJg2MNmxGGzajBdpow2Y0DYw2bEbTwGjDZrRhM5oLBk8IjLZOR1uno/lxtHU6mgZGW6ejaWC0dTraOh3NBaOt09E0QMUQGO1iDIPkNBqJo5E4WiqO9hNH08BoP3E0DUBCYLROHK0TR/PCaJ04mgZG68TRNDBaJw6bNDDasBlt2IwWaKMNm9E0MNqwGU0Dow2b0YbNaC4YPCEw2jodbZ2O5sfR1uloGhhtnY6mgdHW6WjrdDQXjLZOR9MAFUNgtIsx2sUYzVCDIQRGc+JoThzNiaM5cTQNjHb2R9MAJARG68TROnE0L4zWiaNpYLROHE0Do3XisEkDow2b0YbNaIE22rAZTQOjDZvRNDDasBlt2IzmgsETAqOt09HW6Wh+HG2djqaB0dbpaBoYbZ2Otk5Hc8Fo63Q0DVAxBEa7GKNdjNEMNRhCYDQnjubE0Zw4mhNH08BoZ380DUBCYLROHK0TR/PCaJ04mgZG68TRNDBaJw6bNDDasBlt2IwWaKMNm9E0MNqwGU0Dow2b0YbNaC4YPCEw2jodbZ2O5sfR1uloGhhtnY6mgdHW6WjrdDQXjLZOR9MAFUNgtIsx2sUYzVCDIQRGc+JoThzNiaM5cTQNjHb2R9MAJARG68TROnE0L4zWiaNpYLROHE0Do3XisEkDow2b0YbNaIE22rAZTQOjDZvRNDDasBlt2IzmgsETAqOt09HW6Wh+HG2djqaB0dbpaBoYbZ2Otk5Hc8Fo63Q0DVAxBEa7GKNdjNEMNRhCYDQnjubE0Zw4mhNH08BoZ380DUBCYLROHK0TR/PCaJ04mgZG68TRNDBaJw6bNDDasBlt2IwWaKMNm9E0MNqwGU0Dow2b0YbNaC4YPCEw2jodbZ2O5sfR1uloGhhtnY6mgdHW6WjrdDQXjLZOR9MAFUNgtIsx2sUYzVCDIQRGc+IwSIcstPDDfzRDkfnEsGHaYWqJNQ9dHwMedxCyAySPy35S5f7TOKGM5sTROnG0ThytE0fTAFVCYLQ4HS1OR7PSaHE6mgZGi9PRNAAJgdE6cbROHM0Lo3XiaBoYrRNH08BonThs0sBow2a0YTNaoI02bEbTwGjDZjQNjDZsRhs2o7lg8ITAaOt0GKRGAIknNKWMbG9EAAAAAElFTkSuQmCC';

/**
 * The camera the test can hold a package up to: B.3's stub, verbatim in
 * behaviour - a canvas repainted on an interval, handed out as a real
 * MediaStream by a `getUserMedia` that counts how often it was asked.
 */
function installFakeCamera() {
  const canvas = document.createElement('canvas');
  canvas.width = 1280;
  canvas.height = 720;
  const context = canvas.getContext('2d')!;
  let current: HTMLImageElement | null = null;

  const paint = () => {
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    if (!current) return;
    const width = canvas.width * 0.8;
    const height = width * (current.height / current.width);
    context.drawImage(
      current,
      (canvas.width - width) / 2,
      (canvas.height - height) / 2,
      width,
      height,
    );
  };
  paint();
  window.setInterval(paint, 100);

  const target = window as unknown as {
    __cameraOpens: number;
    __showPackage: (src: string) => Promise<void>;
  };
  target.__cameraOpens = 0;
  target.__showPackage = (src: string) =>
    new Promise<void>((done) => {
      const image = new Image();
      image.onload = () => {
        current = image;
        paint();
        done();
      };
      image.src = src;
    });

  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: {
      getUserMedia: async () => {
        target.__cameraOpens += 1;
        return (
          canvas as HTMLCanvasElement & {
            captureStream: (fps: number) => MediaStream;
          }
        ).captureStream(15);
      },
    },
  });
}

test.describe('New versus known product', () => {
  test('asks a new product for its front photo, and never asks for the same barcode twice', async ({
    authedPage,
  }) => {
    await authedPage.addInitScript(installFakeCamera);

    // --- Onto a receipt's detail page (the stubbed parse makes it fast) ---
    await authedPage.goto(`/tracker/budget/${RECEIPTS_BUDGET_ID}/receipts`);
    await expect(
      authedPage.locator('[data-testid="scan-fab"]:visible'),
    ).toBeVisible({ timeout: 10000 });
    await authedPage.locator('[data-testid="scan-fab"]:visible').click();
    const fileChooser = authedPage.waitForEvent('filechooser');
    await authedPage
      .locator('[data-testid="scan-upload-dropzone"]:visible')
      .click();
    await (await fileChooser).setFiles(FIXTURE_IMAGE);

    await expect(
      authedPage.locator('[data-testid="receipt-detail-toolbar"]:visible'),
    ).toBeVisible({ timeout: 20000 });

    const clarifyClose = authedPage.locator(
      '[data-testid="clarify-dialog"] button[aria-label="Close"], [data-testid="clarify-dialog"] [data-testid="clarify-cancel"]',
    );
    if (
      await clarifyClose
        .first()
        .isVisible()
        .catch(() => false)
    ) {
      await clarifyClose.first().click();
    }

    // --- Arm the scan and indicate a line, with NO edit session (B16) ---
    //
    // THE ROW MUST BE TAKEN FROM THE CARD, not from the page. An armed row is
    // labelled `Scan <product>`, and the page's own toolbar carries `Scan
    // items` (R9's toolbar session), which sits EARLIER in the document: an
    // unscoped `[aria-label^="Scan "]` therefore resolves to the toolbar, and
    // the toolbar session is decode-only by design - it writes no product
    // record, so it deliberately asks for no photograph. Clicking it opens a
    // camera that reads the barcode and never asks, which looks exactly like
    // the ask being broken. Scoped to the card, the row is the one this spec
    // means: the flow that carries `needsFrontPhoto` (C.5).
    const armScan = authedPage.locator('[data-testid="scan-item"]:visible');
    await expect(armScan).toBeVisible();
    await armScan.click();
    //
    // WHICH LINE, AND WHY THAT ONE. `receipt-sample.jpg`'s stubbed parse prints
    // a product code on two of its three lines - the milk's `007874200011` and
    // the bananas' PLU `4011` - and `resolveScan` refuses a barcode that
    // contradicts the code the register itself printed (B.4). Product A is a
    // test symbol that is neither, so those two rows correctly attach nothing.
    // The printer paper is the line the receipt printed no code for, which is
    // the line a shopper scans a package for in the first place.
    const scanRow = authedPage.locator(
      '[data-testid="receipt-line-items-card"] [role="button"][aria-label="Scan HP Printer Paper"]:visible',
    );
    await expect(scanRow).toBeVisible();
    await authedPage.evaluate(
      (src) =>
        (
          window as unknown as {
            __showPackage: (s: string) => Promise<void>;
          }
        ).__showPackage(src),
      BARCODE_A_PNG,
    );
    await scanRow.click();

    // --- A NEW product: the session asks for the front of the package ---
    const photoShutter = authedPage.locator(
      '[data-testid="camera-scan-photo"]',
    );
    await expect(photoShutter).toBeVisible({ timeout: 30000 });
    await expect(
      authedPage.locator('[data-testid="camera-hint"]'),
    ).toContainText('Turn the package around');

    // One camera for the whole session, even across the flip: the photograph
    // is taken on the stream that is already open.
    await photoShutter.click();
    await expect(
      authedPage.locator('[data-testid="camera-scan-count"]'),
    ).toHaveText('Scanned 1 item', { timeout: 15000 });
    expect(
      await authedPage.evaluate(
        () => (window as unknown as { __cameraOpens: number }).__cameraOpens,
      ),
    ).toBe(1);

    await authedPage.locator('[data-testid="camera-scan-done"]').click();
    // The write landed: the barcode is attached to the line it was scanned on.
    await expect(authedPage.getByText(/Barcode attached/)).toBeVisible({
      timeout: 15000,
    });

    // --- The SAME barcode again: decode only, no flip, no second capture ---
    // The photograph the first scan filed is now what the ask finds, so this
    // time nothing is asked of the user at all.
    await armScan.click();
    await scanRow.click();
    await expect(
      authedPage.locator('[data-testid="camera-scan-count"]'),
    ).toHaveText('Scanned 1 item', { timeout: 30000 });
    await expect(photoShutter).toBeHidden();

    await authedPage.locator('[data-testid="camera-scan-done"]').click();
  });
});
