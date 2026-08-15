/**
 * The barcode scan session, in a real browser (barcode identity B.3, R9).
 *
 * WHAT THIS PROVES THAT THE UNIT SUITE CANNOT. jsdom has no camera and no
 * WebAssembly decode, so every claim the component tests make about a "stream"
 * is a claim about a fake. Here the app runs in Chromium, the decoder is the
 * REAL one this device selects (native where the platform has it, the
 * WebAssembly build otherwise), and it reads real barcode pixels off a real
 * `<video>` element fed by a real `MediaStream`.
 *
 * THE CAMERA. Playwright cannot point a phone at a box of cereal, so
 * `getUserMedia` is replaced with a canvas `captureStream`, which is a genuine
 * MediaStream carrying genuine frames: the app's capture path, its per-frame
 * canvas read, and the decoder all run unchanged. The stub counts how many
 * times the app asked for a camera, which is the measurement R9 turns on: a
 * session that closed the camera between scans would ask twice.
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
 * Runs against the stubbed parse (E2E_STUB_PARSE=1), so there is zero AI spend
 * and the receipt is itemized the moment it opens.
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
  test('Scan items opens ONE camera from the read-only page and holds it across two scans', async ({
    authedPage,
  }) => {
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

    // --- The first package is already in front of the lens ---
    await authedPage.evaluate(
      (src) =>
        (
          window as unknown as { __showPackage: (s: string) => Promise<void> }
        ).__showPackage(src),
      BARCODE_A_PNG,
    );
    await scanItems.click();

    // Generous: on a device with no native decoder this waits for the 1MB
    // WebAssembly chunk as well as the decode itself.
    await expectScanCount(authedPage, 'Scanned 1 item', 45000);

    const video = authedPage.locator('.receipt-camera__video');
    await expect(video).toBeVisible();

    // --- R9, second half: the next package, on the SAME camera ---
    await authedPage.evaluate(
      (src) =>
        (
          window as unknown as { __showPackage: (s: string) => Promise<void> }
        ).__showPackage(src),
      BARCODE_B_PNG,
    );
    await expectScanCount(authedPage, 'Scanned 2 items', 30000);

    // The measurement that IS the requirement: the app asked for a camera
    // exactly once for two scans, and the live preview never went away.
    expect(
      await authedPage.evaluate(
        () => (window as unknown as { __cameraOpens: number }).__cameraOpens,
      ),
    ).toBe(1);
    await expect(video).toBeVisible();
    await expect(
      authedPage.locator('[data-testid="camera-preview"]'),
    ).toBeVisible();

    // --- Done is the one thing that ends it ---
    await authedPage.locator('[data-testid="camera-scan-done"]').click();
    await expect(
      authedPage.locator('[data-testid="receipt-camera"]'),
    ).toHaveCount(0);
    await expect(authedPage.getByText('Scanned 2 barcodes.')).toBeVisible({
      timeout: 10000,
    });
  });
});
