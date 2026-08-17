/**
 * The photo-first scan session, in a real browser (barcode identity B.3, R9;
 * photo-first capture C.2/E.1, P8/P11).
 *
 * WHAT THIS PROVES THAT THE UNIT SUITE CANNOT. jsdom has no camera and no
 * WebAssembly decode, so every claim the component tests make about a "stream"
 * is a claim about a fake. Here the app runs in Chromium, the decoder is the
 * REAL one this device selects (native where the platform has it, the
 * WebAssembly build otherwise), and it reads real barcode pixels off a real
 * `<video>` element fed by a real `MediaStream`; the front-of-package still is
 * a real capture off that video, downscaled by the real encoder, and the read
 * route holds a real row for it (under the parse stub, with null facts).
 *
 * THE CAMERA. Playwright cannot point a phone at a box of cereal, so
 * `getUserMedia` is replaced with a canvas `captureStream`, which is a genuine
 * MediaStream carrying genuine frames: the app's capture path, its per-frame
 * canvas read, and the decoder all run unchanged. The stub counts how many
 * times the app asked for a camera, which is the measurement P11 turns on: a
 * session that closed the camera for the confirm step, or between packages,
 * would ask twice.
 *
 * THE FLOW (D1): photograph the front (any painted image; the stubbed read
 * returns no facts, so the confirm panel is empty and a name is typed), Next,
 * paint the barcode, and the barcode saves; then a second package by Barcode
 * only. Two packages, one camera.
 *
 * THEN THE ATTACH (E.1): neither barcode is a code the sample receipt prints,
 * so both queue for the scan-target picker, which leads with the name typed
 * in the camera. Product A is placed on the line with no printed code and the
 * REAL write runs (the held read consumed, the photograph stored, the record
 * and the pairing written) and the REAL in-place refresh follows (P10): the
 * row shows the typed name marked as scanned (P5) over a thumbnail of the
 * photograph (P4/P13), and the item details dialog reports the name as
 * typed, the barcode as scanned, and shows the photo (P14). Product B is
 * skipped. Then Scan again on that row opens a session for THAT product
 * (P14 as amended 2026-08-17): no Barcode only, no count, and after the front
 * is photographed and confirmed the button is Save, which writes against the
 * row's own barcode with no barcode step; the capture REPLACES the photograph
 * and the facts (P4, D3), so the row's name changes to the one confirmed and
 * its thumbnail is fetched afresh.
 *
 * HOW A WRITE IS PROVEN, both times. The row's name, its Scanned mark and its
 * thumbnail are all already on screen BEFORE the Scan again session, so
 * asserting them again after Done would pass with the write never run,
 * failed, or (a regression) wiping the name: the assertion has to be on
 * something only the write and the refresh can change. So each write is
 * waited on through the page's own confirmation toast ("Barcode attached to
 * this line.", the success of `handleScanResolved`'s request), then the
 * toolbar's busy spinner clearing (the page's ONE `scanBusy`, held until the
 * write AND `reloadProducts` have settled), and for Scan again the thumbnail's
 * `src` CHANGING: `reloadProducts` fetches the photograph afresh and hands the
 * row a new object URL, so a `src` still equal to the one recorded before the
 * session would mean the refresh never ran. Only then are the name, the mark
 * and the count re-read.
 *
 * THE BARCODES are two DIFFERENT trade items, written with `zxing-wasm`'s own
 * writer at 3.1.1 (the version the reader is pinned to) as UPC-A symbols and
 * verified to read back through `barcode-detector/ponyfill` 3.2.1 before being
 * inlined here:
 *
 *   product A  UPC-A 012345000065  ->  GTIN 00012345000065
 *   product B  UPC-A 075678165023  ->  GTIN 00075678165023
 *
 * They are inlined rather than committed as files so this spec depends on no
 * asset another slice owns.
 *
 * Runs against the stubbed parse (E2E_STUB_PARSE=1), so there is zero AI spend,
 * the receipt is itemized the moment it opens, and the package read answers
 * null facts.
 *
 * WHY THE SCAN COUNT IS NOT WAITED ON BARE. The first time this spec ran, the
 * app reloaded roughly a second after the camera opened, while the hint still
 * read "Getting the scanner ready" - the decoder's lazy chunk was being
 * fetched for the very first time from a cold dev server, and the reload took
 * the whole session with it. A bare wait on the count cannot see that: the
 * element is gone, so it simply spends its full timeout and reports "no
 * decode", which is the one thing that had NOT happened. The wait below
 * therefore says which of the three it was - the session went away, the
 * scanner failed to load, or the decoder genuinely read nothing - because
 * those need three different people to look at them.
 */

