/**
 * Long-receipt multi-segment upload, end to end at the wire level
 * (receipt plan 1 scoped add, migration 076).
 *
 * The browser capture loop is camera-driven (Playwright cannot drive the
 * native camera), so this spec pins the seam the UI flow rides on: the
 * REAL upload route accepting additionalImagesBase64 through the running
 * backend, segment persistence, the merged stub parse completing, every
 * segment landing in storage, and delete sweeping all of them. This is
 * exactly the kind of seam (each layer green in isolation) where the
 * tax-report routing bug hid.
 *
 * Storage assertions read the e2e filesystem driver directly
 * (RECEIPT_STORAGE_DIR, same host as the backend under test).
 */

import { resolve } from 'path';
import { readFileSync, existsSync } from 'fs';
import { test, expect } from '../../fixtures/auth.fixture';
import { createApiClient, createBudget } from '../../utils/api-factory';

const STORAGE_DIR = '/tmp/eb-e2e-receipt-storage';
const FIXTURE_A = resolve(__dirname, '../../fixtures/receipt-sample.jpg');
const FIXTURE_B = resolve(__dirname, '../../fixtures/receipt-sample-2.jpg');

// Three real photos of ONE long receipt (top / middle / bottom), pre-downscaled
// to fit the upload caps (the real capture downscales before upload too), so
// they upload raw like the small single-scan fixtures.
const THREE_PART = [1, 2, 3].map((n) =>
  resolve(__dirname, `../../fixtures/3-part-receipt-${n}.jpg`),
);

test.describe('Long receipt (multi-segment upload)', () => {
  test('three overlapping photos upload as one receipt, parse merged, delete sweeps all segments', async ({
    authedPage,
  }) => {
    const client = await createApiClient();
    const budget = await createBudget(client, 'Long Receipt Sandbox');

    const primary = readFileSync(FIXTURE_A).toString('base64');
    const segment = readFileSync(FIXTURE_B).toString('base64');

    // --- Upload: one receipt from three photos ---
    const uploadResponse = await client.api.post(
      `/api/budgets/${budget.id}/receipts`,
      {
        data: {
          imageBase64: primary,
          mimeType: 'image/jpeg',
          additionalImagesBase64: [segment, segment],
        },
      },
    );
    expect(uploadResponse.status()).toBe(201);
    const { receipt } = await uploadResponse.json();
    expect(receipt.segs).toBe(3);

    // --- Parse completes (stub merges all photos into one result) ---
    await expect
      .poll(
        async () => {
          const detail = await (
            await client.api.get(
              `/api/budgets/${budget.id}/receipts/${receipt.id}`,
            )
          ).json();
          return detail.receipt.pst;
        },
        { timeout: 15000 },
      )
      .toBe('C');
    const detail = await (
      await client.api.get(`/api/budgets/${budget.id}/receipts/${receipt.id}`)
    ).json();
    expect(detail.receipt.mer).toBe('Walmart');
    expect(detail.receipt.segs).toBe(3);

    // --- Every segment landed in storage ---
    const objectPath = (suffix: string) =>
      `${STORAGE_DIR}/receipts/${budget.id}/${receipt.id}${suffix}.jpg`;
    for (const suffix of ['', '_thumb', '_seg2', '_seg3']) {
      expect(existsSync(objectPath(suffix)), `missing ${suffix}`).toBe(true);
    }

    // --- The list renders it as one ordinary receipt row ---
    await authedPage.goto(`/tracker/budget/${budget.id}/receipts`);
    const row = authedPage.locator('[data-testid="receipt-row"]:visible');
    await expect(row).toHaveCount(1, { timeout: 15000 });
    await expect(row).toContainText('Walmart');

    // --- Delete sweeps the row and ALL segment objects ---
    const deleteResponse = await client.api.delete(
      `/api/budgets/${budget.id}/receipts/${receipt.id}`,
    );
    expect(deleteResponse.ok()).toBe(true);
    await expect(row).toHaveCount(0, { timeout: 15000 });
    // Object cleanup is post-commit best-effort: poll briefly
    await expect
      .poll(
        () =>
          ['', '_thumb', '_seg2', '_seg3'].filter((suffix) =>
            existsSync(objectPath(suffix)),
          ).length,
        { timeout: 10000 },
      )
      .toBe(0);

    await client.dispose();
  });

  test('the detail view shows every segment as a swipeable carousel', async ({
    authedPage,
  }) => {
    const client = await createApiClient();
    const budget = await createBudget(client, 'Long Receipt Carousel');

    // Upload the three real photos as one long receipt (primary + 2 segments).
    const [primary, seg2, seg3] = THREE_PART.map((p) =>
      readFileSync(p).toString('base64'),
    );
    // Guard: the fixtures fit the combined upload cap - if one is swapped for a
    // heavier image this fails here, not as an opaque 400.
    expect(primary.length + seg2.length + seg3.length).toBeLessThan(1_900_000);

    const uploadResponse = await client.api.post(
      `/api/budgets/${budget.id}/receipts`,
      {
        data: {
          imageBase64: primary,
          mimeType: 'image/jpeg',
          additionalImagesBase64: [seg2, seg3],
        },
      },
    );
    expect(uploadResponse.status()).toBe(201);
    const { receipt } = await uploadResponse.json();
    expect(receipt.segs).toBe(3);

    // Parse completes so the detail opens with its fields populated.
    await expect
      .poll(
        async () =>
          (
            await (
              await client.api.get(
                `/api/budgets/${budget.id}/receipts/${receipt.id}`,
              )
            ).json()
          ).receipt.pst,
        { timeout: 15000 },
      )
      .toBe('C');

    // --- Open the receipt detail from the list ---
    await authedPage.goto(`/tracker/budget/${budget.id}/receipts`);
    const row = authedPage.locator('[data-testid="receipt-row"]:visible');
    await expect(row).toHaveCount(1, { timeout: 15000 });
    await row.getByRole('button', { name: /^Open / }).click();
    await expect(
      authedPage.locator('[data-testid="receipt-detail-toolbar"]:visible'),
    ).toBeVisible();

    // --- The carousel shows one image per segment, each actually loaded ---
    const carousel = authedPage.locator(
      '[data-testid="receipt-image-carousel"]:visible',
    );
    await expect(carousel).toBeVisible();
    const images = carousel.locator('img');
    await expect(images).toHaveCount(3);
    const counter = authedPage.locator('[data-testid="carousel-counter"]');
    await expect(counter).toHaveText('1 / 3');
    // Every segment loaded: pre-fix, segments 2 and 3 were never requested (the
    // route couldn't serve them) so only segment 1 rendered. naturalWidth > 0
    // proves the ?segment=N fetch reached storage for all three.
    for (let i = 0; i < 3; i++) {
      await expect
        .poll(() =>
          images.nth(i).evaluate((el) => (el as HTMLImageElement).naturalWidth),
        )
        .toBeGreaterThan(0);
    }

    // --- Dot navigation advances to the last photo (scroll-snap deck) ---
    await carousel
      .getByRole('button', { name: 'Go to receipt photo 3' })
      .click();
    await expect(counter).toHaveText('3 / 3');

    await client.dispose();
  });
});