import { resolve } from 'path';
import { test, expect } from '../../fixtures/auth.fixture';
import { TEST_BUDGET_ID } from '../../fixtures/test-users';
import { captureIfEnabled } from '../../utils/screenshots';

const FIXTURE_IMAGE = resolve(__dirname, '../../fixtures/receipt-sample.jpg');

const BARCODE_A_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAcQAAADcCAAAAADLxo6BAAAE4ElEQVR4XmP8z0AYMAKVgNTBaJgORigDXQ5ZHKQEWR86mwHJbGSXIJtJyF6YGcjuwqafEckCmL8ZsdhPTTls4YYtTBiwhCW6v3HFFBPDKBjyITAaicMgEY9G4mgkjpbFgyEERnPiaE4czYmjOXE0DVAlBEaL09HidDQrjRano2lgtDgdTQOQEBitE0frxNG8MFonjqaB0TpxNA2M1onDJg2MNmxGGzajBdpow2Y0DYw2bEbTwGjDZrRhM5oLBk8IjLZOR1uno/lxtHU6mgZGW6ejaWC0dTraOh3NBaOt09E0QMUQGO1iDIPkNBqJo5E4WiqO9hNH08BoP3E0DUBCYLROHK0TR/PCaJ04mgZG68TRNDBaJw6bNDDasBlt2IwWaKMNm9E0MNqwGU0Dow2b0YbNaC4YPCEw2jodbZ2O5sfR1uloGhhtnY6mgdHW6WjrdDQXjLZOR9MAFUNgtIsx2sUYzVCDIQRGc+JoThzNiaM5cTQNjHb2R9MAJARG68TROnE0L4zWiaNpYLROHE0Do3XisEkDow2b0YbNaIE22rAZTQOjDZvRNDDasBlt2IzmgsETAqOt09HW6Wh+HG2djqaB0dbpaBoYbZ2Otk5Hc8Fo63Q0DVAxBEa7GKNdjNEMNRhCYDQnjubE0Zw4mhNH08BoZ380DUBCYLROHK0TR/PCaJ04mgZG68TRNDBaJw6bNDDasBlt2IwWaKMNm9E0MNqwGU0Dow2b0YbNaC4YPCEw2jodbZ2O5sfR1uloGhhtnY6mgdHW6WjrdDQXjLZOR9MAFUNgtIsx2sUYzVCDIQRGc+JoThzNiaM5cTQNjHb2R9MAJARG68TROnE0L4zWiaNpYLROHE0Do3XisEkDow2b0YbNaIE22rAZTQOjDZvRNDDasBlt2IzmgsETAqOt09HW6Wh+HG2djqaB0dbpaBoYbZ2Otk5Hc8Fo63Q0DVAxBEa7GKNdjNEMNRhCYDQnjubE0Zw4mhNH08BoZ380DUBCYLROHK0TR/PCaJ04mgZG68TRNDBaJw6bNDDasBlt2IwWaKMNm9E0MNqwGU0Dow2b0YbNaC4YPCEw2jodbZ2O5sfR1uloGhhtnY6mgdHW6WjrdDQXjLZOR9MAFUNgtIsx2sUYzVCDIQRGc+JoThzNiaM5cTQNjHb2R9MAJARG68TROnE0L4zWiaNpYLROHE0Do3XisEkDow2b0YbNaIE22rAZTQOjDZvRNDDasBlt2IzmgsETAqOt09HW6Wh+HG2djqaB0dbpaBoYbZ2Otk5Hc8Fo63Q0DVAxBEa7GKNdjNEMNRhCYDQnjubE0Zw4mhNH08BoZ380DUBCYLROHK0TR/PCaJ04mgZG68TRNDBaJw6bNDDasBlt2IwWaKMNm9E0MNqwGU0Dow2b0YbNaC4YPCEw2jodbZ2O5sfR1uloGhhtnY6mgdHW6WjrdDQXjLZOR9MAFUNgtIsx2sUYzVCDIQRGc+IwSIcstPDDfzRDkfnEsGHaYWqJNQ9dHwMedxCyAySPy35S5f7TOKGM5sTROnG0ThytE0fTAFVCYLQ4HS1OR7PSaHE6mgZGi9PRNAAJgdE6cbROHM0Lo3XiaBoYrRNH08BonThs0sBow2a0YTNaoI02bEbTwGjDZjQNjDZsRhs2o7lg8ITAaOt0GKRGAIknNKWMbG9EAAAAAElFTkSuQmCC';
const BARCODE_B_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAcQAAADcCAAAAADLxo6BAAAE80lEQVR4XmP8z0AYMAKVgNTBaJgORigDWY4RyTiYOAOSfhgb2Qxc+tH1YTMH3Q0MONyE7haQMkY8apFDBdnfuPyH7C/k8MLmZpjd6GGPHs7o4c2AAzAxjIIhHwKjkTgMEvFoJI5G4mhZPBhCYDQnjubE0Zw4mhNH0wBVQmC0OB0tTkez0mhxOpoGRovT0TQACYHROnG0ThzNC6N14mgaGK0TR9PAaJ04bNLAaMNmtGEzWqCNNmxG08Bow2Y0DYw2bEYbNqO5YPCEwGjrdLR1OpofR1uno2lgtHU6mgYgITBaJ47WiaN5YbROHE0Do3XiaBoYrROHTRoYbdiMNmxGC7TRhs1oGhht2IymgdGGzWjDZjQXDJ4QGG2djrZOR/PjaOt0NA2Mtk5H08Bo63S0dTqaC0Zbp6NpgIohMNrFGO1ijGaowRACozlxNCeO5sTRnDiaBkY7+6NpABICo3XiaJ04mhdG68TRNDBaJ46mgdE6cdikgdGGzWjDZrRAG23YjKaB0YbNaBoYbdiMNmxGc8HgCYHR1ulo63Q0P462TkfTwGjrdDQNjLZOR1uno7lgtHU6mgaoGAKjXYzRLsZohhoMITCaE0dz4mhOHM2Jo2lgtLM/mgYgITBaJ47WiaN5YbROHE0Do3XiaBoYrROHTRoYbdiMNmxGC7TRhs1oGhht2IymgdGGzWjDZjQXDJ4QGG2djrZOR/PjaOt0NA2Mtk5H08Bo63S0dTqaC0Zbp6NpgIohMNrFGO1ijGaowRACozlxNCeO5sTRnDiaBkY7+6NpABICo3XiaJ04mhdG68TRNDBaJ46mgdE6cdikgdGGzWjDZrRAG23YjKaB0YbNaBoYbdiMNmxGc8HgCYHR1ulo63Q0P462TkfTwGjrdDQNjLZOR1uno7lgtHU6mgaoGAKjXYzRLsZohhoMITCaE0dz4mhOHM2Jo2lgtLM/mgYgITBaJ47WiaN5YbROHE0Do3XiaBoYrROHTRoYbdiMNmxGC7TRhs1oGhht2IymgdGGzWjDZjQXDJ4QGG2djrZOR/PjaOt0NA2Mtk5H08Bo63S0dTqaC0Zbp6NpgIohMNrFGO1ijGaowRACozlxNCeO5sTRnDiaBkY7+6NpABICo3XiaJ04mhdG68TRNDBaJ46mgdE6cdikgdGGzWjDZrRAG23YjKaB0YbNaBoYbdiMNmxGc8HgCYHR1ulo63Q0P462TkfTwGjrdDQNjLZOR1uno7lgtHU6mgaoGAKjXYzRLsZohhoMITCaE0dz4mhOHM2Jo2lgtLM/mgYgITBaJ47WiaN5YbROHE0Do3XiaBoYrROHTRoYbdiMNmxGC7TRhs1oGhht2IymgdGGzWjDZjQXDJ4QGG2djrZOR/PjaOt0NA2Mtk5H08Bo63S0dTqaC0Zbp6NpgIohMNrFGO1ijGaowRACozlxNCeO5sTRnDiaBkY7+6NpABICo3XiaJ04mhdG68TRNDBaJ46mgdE6cdikARZq++Q/moHI/P9YLIOJodPISok18z8BzxBjDj43gozHZwbMemx++U/DJDPaOh0G+XE0EkcjkWEUDIIQGM2JozlxNCMyjObE0URAjRAYLU5Hi9PRnDRanI6mAYbR4nQ0EYBDYLROHK0TR7PCaJ04mgZG68TRNMAwWicOl0Qw2rAZbdiMFmijDZvRNDDasBlNA5AQAADRBzSlo/dG6wAAAABJRU5ErkJggg==';

/**
 * Replace the camera with a canvas the test can draw a package into.
 *
 * Everything is created lazily: an init script runs before `document.body`
 * exists. The canvas is repainted on an interval because a capture stream
 * samples the canvas, and a canvas nobody touches stops producing frames.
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

/**
 * Wait for the session's own count to read `expected`, and say what went wrong
 * when it does not.
 *
 * The assertion is unchanged - the count element has to hold exactly that text
 * - but a timeout is re-thrown carrying the state that explains it, so a
 * failure names the scan session that vanished or the scanner that never
 * loaded instead of reporting "No items scanned yet" for all three causes.
 */
async function expectScanCount(
  page: import('@playwright/test').Page,
  expected: string,
  timeout: number,
) {
  const count = page.locator('[data-testid="camera-scan-count"]');
  try {
    await expect(count).toHaveText(expected, { timeout });
  } catch (error) {
    const sessions = await page
      .locator('[data-testid="receipt-camera"]')
      .count();
    const hint = await page
      .locator('[data-testid="camera-hint"]')
      .textContent()
      .catch(() => null);
    const because =
      sessions === 0
        ? 'the scan session is gone - the app went away underneath it (a reload, a navigation, or a crash), so nothing was ever going to decode'
        : hint?.startsWith('The scanner could not load')
          ? `the decoder never loaded, so no frame was ever read (scanner said: "${hint}")`
          : `the decoder ran and read nothing off the live preview (scanner said: "${hint}")`;
    throw new Error(
      `Expected the count to reach "${expected}", but ${because}.`,
      {
        cause: error,
      },
    );
  }
}

test.describe('Receipt scan session', () => {
  test('photographs the front, confirms, scans the barcode, then a second package Barcode only, on ONE camera', async ({
    authedPage,
  }, testInfo) => {
    await authedPage.addInitScript(installFakeCamera);

    // --- Get onto a receipt's detail page (the stubbed parse makes it fast) ---
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/receipts`);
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

    // A freshly scanned receipt may auto-present the clarify dialog.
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

    // --- R9, first half: reachable WITHOUT entering edit mode ---
    const scanItems = authedPage.locator(
      '[data-testid="receipt-detail-scan-items"]:visible',
    );
    await expect(scanItems).toBeVisible();
    await expect(scanItems).toBeEnabled();
    // The page is still read-only: the pencil that turns editing ON is what is
    // on offer, so nothing here entered an edit session.
    await expect(
      authedPage.locator('[data-testid="receipt-detail-edit"]:visible'),
    ).toBeVisible();

    const showPackage = (src: string) =>
      authedPage.evaluate(
        (s) =>
          (
            window as unknown as {
              __showPackage: (s: string) => Promise<void>;
            }
          ).__showPackage(s),
        src,
      );

    // --- Package 1, step 1: the FRONT of the package (any painted image) ---
    // The barcode symbol is painted as the "front" here only because it is the
    // one image this spec carries; the front step decodes nothing, which is
    // exactly what step 3 below proves by needing the barcode painted again.
    await showPackage(BARCODE_A_PNG);
    await scanItems.click();
    const shutter = authedPage.locator('[data-testid="camera-scan-shutter"]');
    await expect(shutter).toBeEnabled({ timeout: 30000 });
    await expect(authedPage.locator('[data-testid="camera-hint"]')).toHaveText(
      'Photograph the front of the package.',
    );
    await captureIfEnabled(authedPage, testInfo, 'front');
    const video = authedPage.locator('.receipt-camera__video');
    await expect(video).toBeVisible();

    await shutter.click();
    await expect(
      authedPage.locator('[data-testid="camera-scan-still"]'),
    ).toBeVisible({ timeout: 15000 });
    await captureIfEnabled(authedPage, testInfo, 'review');

    // --- Step 2: the read (stubbed: no facts), then the confirm panel ---
    await authedPage.locator('[data-testid="camera-scan-use-photo"]').click();
    const confirm = authedPage.locator('[data-testid="camera-scan-confirm"]');
    await expect(confirm).toBeVisible({ timeout: 30000 });
    const nameInput = authedPage.locator(
      'ion-input[data-testid="camera-scan-name"] input',
    );
    await expect(nameInput).toHaveValue('');
    await nameInput.fill('Test cereal');
    await captureIfEnabled(authedPage, testInfo, 'confirm');
    // The preview is still there, underneath the panel (P11).
    await expect(video).toBeAttached();

    // --- Step 3: the barcode saves ---
    await authedPage.locator('[data-testid="camera-scan-next"]').click();
    await expect(authedPage.locator('[data-testid="camera-hint"]')).toHaveText(
      /Now scan the barcode|Getting the scanner ready/,
    );
    // Generous: on a device with no native decoder this waits for the 1MB
    // WebAssembly chunk as well as the decode itself.
    await expectScanCount(authedPage, '1 package captured', 45000);
    await captureIfEnabled(authedPage, testInfo, 'handed');

    // --- Package 2: Barcode only, on the SAME camera ---
    await authedPage
      .locator('[data-testid="camera-scan-next-package"]')
      .click();
    await showPackage(BARCODE_B_PNG);
    await authedPage
      .locator('[data-testid="camera-scan-barcode-only"]')
      .click();
    await expectScanCount(authedPage, '2 packages captured', 30000);

    // The measurement that IS the requirement (P11): the app asked for a
    // camera exactly once for two packages and a confirm step, and the live
    // preview never went away.
    expect(
      await authedPage.evaluate(
        () => (window as unknown as { __cameraOpens: number }).__cameraOpens,
      ),
    ).toBe(1);
    await expect(video).toBeVisible();
    await expect(
      authedPage.locator('[data-testid="camera-preview"]'),
    ).toBeVisible();

    // --- Done ends it, and the packages reach the page ---
    await authedPage.locator('[data-testid="camera-scan-done"]').click();
    await expect(
      authedPage.locator('[data-testid="receipt-camera"]'),
    ).toHaveCount(0);
    // Neither symbol is a code the sample receipt prints, so both queue for
    // the scan-target picker: the page asks which item was scanned, first
    // for product A, with product B still to place, and the name typed in
    // the camera leads the question (P9).
    await expect(
      authedPage.locator('[data-testid="scan-target-code"]'),
    ).toHaveText('Barcode 00012345000065 (2 left to place)', {
      timeout: 10000,
    });
    await expect(
      authedPage.locator('[data-testid="scan-target-name"]'),
    ).toHaveText('Test cereal');
    await captureIfEnabled(authedPage, testInfo, 'picker');

    // --- Attach product A to the line with no printed code (the paper line),
    // and skip product B (a Barcode only package: no name at the head). ---
    await authedPage
      .locator('[data-testid="scan-target-list"] ion-item', {
        hasText: 'HP Printer Paper',
      })
      .click();
    // The write for product A starts on the pick and runs while the picker
    // asks about product B; its success is the page's own confirmation.
    // Generous: a photograph is uploaded first.
    const attachedToast = authedPage.getByText(
      'Barcode attached to this line.',
    );
    await expect(attachedToast).toBeVisible({ timeout: 30000 });
    await expect(
      authedPage.locator('[data-testid="scan-target-code"]'),
    ).toHaveText('Barcode 00075678165023');
    await expect(
      authedPage.locator('[data-testid="scan-target-name"]'),
    ).toHaveCount(0);
    await authedPage.locator('[data-testid="scan-target-skip"]').click();
    await expect(
      authedPage.locator('[data-testid="scan-target-code"]'),
    ).toHaveCount(0);

    // --- The write and the refresh in place (P3, P4, P5, P10) ---
    // The real route consumed the held read, stored the photograph and wrote
    // the record and the pairing; the review body re-read the rows and the
    // photographs without leaving the page. The row that printed "HP PRINTER
    // PAPER" now reads by the name typed in the camera, marked as scanned
    // (the name came from the paired record), over a thumbnail of the
    // photograph. Generous: a photograph is uploaded, then everything is
    // re-read.
    const card = authedPage.locator(
      '[data-testid="receipt-line-items-card"]:visible',
    );
    const paperRow = card.locator('.receipt-line-items__viewline', {
      hasText: 'Test cereal',
    });
    await expect(paperRow).toBeVisible({ timeout: 30000 });
    await expect(paperRow.locator('[data-testid="scanned-mark"]')).toHaveText(
      'Scanned',
    );
    const thumb = paperRow.locator('[data-testid^="line-thumb-"] img');
    await expect(thumb).toBeVisible({ timeout: 15000 });
    await expect(thumb).toHaveAttribute('src', /^blob:/);
    // The other two rows are untouched: still their printed names, no photo.
    await expect(
      card.locator('.receipt-line-items__viewline', {
        hasText: 'Great Value 2% Milk',
      }),
    ).toBeVisible();
    await expect(
      card.locator('.receipt-line-items__viewline', { hasText: 'Bananas' }),
    ).toBeVisible();
    await expect(card.locator('[data-testid="scanned-mark"]')).toHaveCount(1);
    // The write and the refresh have both settled: the toolbar's slot is the
    // action again, not the "Scan in progress" spinner (the page's one
    // `scanBusy` is held until `reloadProducts` returns).
    await expect(scanItems).toBeVisible({ timeout: 30000 });
    await expect(
      authedPage.locator('[data-testid="receipt-detail-scan-busy"]'),
    ).toHaveCount(0);
    await captureIfEnabled(authedPage, testInfo, 'attached');

    // --- The item details dialog (P14): the photo, the facts, their origins,
    // no field to edit ---
    await paperRow.click();
    const details = authedPage.locator('.receipt-item-details:visible');
    await expect(details).toBeVisible({ timeout: 10000 });
    await expect(details.getByText('Item details')).toBeVisible();
    await expect(
      details.locator('[data-testid="item-details-photo"]'),
    ).toBeVisible();
    await expect(
      details.locator('[data-testid="item-details-name"]'),
    ).toContainText('Test cereal');
    // The name was typed over an empty read, so it is Typed, not Scanned; the
    // barcode was read by the decoder, so it is Scanned.
    await expect(
      details.locator('[data-testid="item-details-origin-name"]'),
    ).toHaveText('Typed');
    await expect(
      details.locator('[data-testid="item-details-code"]'),
    ).toContainText('00012345000065');
    await expect(
      details.locator('[data-testid="item-details-origin-code"]'),
    ).toHaveText('Scanned');
    await expect(details.getByRole('textbox')).toHaveCount(0);
    await captureIfEnabled(authedPage, testInfo, 'details');

    // --- Scan again, for THIS product (P14 as amended): photograph, confirm,
    // Save; no barcode step, and the capture REPLACES the photo and facts ---
    // The thumbnail's object URL as it stands BEFORE the session: the refresh
    // after the write must replace it (see the header comment).
    const thumbSrcBefore = await thumb.getAttribute('src');
    expect(thumbSrcBefore).toMatch(/^blob:/);
    await authedPage.locator('[data-testid="item-details-scan-again"]').click();
    await expect(details).toHaveCount(0);
    await expect(
      authedPage.locator('[data-testid="receipt-camera"]'),
    ).toBeVisible({ timeout: 10000 });
    const scanAgainShutter = authedPage.locator(
      '[data-testid="camera-scan-shutter"]',
    );
    await expect(scanAgainShutter).toBeEnabled({ timeout: 30000 });
    // A session for one known product: nothing to add barcode-only, and no
    // package count to show.
    await expect(
      authedPage.locator('[data-testid="camera-scan-barcode-only"]'),
    ).toHaveCount(0);
    await expect(
      authedPage.locator('[data-testid="camera-scan-count"]'),
    ).toHaveCount(0);
    // The canvas still shows barcode B from the previous session; it never
    // matters, because this session decodes nothing.
    await scanAgainShutter.click();
    await expect(
      authedPage.locator('[data-testid="camera-scan-still"]'),
    ).toBeVisible({ timeout: 15000 });
    await authedPage.locator('[data-testid="camera-scan-use-photo"]').click();
    await expect(confirm).toBeVisible({ timeout: 30000 });
    await expect(nameInput).toHaveValue('');
    await nameInput.fill('Test cereal, retaken');
    const save = authedPage.locator('[data-testid="camera-scan-next"]');
    await expect(save).toHaveText('Save');
    await captureIfEnabled(authedPage, testInfo, 'scan-again');
    // The first write's confirmation has left the screen (a toast lives three
    // seconds), so the one asserted after Save can only be THIS write's.
    await expect(attachedToast).toHaveCount(0, { timeout: 10000 });
    await save.click();
    // Save hands the row's own barcode straight to the row's write (the
    // session was FOR that row, so there is no picker and no barcode step):
    // first the write's own confirmation...
    await expect(attachedToast).toBeVisible({ timeout: 30000 });
    await expect(
      authedPage.locator('[data-testid="receipt-camera"]'),
    ).toHaveCount(0);
    // A second session is a second camera (the count is per session, and the
    // first session held ONE camera for two packages).
    expect(
      await authedPage.evaluate(
        () => (window as unknown as { __cameraOpens: number }).__cameraOpens,
      ),
    ).toBe(2);
    // ...then the write AND the refresh settled (the spinner clears only when
    // `reloadProducts` has returned)...
    await expect(scanItems).toBeVisible({ timeout: 30000 });
    await expect(
      authedPage.locator('[data-testid="receipt-detail-scan-busy"]'),
    ).toHaveCount(0);
    // ...and the refresh REACHED the row: the photograph was fetched afresh
    // under a new object URL, so the thumbnail's `src` is a blob URL that is
    // not the one recorded before the session.
    const thumbAfter = paperRow.locator('[data-testid^="line-thumb-"] img');
    await expect(thumbAfter).toHaveAttribute('src', /^blob:/, {
      timeout: 15000,
    });
    await expect(thumbAfter).not.toHaveAttribute('src', thumbSrcBefore!);
    // The capture REPLACED the facts (P4, D3): the refreshed row reads by the
    // name confirmed in the Scan again session (a record-supplied name, so
    // still marked Scanned), the card raised no note, and nothing else was
    // re-paired.
    await expect(
      card.locator('.receipt-line-items__viewline', {
        hasText: 'Test cereal, retaken',
      }),
    ).toBeVisible({ timeout: 15000 });
    await expect(paperRow.locator('[data-testid="scanned-mark"]')).toHaveText(
      'Scanned',
    );
    await expect(card.locator('[data-testid="scan-note"]')).toHaveCount(0);
    await expect(card.locator('[data-testid="scanned-mark"]')).toHaveCount(1);
    await expect(
      card.locator('.receipt-line-items__viewline', {
        hasText: 'Great Value 2% Milk',
      }),
    ).toBeVisible();
    await expect(
      card.locator('.receipt-line-items__viewline', { hasText: 'Bananas' }),
    ).toBeVisible();
    await captureIfEnabled(authedPage, testInfo, 'scan-again-attached');
  });
});
