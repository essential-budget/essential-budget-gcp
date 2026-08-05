import type postgres from 'postgres';
import { mkdirSync, readFileSync, writeFileSync } from 'fs';
import { diamond } from 'ionicons/icons';
import { join, resolve } from 'path';
import sharp from 'sharp';

type Sql = postgres.Sql;

// Matches the e2e backend's filesystem storage driver (playwright.config.ts
// sets the same value), so seeded receipts can carry real images.
const RECEIPT_STORAGE_DIR =
  process.env.RECEIPT_STORAGE_DIR ?? '/tmp/eb-e2e-receipt-storage';

interface ReceiptImageLine {
  name: string;
  cents: number;
  disc?: boolean;
}

function fmtUsd(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

/**
 * Render a plausible receipt photo from the seeded lines (SVG rasterized to
 * JPEG) and write the display image + thumbnail into the e2e storage driver
 * at the backend's canonical object paths, so the receipt viewer and list
 * thumbnails show a real receipt instead of "Image unavailable".
 */
async function writeReceiptImage(
  budgetId: string,
  receiptId: string,
  store: string,
  dateLabel: string,
  lines: ReceiptImageLine[],
  totals: { subtotal?: number; tax?: number; total: number },
): Promise<void> {
  const W = 480;
  const left = 36;
  const right = W - 36;
  let y = 64;
  const parts: string[] = [];
  const esc = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const text = (
    x: number,
    yy: number,
    s: string,
    opts: { anchor?: string; size?: number; bold?: boolean } = {},
  ) =>
    parts.push(
      `<text x="${x}" y="${yy}" font-family="Courier New, Menlo, monospace" font-size="${opts.size ?? 17}"${opts.bold ? ' font-weight="bold"' : ''} text-anchor="${opts.anchor ?? 'start'}" fill="#1c1c1c">${s}</text>`,
    );
  const rule = () => {
    parts.push(
      `<line x1="${left}" y1="${y}" x2="${right}" y2="${y}" stroke="#999" stroke-dasharray="4 3"/>`,
    );
  };

  text(W / 2, y, esc(store.toUpperCase()), {
    anchor: 'middle',
    size: 22,
    bold: true,
  });
  y += 26;
  text(W / 2, y, '742 GROVE ST, BOISE, ID 83702', {
    anchor: 'middle',
    size: 13,
  });
  y += 22;
  text(W / 2, y, dateLabel, { anchor: 'middle', size: 13 });
  y += 18;
  rule();
  y += 28;
  for (const l of lines) {
    text(left, y, esc(l.name.toUpperCase().slice(0, 24)));
    text(right, y, `${l.disc ? '-' : ''}${fmtUsd(l.cents)}`, { anchor: 'end' });
    y += 26;
  }
  y += 4;
  rule();
  y += 28;
  if (totals.subtotal !== undefined) {
    text(left, y, 'SUBTOTAL');
    text(right, y, fmtUsd(totals.subtotal), { anchor: 'end' });
    y += 24;
  }
  if (totals.tax !== undefined) {
    text(left, y, 'SALES TAX');
    text(right, y, fmtUsd(totals.tax), { anchor: 'end' });
    y += 24;
  }
  text(left, y, 'TOTAL', { bold: true });
  text(right, y, fmtUsd(totals.total), { anchor: 'end', bold: true });
  y += 34;
  text(W / 2, y, 'THANK YOU FOR SHOPPING', { anchor: 'middle', size: 13 });
  y += 40;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${y}"><rect width="100%" height="100%" fill="#fdfdfb"/>${parts.join('')}</svg>`;
  const jpeg = await sharp(Buffer.from(svg))
    .flatten({ background: '#fdfdfb' })
    .jpeg({ quality: 88 })
    .toBuffer();
  const thumb = await sharp(jpeg)
    .resize({ width: 240 })
    .jpeg({ quality: 80 })
    .toBuffer();
  const dir = join(RECEIPT_STORAGE_DIR, 'receipts', budgetId);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${receiptId}.jpg`), jpeg);
  writeFileSync(join(dir, `${receiptId}_thumb.jpg`), thumb);
}

/**
 * Render a plausible dish photo (SVG rasterized to JPEG) and write the display
 * image plus its thumbnail at the backend's canonical recipe-photo paths, so the
 * documentation captures show a real gallery instead of "Image unavailable".
 *
 * DRAWN, not photographic. The same reasoning as the moderation benchmark's
 * fixtures: nothing photographic or third-party enters the repo, and a
 * deterministic SVG renders identically on every machine that runs the seed.
 */
async function writeRecipePhoto(
  budgetId: string,
  recipeId: string,
  imageId: string,
  dish: { plate: string; food: string; accent: string; label: string },
): Promise<void> {
  const W = 900;
  const H = 675;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
    <defs>
      <radialGradient id="g" cx="50%" cy="42%" r="62%">
        <stop offset="0%" stop-color="#fffdf7"/>
        <stop offset="100%" stop-color="#e8dfd2"/>
      </radialGradient>
    </defs>
    <rect width="100%" height="100%" fill="url(#g)"/>
    <ellipse cx="${W / 2}" cy="${H / 2 + 10}" rx="290" ry="230" fill="${dish.plate}"/>
    <ellipse cx="${W / 2}" cy="${H / 2 + 6}" rx="248" ry="192" fill="#ffffff" opacity="0.55"/>
    <ellipse cx="${W / 2}" cy="${H / 2 + 4}" rx="205" ry="156" fill="${dish.food}"/>
    <ellipse cx="${W / 2 - 62}" cy="${H / 2 - 22}" rx="58" ry="34" fill="${dish.accent}" opacity="0.85"/>
    <ellipse cx="${W / 2 + 52}" cy="${H / 2 + 26}" rx="66" ry="38" fill="${dish.accent}" opacity="0.7"/>
    <ellipse cx="${W / 2 + 18}" cy="${H / 2 - 48}" rx="40" ry="24" fill="${dish.accent}" opacity="0.6"/>
    <text x="${W / 2}" y="${H - 44}" font-family="Georgia, serif" font-size="30"
          text-anchor="middle" fill="#5d5348">${dish.label}</text>
  </svg>`;
  const jpeg = await sharp(Buffer.from(svg)).jpeg({ quality: 88 }).toBuffer();
  const thumb = await sharp(jpeg)
    .resize({ width: 320 })
    .jpeg({ quality: 70 })
    .toBuffer();
  const dir = join(RECEIPT_STORAGE_DIR, 'recipes', budgetId, recipeId);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${imageId}.jpg`), jpeg);
  writeFileSync(join(dir, `${imageId}_thumb.jpg`), thumb);
}

function dateLabelFor(daysAgo: number): string {
  const d = new Date(Date.now() - daysAgo * 86400000);
  return `${String(d.getMonth() + 1).padStart(2, '0')}/${String(
    d.getDate(),
  ).padStart(2, '0')}/${d.getFullYear()}`;
}

const RECIPE_IDS = {
  pasta: 'b1000000-0000-4000-8000-000000000001',
  chili: 'b1000000-0000-4000-8000-000000000002',
  bread: 'b1000000-0000-4000-8000-000000000003',
} as const;

/** Photos on the Weeknight pasta recipe, so the docs can capture a gallery. */
const RECIPE_PHOTO_IDS = {
  pastaPlated: 'b2000000-0000-4000-8000-000000000001',
  pastaSauce: 'b2000000-0000-4000-8000-000000000002',
  pastaBowl: 'b2000000-0000-4000-8000-000000000003',
} as const;

const SHOPPING_LIST_ID = 'c1000000-0000-4000-8000-000000000001';
const CLOSEOUT_LIST_ID = 'c1000000-0000-4000-8000-000000000004';
const DOCS_RECEIPT_ID = 'e3000000-0000-4000-8000-000000000001';
export const DOCS_ICON_SET_ID = 'd1000000-0000-4000-8000-000000000001';
const DIAMOND_SVG = diamond.replace('data:image/svg+xml;utf8,', '');

async function seedDocScreenshotRecipes(
  sql: Sql,
  pgUserId: string,
  budgetId: string,
): Promise<void> {
  await sql`
    INSERT INTO recipes
      (id, budget_id, title, instructions, servings, prep_minutes,
       cook_minutes, created_by_user_id, sort_order)
    VALUES
      (${RECIPE_IDS.pasta}::uuid, ${budgetId}::uuid, 'Weeknight pasta',
       'Boil the pasta, brown the beef, and stir everything together.', 4, 15, 25,
       ${pgUserId}::uuid, 1),
      (${RECIPE_IDS.chili}::uuid, ${budgetId}::uuid, 'Chili',
       'Simmer until thick and serve warm.', 6, 20, 45, ${pgUserId}::uuid, 2),
      (${RECIPE_IDS.bread}::uuid, ${budgetId}::uuid, 'Banana bread',
       'Bake until a tester comes out clean.', 8, 15, 55, ${pgUserId}::uuid, 3)
    ON CONFLICT (id) DO UPDATE SET
      title = EXCLUDED.title,
      instructions = EXCLUDED.instructions,
      servings = EXCLUDED.servings,
      sort_order = EXCLUDED.sort_order
  `;

  // Three photos on the pasta recipe: enough for the gallery to show arrows,
  // dots and an "N / 3" counter, and for one of them to carry the Primary badge.
  await sql`DELETE FROM recipe_images WHERE recipe_id = ANY(${Object.values(RECIPE_IDS)}::uuid[])`;
  const photos: Array<
    [string, { plate: string; food: string; accent: string; label: string }]
  > = [
    [
      RECIPE_PHOTO_IDS.pastaPlated,
      {
        plate: '#d8d2c6',
        food: '#c8541f',
        accent: '#f0b429',
        label: 'Weeknight pasta, plated',
      },
    ],
    [
      RECIPE_PHOTO_IDS.pastaSauce,
      {
        plate: '#cfc7b8',
        food: '#a8371a',
        accent: '#7a9c3f',
        label: 'The sauce, simmering',
      },
    ],
    [
      RECIPE_PHOTO_IDS.pastaBowl,
      {
        plate: '#ded7c9',
        food: '#d1671f',
        accent: '#e8d9b0',
        label: 'Leftovers, bowled up',
      },
    ],
  ];
  for (const [imageId, dish] of photos) {
    await writeRecipePhoto(budgetId, RECIPE_IDS.pasta, imageId, dish);
  }
  await sql`
    INSERT INTO recipe_images
      (id, recipe_id, budget_id, sort_order, is_primary, sha256, width, height,
       bytes, created_by_user_id)
    VALUES
      (${RECIPE_PHOTO_IDS.pastaPlated}::uuid, ${RECIPE_IDS.pasta}::uuid,
       ${budgetId}::uuid, 0, true, ${'1'.repeat(64)}, 900, 675, 74000,
       ${pgUserId}::uuid),
      (${RECIPE_PHOTO_IDS.pastaSauce}::uuid, ${RECIPE_IDS.pasta}::uuid,
       ${budgetId}::uuid, 1, false, ${'2'.repeat(64)}, 900, 675, 71000,
       ${pgUserId}::uuid),
      (${RECIPE_PHOTO_IDS.pastaBowl}::uuid, ${RECIPE_IDS.pasta}::uuid,
       ${budgetId}::uuid, 2, false, ${'3'.repeat(64)}, 900, 675, 69000,
       ${pgUserId}::uuid)
  `;

  await sql`DELETE FROM recipe_ingredients WHERE recipe_id = ANY(${Object.values(RECIPE_IDS)}::uuid[])`;
  // Every `product_canonical` below MUST be an exact taxonomy v1 key from
  // PRODUCT_TAXONOMY (`packages/shared/src/constants/product-taxonomy.ts`).
  // Prices, the density table and the budget mappings are all keyed by it, so
  // a drifted key ('ground-beef', 'banana') matches only itself: the fixture
  // still self-prices, which hides the drift, while every real code path that
  // keys off the taxonomy silently misses.
  await sql`
    INSERT INTO recipe_ingredients
      (recipe_id, budget_id, product_canonical, name, raw_input, quantity, unit, sort_order)
    VALUES
      (${RECIPE_IDS.pasta}::uuid, ${budgetId}::uuid, 'pasta', 'spaghetti', '1 lb spaghetti', 1, 'lb', 1),
      (${RECIPE_IDS.pasta}::uuid, ${budgetId}::uuid, 'canned tomatoes', 'marinara', '2 cups marinara', 2, 'cup', 2),
      (${RECIPE_IDS.pasta}::uuid, ${budgetId}::uuid, 'ground beef', 'ground beef', '1 cup ground beef', 1, 'cup', 3),
      (${RECIPE_IDS.pasta}::uuid, ${budgetId}::uuid, 'onions', 'onion', '1 onion', 1, 'ea', 4),
      (${RECIPE_IDS.chili}::uuid, ${budgetId}::uuid, 'canned beans', 'black beans', '2 cans black beans', 2, 'can', 1),
      (${RECIPE_IDS.chili}::uuid, ${budgetId}::uuid, 'canned tomatoes', 'tomatoes', '2 cans tomatoes', 2, 'can', 2),
      (${RECIPE_IDS.chili}::uuid, ${budgetId}::uuid, 'ground beef', 'ground beef', '1 lb ground beef', 1, 'lb', 3),
      (${RECIPE_IDS.bread}::uuid, ${budgetId}::uuid, 'bananas', 'bananas', '3 bananas', 3, 'ea', 1),
      (${RECIPE_IDS.bread}::uuid, ${budgetId}::uuid, 'flour', 'flour', '2 cups flour', 2, 'cup', 2),
      (${RECIPE_IDS.bread}::uuid, ${budgetId}::uuid, 'sugar', 'sugar', '1 cup sugar', 1, 'cup', 3)
  `;
}

async function seedDocScreenshotPriceHistory(
  sql: Sql,
  pgUserId: string,
  budgetId: string,
): Promise<void> {
  const receiptId = DOCS_RECEIPT_ID;
  // Milk and bananas track the CURRENT weekly fixture levels (~$4.30/gal,
  // ~$0.85/lb): this receipt is dated the same day as the newest weekly run,
  // and an off-level price here ends the Price History line in a cliff.
  await writeReceiptImage(
    budgetId,
    receiptId,
    'Neighborhood Market',
    dateLabelFor(2),
    [
      { name: 'Spaghetti', cents: 562 },
      { name: 'Ground beef', cents: 900 },
      { name: 'Whole milk', cents: 430 },
      { name: 'Bananas', cents: 85 },
    ],
    { total: 1977 },
  );
  await sql`
    INSERT INTO receipts
      (id, budget_id, parse_status, needs_review, merchant_raw,
       merchant_normalized, receipt_date, total_amount, currency, fingerprint,
       line_item_count, created_by_user_id, image_path, thumbnail_path)
    VALUES
      (${receiptId}::uuid, ${budgetId}::uuid, 'C', false, 'Neighborhood Market',
       'NEIGHBORHOOD MARKET', CURRENT_DATE - 2, 1977, 'USD',
       'docs-family-budget-prices', 4, ${pgUserId}::uuid,
       ${`receipts/${budgetId}/${receiptId}.jpg`},
       ${`receipts/${budgetId}/${receiptId}_thumb.jpg`})
    ON CONFLICT (id) DO UPDATE SET
      receipt_date = EXCLUDED.receipt_date,
      total_amount = EXCLUDED.total_amount,
      line_item_count = EXCLUDED.line_item_count,
      image_path = EXCLUDED.image_path,
      thumbnail_path = EXCLUDED.thumbnail_path
  `;
  await sql`DELETE FROM receipt_line_items WHERE receipt_id = ${receiptId}::uuid`;
  await sql`
    INSERT INTO receipt_line_items
      (receipt_id, budget_id, line_no, raw_text, name_normalized,
       product_canonical, quantity, unit, unit_price, total_price,
       is_discount, taxonomy_version)
    VALUES
      (${receiptId}::uuid, ${budgetId}::uuid, 1, 'SPAGHETTI 1 LB', 'Spaghetti',
       'pasta', 1, 'lb', 562, 562, false, 1),
      (${receiptId}::uuid, ${budgetId}::uuid, 2, 'GROUND BEEF 1 LB', 'Ground beef',
       'ground beef', 1, 'lb', 900, 900, false, 1),
      (${receiptId}::uuid, ${budgetId}::uuid, 3, 'GROCERY WHOLE MILK', 'Whole milk',
       'milk', 1, 'gal', 430, 430, false, 1),
      (${receiptId}::uuid, ${budgetId}::uuid, 4, 'GROCERY BANANAS', 'Bananas',
       'bananas', 1, 'lb', 85, 85, false, 1)
  `;
  await sql`
    UPDATE receipt_line_items SET category_hint = 'Dairy'
    WHERE receipt_id = ${receiptId}::uuid AND product_canonical = 'milk'
  `;
  await sql`
    UPDATE receipt_line_items SET category_hint = 'Produce'
    WHERE receipt_id = ${receiptId}::uuid AND product_canonical = 'bananas'
  `;
}

/**
 * A YEAR of Family Budget receipts (docs fixture for the receipt reports):
 * weekly groceries at two stores (the secondary store ~7% cheaper, so
 * Stores & Savings has a real switch estimate), fuel every 12 days, dining
 * out, and quarterly clothing. Everything is deterministic (index math, no
 * randomness), dated relative to CURRENT_DATE so the trailing-12-month
 * windows are always populated at capture time. Milk drifts up (the price
 * trend), eggs wobble, and ice cream shrinks from 64 to 58 fl oz mid-year
 * (the package-size callout). Idempotent: replaces its own receipts by
 * fingerprint prefix.
 */
async function seedDocScreenshotReceiptYear(
  sql: Sql,
  pgUserId: string,
  budgetId: string,
): Promise<void> {
  await sql`
    DELETE FROM receipts
    WHERE budget_id = ${budgetId}::uuid AND fingerprint LIKE 'docs-yr-%'
  `;

  let seq = 0;
  const nextId = () =>
    `e4000000-0000-4000-8000-${(++seq).toString(16).padStart(12, '0')}`;

  interface SeedLine {
    prod: string;
    name: string;
    qty: number | null;
    unit: string | null;
    tot: number; // cents
    disc?: boolean; // reduction line (coupon); subtracts from the subtotal
  }

  const insertReceipt = async (
    daysAgo: number,
    store: { raw: string; norm: string },
    lines: SeedLine[],
  ) => {
    const id = nextId();
    const subtotal = lines.reduce((s, l) => s + (l.disc ? -l.tot : l.tot), 0);
    const tax = Math.round(subtotal * 0.06);
    await writeReceiptImage(
      budgetId,
      id,
      store.raw,
      dateLabelFor(daysAgo),
      lines.map((l) => ({ name: l.name, cents: l.tot, disc: l.disc })),
      { subtotal, tax, total: subtotal + tax },
    );
    await sql`
      INSERT INTO receipts
        (id, budget_id, parse_status, needs_review, merchant_raw,
         merchant_normalized, receipt_date, subtotal_amount, tax_amount,
         total_amount, currency, store_country, store_state, store_city,
         store_postal, fingerprint, line_item_count, created_by_user_id,
         image_path, thumbnail_path)
      VALUES
        (${id}::uuid, ${budgetId}::uuid, 'C', false, ${store.raw},
         ${store.norm}, CURRENT_DATE - ${daysAgo}::int, ${subtotal}, ${tax},
         ${subtotal + tax}, 'USD', 'US', 'ID', 'Boise', '83702',
         ${`docs-yr-${seq}`}, ${lines.length}, ${pgUserId}::uuid,
         ${`receipts/${budgetId}/${id}.jpg`},
         ${`receipts/${budgetId}/${id}_thumb.jpg`})
    `;
    let lineNo = 1;
    for (const l of lines) {
      await sql`
        INSERT INTO receipt_line_items
          (receipt_id, budget_id, line_no, raw_text, name_normalized,
           product_canonical, quantity, unit, total_price, is_discount,
           taxonomy_version)
        VALUES
          (${id}::uuid, ${budgetId}::uuid, ${lineNo}, ${l.name.toUpperCase()},
           ${l.name}, ${l.prod}, ${l.qty}, ${l.unit}, ${l.tot},
           ${l.disc ?? false}, 1)
      `;
      lineNo++;
    }
  };

  const MARKET = { raw: 'Neighborhood Market', norm: 'NEIGHBORHOOD MARKET' };
  const VALUE = { raw: 'Value Mart', norm: 'VALUE MART' };
  const GAS = { raw: 'Gas & Go', norm: 'GAS AND GO' };
  const TACO = { raw: 'Taco Fiesta', norm: 'TACO FIESTA' };
  const PIZZA = { raw: 'Bella Pizza', norm: 'BELLA PIZZA' };
  const THREAD = { raw: 'Thread & Co', norm: 'THREAD AND CO' };

  // 52 weekly grocery runs; every third week at the cheaper Value Mart.
  for (let w = 0; w < 52; w++) {
    const daysAgo = (51 - w) * 7 + 2;
    const atValueMart = w % 3 === 2;
    const store = atValueMart ? VALUE : MARKET;
    const discount = atValueMart ? 0.93 : 1;
    const price = (cents: number) => Math.round(cents * discount);
    const wobble = ((w * 7) % 5) - 2;

    const lines: SeedLine[] = [
      {
        prod: 'milk',
        // The two stores print milk under different names, so the Price
        // History product list shows the expandable receipt-name variants.
        name: atValueMart ? 'Milk Whole Gallon' : 'Whole milk',
        qty: 1,
        unit: 'gal',
        tot: price(379 + w + wobble * 3),
      },
      {
        prod: 'eggs',
        name: 'Eggs',
        qty: 12,
        unit: 'ct',
        tot: price(329 + Math.round(w * 1.5) + wobble * 6),
      },
      {
        prod: 'bread',
        name: 'Sourdough bread',
        qty: 1,
        unit: 'ea',
        tot: price(289 + (w > 26 ? 20 : 0)),
      },
      {
        prod: 'bananas',
        name: 'Bananas',
        qty: 1.8 + (w % 3) * 0.4,
        unit: 'lb',
        tot: price(Math.round((1.8 + (w % 3) * 0.4) * (62 + w * 0.4))),
      },
      {
        prod: 'chicken',
        name: 'Chicken breast',
        qty: 2.1,
        unit: 'lb',
        tot: price(Math.round(2.1 * (319 + w))),
      },
      {
        prod: 'cheese',
        name: 'Cheddar cheese',
        qty: 8,
        unit: 'oz',
        tot: price(449 + wobble * 4),
      },
    ];
    if (w % 2 === 0) {
      lines.push({
        prod: 'yogurt',
        name: 'Greek yogurt',
        qty: 32,
        unit: 'oz',
        tot: price(389),
      });
      // The shrinkflation story: same price, smaller tub after week 29.
      lines.push({
        prod: 'ice cream',
        name: 'Vanilla ice cream',
        qty: w < 30 ? 64 : 58,
        unit: 'fl oz',
        tot: price(549),
      });
    }
    if (w % 4 === 1) {
      lines.push({
        prod: 'coffee',
        name: 'Ground coffee',
        qty: 12,
        unit: 'oz',
        tot: price(1049 + w),
      });
      lines.push({
        prod: 'paper towels',
        name: 'Paper towels',
        qty: 6,
        unit: 'ea',
        tot: price(1299),
      });
    }
    if (w % 6 === 3) {
      lines.push({
        prod: 'laundry detergent',
        name: 'Laundry detergent',
        qty: 92,
        unit: 'fl oz',
        tot: price(1199),
      });
      lines.push({
        prod: 'apples',
        name: 'Honeycrisp apples',
        qty: 2.5,
        unit: 'lb',
        tot: price(Math.round(2.5 * 148)),
      });
    }
    // The newest grocery run carries a coupon so the docs line-items capture
    // shows a reduction row (leading minus, disabled deductible box).
    if (w === 51) {
      lines.push({
        prod: 'coupon',
        name: 'Digital coupon',
        qty: null,
        unit: null,
        tot: 150,
        disc: true,
      });
    }
    await insertReceipt(daysAgo, store, lines);
  }

  // Fuel every 12 days: per-gallon price easing down over the year.
  for (let i = 0; i < 30; i++) {
    const daysAgo = (29 - i) * 12 + 4;
    const gallons = 11.4 + (i % 3) * 0.7;
    const perGal = 349 - i;
    await insertReceipt(daysAgo, GAS, [
      {
        prod: 'fuel',
        name: 'Regular unleaded',
        qty: Math.round(gallons * 10) / 10,
        unit: 'gal',
        tot: Math.round(gallons * perGal),
      },
    ]);
  }

  // Dining out: tacos every ~3 weeks, pizza monthly.
  for (let i = 0; i < 17; i++) {
    await insertReceipt((16 - i) * 21 + 6, TACO, [
      {
        prod: 'fast food',
        name: 'Burrito combo',
        qty: 2,
        unit: 'ea',
        tot: 1890 + (i % 4) * 40,
      },
      { prod: 'soda', name: 'Fountain drink', qty: 2, unit: 'ea', tot: 458 },
    ]);
  }
  for (let i = 0; i < 12; i++) {
    await insertReceipt((11 - i) * 30 + 9, PIZZA, [
      {
        prod: 'restaurant meal',
        name: 'Family pizza night',
        qty: 1,
        unit: 'ea',
        tot: 3450 + (i % 3) * 125,
      },
    ]);
  }

  // Clothing, quarterly.
  for (let i = 0; i < 4; i++) {
    const lines: SeedLine[] = [
      {
        prod: 'clothing',
        name: 'Kids clothes',
        qty: 3,
        unit: 'ea',
        tot: 4497 + i * 200,
      },
    ];
    if (i % 2 === 0) {
      lines.push({
        prod: 'shoes',
        name: 'Running shoes',
        qty: 1,
        unit: 'ea',
        tot: 5499,
      });
    }
    await insertReceipt((3 - i) * 91 + 12, THREAD, lines);
  }

  console.log(`  ✓ Created: ${seq} Family Budget receipts (docs year fixture)`);
}

async function seedDocScreenshotCloseout(
  sql: Sql,
  pgUserId: string,
  budgetId: string,
): Promise<void> {
  await sql`
    INSERT INTO shopping_lists
      (id, budget_id, name, created_by_user_id, archived, sort_order)
    VALUES
      (${CLOSEOUT_LIST_ID}::uuid, ${budgetId}::uuid, 'Completed grocery trip',
       ${pgUserId}::uuid, true, 4)
    ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, archived = true
  `;
  await sql`DELETE FROM shopping_list_items WHERE list_id = ${CLOSEOUT_LIST_ID}::uuid`;
  await sql`
    INSERT INTO shopping_list_items
      (list_id, budget_id, product_canonical, name, raw_input, quantity,
       category_hint, is_checked, checked_by_user_id, checked_at,
       added_by_user_id, sort_order, closed_out_receipt_id,
       planned_unit_price, actual_unit_price)
    VALUES
      (${CLOSEOUT_LIST_ID}::uuid, ${budgetId}::uuid, 'bananas', 'Bananas', 'Bananas', 1, 'Produce', true, ${pgUserId}::uuid, NOW(), ${pgUserId}::uuid, 1, ${DOCS_RECEIPT_ID}::uuid, 600, 650),
      (${CLOSEOUT_LIST_ID}::uuid, ${budgetId}::uuid, 'apples', 'Apples', 'Apples', 1, 'Produce', true, ${pgUserId}::uuid, NOW(), ${pgUserId}::uuid, 2, ${DOCS_RECEIPT_ID}::uuid, 700, 750),
      (${CLOSEOUT_LIST_ID}::uuid, ${budgetId}::uuid, 'milk', 'Whole milk', 'Whole milk', 1, 'Dairy', true, ${pgUserId}::uuid, NOW(), ${pgUserId}::uuid, 3, ${DOCS_RECEIPT_ID}::uuid, 650, 700),
      (${CLOSEOUT_LIST_ID}::uuid, ${budgetId}::uuid, 'eggs', 'Eggs', 'Eggs', 1, 'Dairy', true, ${pgUserId}::uuid, NOW(), ${pgUserId}::uuid, 4, ${DOCS_RECEIPT_ID}::uuid, 650, 700),
      (${CLOSEOUT_LIST_ID}::uuid, ${budgetId}::uuid, 'bread', 'Bread', 'Bread', 1, 'Bakery', true, ${pgUserId}::uuid, NOW(), ${pgUserId}::uuid, 5, ${DOCS_RECEIPT_ID}::uuid, 700, 750),
      (${CLOSEOUT_LIST_ID}::uuid, ${budgetId}::uuid, 'buns and rolls', 'Dinner rolls', 'Dinner rolls', 1, 'Bakery', true, ${pgUserId}::uuid, NOW(), ${pgUserId}::uuid, 6, ${DOCS_RECEIPT_ID}::uuid, 718, 743)
  `;
}

async function seedDocScreenshotCollaborators(
  sql: Sql,
  pgUserId: string,
  budgetId: string,
): Promise<void> {
  // This fixture only runs under DOCS_SCREENSHOTS=1, where the seed creates
  // the collaborators with these user-presentable identities (the switch in
  // seed-e2e-data.ts / e2e/fixtures/test-users.ts).
  await sql`
    INSERT INTO budget_access
      (budget_id, shared_by_user_id, shared_with_email, shared_with_user_id,
       permission, accepted_at)
    SELECT ${budgetId}::uuid, ${pgUserId}::uuid, u.email, u.id,
           CASE WHEN u.email = 'sam@example.com' THEN 'edit' ELSE 'view' END,
           NOW()
    FROM users u
    WHERE u.email IN ('sam@example.com', 'riley@example.com')
    ON CONFLICT (budget_id, shared_with_email) DO UPDATE SET
      shared_with_user_id = EXCLUDED.shared_with_user_id,
      permission = EXCLUDED.permission,
      accepted_at = EXCLUDED.accepted_at
  `;
}

async function seedDocScreenshotReportFlows(
  sql: Sql,
  budgetId: string,
): Promise<void> {
  await sql`
    WITH fixture(id, name, amount, days_until, sort_order) AS (
      VALUES
        ('d4000000-0000-4000-8000-000000000001'::uuid, 'Home Insurance', 14500, -5, 40),
        ('d4000000-0000-4000-8000-000000000002'::uuid, 'Car Insurance', 11800, -2, 41),
        ('d4000000-0000-4000-8000-000000000003'::uuid, 'Electric Bill', 9200, 2, 42),
        ('d4000000-0000-4000-8000-000000000004'::uuid, 'Phone Bill', 6800, 5, 43),
        ('d4000000-0000-4000-8000-000000000005'::uuid, 'Internet Bill', 8000, 9, 44),
        ('d4000000-0000-4000-8000-000000000006'::uuid, 'Water Bill', 5400, 14, 45)
    )
    INSERT INTO flows
      (id, budget_id, account_id, category_id, name, description, sort_order)
    SELECT fixture.id, ${budgetId}::uuid, accounts.id, categories.id,
           fixture.name, 'Documentation report fixture.', fixture.sort_order
    FROM fixture
    CROSS JOIN LATERAL (
      SELECT id FROM accounts WHERE budget_id = ${budgetId}::uuid ORDER BY sort_order LIMIT 1
    ) accounts
    CROSS JOIN LATERAL (
      SELECT id FROM categories WHERE budget_id = ${budgetId}::uuid AND name = 'Housing' LIMIT 1
    ) categories
    ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name
  `;
  await sql`
    INSERT INTO schedules (id, flow_id, amount, one_time_date)
    SELECT ('e4' || substring(f.id::text, 3))::uuid, f.id, fixture.amount,
           CURRENT_DATE + fixture.days_until
    FROM (VALUES
      ('Home Insurance', 14500, -5), ('Car Insurance', 11800, -2),
      ('Electric Bill', 9200, 2), ('Phone Bill', 6800, 5),
      ('Internet Bill', 8000, 9), ('Water Bill', 5400, 14)
    ) fixture(name, amount, days_until)
    INNER JOIN flows f ON f.budget_id = ${budgetId}::uuid AND f.name = fixture.name
    ON CONFLICT (id) DO UPDATE SET
      amount = EXCLUDED.amount, one_time_date = EXCLUDED.one_time_date
  `;
}

async function seedDocScreenshotThemes(
  sql: Sql,
  pgUserId: string,
): Promise<void> {
  const backup = JSON.parse(
    readFileSync(
      resolve(process.cwd(), 'test-data/Medieval_theme_2026-06-14.json'),
      'utf8',
    ),
  ) as { theme: { data: unknown } };
  await sql`
    INSERT INTO user_themes
      (id, user_id, name, description, theme_data, is_ai_generated,
       is_public, is_revoked)
    VALUES
      ('d2000000-0000-4000-8000-000000000001'::uuid, ${pgUserId}::uuid,
       'Evening Ledger', 'Warm colors for relaxed evening planning.',
       ${sql.json(backup.theme.data)}, false, false, false),
      ('d2000000-0000-4000-8000-000000000002'::uuid, ${pgUserId}::uuid,
       'Family Colors', 'A friendly palette for the household budget.',
       ${sql.json(backup.theme.data)}, false, true, false)
    ON CONFLICT (id) DO UPDATE SET
      name = EXCLUDED.name,
      description = EXCLUDED.description,
      theme_data = EXCLUDED.theme_data,
      is_public = EXCLUDED.is_public,
      is_revoked = EXCLUDED.is_revoked
  `;
  await sql`
    UPDATE user_themes SET like_count = 14
    WHERE id = 'd2000000-0000-4000-8000-000000000002'::uuid
  `;
  // Put 'Evening Ledger' on one budget so the "Theme In Use" delete dialog is
  // reachable. It has to be a budget no other docs capture opens, because a
  // budget's theme repaints the whole app while that budget is current, and
  // the docs projects run spec files in parallel. 'Lake Cabin' (seeded as
  // 'SSE Sandbox') is referenced by no docs spec and no help page.
  await sql`
    UPDATE budgets SET theme_id = 'd2000000-0000-4000-8000-000000000001'::uuid
    WHERE name = 'Lake Cabin'
  `;
}

async function seedDocScreenshotShoppingLists(
  sql: Sql,
  pgUserId: string,
  budgetId: string,
): Promise<void> {
  await sql`
    INSERT INTO shopping_lists
      (id, budget_id, name, created_by_user_id, sort_order)
    VALUES
      (${SHOPPING_LIST_ID}::uuid, ${budgetId}::uuid, 'Groceries', ${pgUserId}::uuid, 1),
      ('c1000000-0000-4000-8000-000000000002'::uuid, ${budgetId}::uuid, 'Costco run', ${pgUserId}::uuid, 2),
      ('c1000000-0000-4000-8000-000000000003'::uuid, ${budgetId}::uuid, 'Hardware', ${pgUserId}::uuid, 3)
    ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name
  `;
  await sql`DELETE FROM shopping_list_items WHERE list_id = ${SHOPPING_LIST_ID}::uuid`;
  await sql`
    INSERT INTO shopping_list_items
      (list_id, budget_id, product_canonical, name, raw_input, quantity,
       category_hint, is_checked, checked_by_user_id, checked_at,
       added_by_user_id, manual_unit_price, sort_order)
    VALUES
      (${SHOPPING_LIST_ID}::uuid, ${budgetId}::uuid, 'bananas', 'Bananas', 'Bananas', 1, 'Produce', false, null, null, ${pgUserId}::uuid, 499, 1),
      (${SHOPPING_LIST_ID}::uuid, ${budgetId}::uuid, 'apples', 'Apples', 'Apples', 1, 'Produce', false, null, null, ${pgUserId}::uuid, 699, 2),
      (${SHOPPING_LIST_ID}::uuid, ${budgetId}::uuid, 'milk', 'Whole milk', 'Whole milk', 1, 'Dairy', false, null, null, ${pgUserId}::uuid, 599, 3),
      (${SHOPPING_LIST_ID}::uuid, ${budgetId}::uuid, 'eggs', 'Eggs', 'Eggs', 1, 'Dairy', false, null, null, ${pgUserId}::uuid, 499, 4),
      (${SHOPPING_LIST_ID}::uuid, ${budgetId}::uuid, 'bread', 'Sourdough bread', 'Sourdough bread', 1, 'Bakery', false, null, null, ${pgUserId}::uuid, 599, 5),
      (${SHOPPING_LIST_ID}::uuid, ${budgetId}::uuid, 'tortillas', 'Tortillas', 'Tortillas', 1, 'Bakery', false, null, null, ${pgUserId}::uuid, 499, 6),
      (${SHOPPING_LIST_ID}::uuid, ${budgetId}::uuid, null, 'Coffee filters', 'Coffee filters', 1, 'Pantry', false, null, null, ${pgUserId}::uuid, null, 7),
      (${SHOPPING_LIST_ID}::uuid, ${budgetId}::uuid, null, 'Dish soap', 'Dish soap', 1, 'Household', false, null, null, ${pgUserId}::uuid, null, 8),
      (${SHOPPING_LIST_ID}::uuid, ${budgetId}::uuid, null, 'Paper towels', 'Paper towels', 1, 'Household', false, null, null, ${pgUserId}::uuid, null, 9),
      (${SHOPPING_LIST_ID}::uuid, ${budgetId}::uuid, 'cheese', 'Cheddar cheese', 'Cheddar cheese', 1, 'Dairy', true, ${pgUserId}::uuid, NOW(), ${pgUserId}::uuid, 399, 10),
      (${SHOPPING_LIST_ID}::uuid, ${budgetId}::uuid, 'buns and rolls', 'Dinner rolls', 'Dinner rolls', 1, 'Bakery', true, ${pgUserId}::uuid, NOW(), ${pgUserId}::uuid, 425, 11)
  `;
}

/**
 * The two list-intelligence cards under an open list (Due to rebuy + Budget
 * forecast), which the weekly-groceries year cannot produce on its own.
 *
 * **Due to rebuy** needs a product bought on at least three separate days whose
 * usual gap has since elapsed. Every product in the weekly fixture was bought
 * within the last week or two, so nothing is ever overdue. These six receipts
 * add four products on a slower cadence that has lapsed, at Neighborhood Market
 * so they sit inside the existing store story. They deliberately use products
 * the weekly run does not carry, so no per-product report shifts, and none is
 * already on the Groceries list, which would exclude it from the card.
 *
 * Purchase dates and the cadence each one yields (cadence = span / gaps):
 *   olive oil     200, 165, 130 days ago -> every 35 days, 130 since, 95 overdue
 *   peanut butter 200, 165, 130, 95      -> every 35 days,  95 since, 60 overdue
 *   rice          200, 150, 100          -> every 50 days, 100 since, 50 overdue
 *   toothpaste    200, 150, 100          -> every 50 days, 100 since, 50 overdue
 *
 * **Budget forecast** needs a product on the list mapped to a budget Flow. The
 * four grocery staples map to the budget's own Groceries flow; the remaining
 * keyed products stay unmapped so the card also shows its "not mapped yet"
 * note, which is the state most readers will be in.
 *
 * Idempotent: replaces its own receipts by fingerprint prefix, and the mapping
 * upsert matches the table's one-rule-per-product constraint.
 */
async function seedDocScreenshotListInsights(
  sql: Sql,
  pgUserId: string,
  budgetId: string,
): Promise<void> {
  await sql`
    DELETE FROM receipts
    WHERE budget_id = ${budgetId}::uuid AND fingerprint LIKE 'docs-rebuy-%'
  `;

  interface RebuyLine {
    prod: string;
    name: string;
    qty: number;
    unit: string;
    tot: number;
  }
  const OIL: RebuyLine = {
    prod: 'olive oil',
    name: 'Olive oil',
    qty: 16,
    unit: 'fl oz',
    tot: 1199,
  };
  const PB: RebuyLine = {
    prod: 'peanut butter',
    name: 'Peanut butter',
    qty: 16,
    unit: 'oz',
    tot: 449,
  };
  const RICE: RebuyLine = {
    prod: 'rice',
    name: 'Jasmine rice',
    qty: 5,
    unit: 'lb',
    tot: 899,
  };
  const PASTE: RebuyLine = {
    prod: 'toothpaste',
    name: 'Toothpaste',
    qty: 1,
    unit: 'ea',
    tot: 399,
  };

  const runs: Array<{ daysAgo: number; lines: RebuyLine[] }> = [
    { daysAgo: 200, lines: [OIL, PB, RICE, PASTE] },
    { daysAgo: 165, lines: [OIL, PB] },
    { daysAgo: 150, lines: [RICE, PASTE] },
    { daysAgo: 130, lines: [OIL, PB] },
    { daysAgo: 100, lines: [RICE, PASTE] },
    { daysAgo: 95, lines: [PB] },
  ];

  let seq = 0;
  for (const run of runs) {
    seq++;
    const id = `e5000000-0000-4000-8000-${seq.toString(16).padStart(12, '0')}`;
    const subtotal = run.lines.reduce((s, l) => s + l.tot, 0);
    const tax = Math.round(subtotal * 0.06);
    await writeReceiptImage(
      budgetId,
      id,
      'Neighborhood Market',
      dateLabelFor(run.daysAgo),
      run.lines.map((l) => ({ name: l.name, cents: l.tot })),
      { subtotal, tax, total: subtotal + tax },
    );
    await sql`
      INSERT INTO receipts
        (id, budget_id, parse_status, needs_review, merchant_raw,
         merchant_normalized, receipt_date, subtotal_amount, tax_amount,
         total_amount, currency, store_country, store_state, store_city,
         store_postal, fingerprint, line_item_count, created_by_user_id,
         image_path, thumbnail_path)
      VALUES
        (${id}::uuid, ${budgetId}::uuid, 'C', false, 'Neighborhood Market',
         'NEIGHBORHOOD MARKET', CURRENT_DATE - ${run.daysAgo}::int,
         ${subtotal}, ${tax}, ${subtotal + tax}, 'USD', 'US', 'ID', 'Boise',
         '83702', ${`docs-rebuy-${seq}`}, ${run.lines.length},
         ${pgUserId}::uuid, ${`receipts/${budgetId}/${id}.jpg`},
         ${`receipts/${budgetId}/${id}_thumb.jpg`})
    `;
    let lineNo = 1;
    for (const l of run.lines) {
      await sql`
        INSERT INTO receipt_line_items
          (receipt_id, budget_id, line_no, raw_text, name_normalized,
           product_canonical, quantity, unit, total_price, is_discount,
           taxonomy_version)
        VALUES
          (${id}::uuid, ${budgetId}::uuid, ${lineNo}, ${l.name.toUpperCase()},
           ${l.name}, ${l.prod}, ${l.qty}, ${l.unit}, ${l.tot}, false, 1)
      `;
      lineNo++;
    }
  }

  // Budget forecast: the list's grocery staples draw from the Groceries flow.
  await sql`
    INSERT INTO product_budget_mappings
      (budget_id, product_canonical, taxonomy_version, flow_id,
       created_by_user_id, source)
    SELECT ${budgetId}::uuid, prod, 1, f.id, ${pgUserId}::uuid, 'M'
    FROM (VALUES ('milk'), ('eggs'), ('bread'), ('cheese')) AS seed(prod)
    CROSS JOIN LATERAL (
      SELECT id FROM flows
      WHERE budget_id = ${budgetId}::uuid AND name = 'Groceries'
      LIMIT 1
    ) f
    ON CONFLICT (budget_id, product_canonical, taxonomy_version)
      DO UPDATE SET flow_id = EXCLUDED.flow_id
  `;
}

export async function seedDocScreenshotIconSet(
  sql: Sql,
  pgUserId: string,
  budgetId?: string,
): Promise<void> {
  await sql`
    INSERT INTO icon_sets
      (id, creator_id, name, description, icon_style, use_defaults,
       is_public, like_count, icon_count)
    VALUES
      (${DOCS_ICON_SET_ID}::uuid, ${pgUserId}::uuid, 'Family Icons',
       'Friendly icons for the Family Budget demo.', 'rounded outline', true,
       true, 18, 4)
    ON CONFLICT (id) DO UPDATE SET
      name = EXCLUDED.name,
      description = EXCLUDED.description,
      use_defaults = EXCLUDED.use_defaults,
      is_public = EXCLUDED.is_public,
      like_count = EXCLUDED.like_count,
      icon_count = EXCLUDED.icon_count
  `;
  await sql`DELETE FROM icon_set_items WHERE icon_set_id = ${DOCS_ICON_SET_ID}::uuid`;
  await sql`
    INSERT INTO icon_set_items
      (icon_set_id, key, name, description, svg, status, creator_user_id,
       category, tags)
    VALUES
      (${DOCS_ICON_SET_ID}::uuid, 'Diamond', 'Diamond', 'A diamond',
       ${DIAMOND_SVG}, 'generated', ${pgUserId}::uuid,
       'Banking & Finance', ARRAY['gold', 'precious metals', 'assets', 'investment', 'valuable']),
      (${DOCS_ICON_SET_ID}::uuid, 'Groceries', 'Groceries', 'A grocery basket',
       '<svg viewBox="0 0 24 24"><path d="M5 10h14l-2 9H7zM8 10l4-6 4 6" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
       'generated', ${pgUserId}::uuid, 'Food', ARRAY['food', 'shopping']),
      (${DOCS_ICON_SET_ID}::uuid, 'Housing', 'Home', 'A welcoming home',
       '<svg viewBox="0 0 24 24"><path d="M3 11l9-8 9 8v10h-7v-6h-4v6H3z"/></svg>',
       'generated', ${pgUserId}::uuid, 'Housing', ARRAY['home', 'house']),
      (${DOCS_ICON_SET_ID}::uuid, 'Salary', 'Paycheck', 'A paycheck envelope',
       '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 8l9 6 9-6" fill="none" stroke="white" stroke-width="2"/></svg>',
       'generated', ${pgUserId}::uuid, 'Banking & Finance', ARRAY['income', 'paycheck'])
  `;
  await sql`
    UPDATE icon_set_items SET like_count = 9
    WHERE icon_set_id = ${DOCS_ICON_SET_ID}::uuid
  `;
  if (budgetId) {
    await sql`
      UPDATE budgets SET icon_set_id = ${DOCS_ICON_SET_ID}::uuid
      WHERE id = ${budgetId}::uuid
    `;
  }
}

/** Fixture bank connections, so the Linked Accounts captures have something
 * to show. The documentation fixture cannot run the real Plaid Link flow, and
 * without rows here every bank-linking capture is blocked.
 *
 * Nothing in this fixture reaches Plaid. `plaid_institutions` is pre-populated
 * for both institution ids, which is what the lazy backfill on
 * `GET /api/plaid/accounts` checks before it would call
 * `/institutions/get_by_id`. The access tokens are deliberately not real
 * ciphertext: the only reader is `GET /api/plaid/balances`, which catches the
 * decrypt failure per item and falls back to `last_fetched_balance`.
 *
 * Institution names are fictional on purpose. These images are published, and
 * a fabricated logo under a real bank's name would read as that bank's.
 */
const PLAID_ITEM_ACTIVE_ID = 'd6000000-0000-4000-8000-000000000001';
const PLAID_ITEM_REAUTH_ID = 'd6000000-0000-4000-8000-000000000002';
const PLAID_ACCOUNT_CHECKING_ID = 'd6000000-0000-4000-8000-000000000011';
const PLAID_BANK_ACCOUNT_ID = 'd6000000-0000-4000-8000-000000000021';

/** A 152x152 base64 PNG standing in for the logo Plaid returns, matching the
 * shape `plaid_institutions.logo` stores. */
async function institutionLogo(
  initial: string,
  color: string,
): Promise<string> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="152" height="152">
    <rect width="152" height="152" rx="32" fill="${color}"/>
    <text x="76" y="76" fill="#ffffff" font-family="Helvetica, Arial, sans-serif"
      font-size="80" font-weight="bold" text-anchor="middle"
      dominant-baseline="central">${initial}</text>
  </svg>`;
  const png = await sharp(Buffer.from(svg)).png().toBuffer();
  return png.toString('base64');
}

async function seedDocScreenshotPlaid(
  sql: Sql,
  pgUserId: string,
  bankBudgetId: string,
): Promise<void> {
  const [northgate, riverbend] = await Promise.all([
    institutionLogo('N', '#1d4ed8'),
    institutionLogo('R', '#047857'),
  ]);

  await sql`
    INSERT INTO plaid_institutions (institution_id, name, logo, primary_color, url)
    VALUES
      ('ins_docs_northgate', 'Northgate Bank', ${northgate}, '#1d4ed8', 'https://example.com'),
      ('ins_docs_riverbend', 'Riverbend Credit Union', ${riverbend}, '#047857', 'https://example.com')
    ON CONFLICT (institution_id) DO UPDATE SET
      name = EXCLUDED.name, logo = EXCLUDED.logo,
      primary_color = EXCLUDED.primary_color, url = EXCLUDED.url
  `;

  // Fixed connection dates: the row renders "Connected <date>", so a relative
  // date would rewrite every bank-linking PNG on each capture run.
  await sql`
    INSERT INTO plaid_items
      (id, user_id, access_token, item_id, institution_id, institution_name,
       status, created_at)
    VALUES
      (${PLAID_ITEM_ACTIVE_ID}::uuid, ${pgUserId}::uuid, 'docs-fixture-not-a-token',
       'docs-item-northgate', 'ins_docs_northgate', 'Northgate Bank',
       'active', TIMESTAMPTZ '2026-03-12 09:00:00+00'),
      (${PLAID_ITEM_REAUTH_ID}::uuid, ${pgUserId}::uuid, 'docs-fixture-not-a-token',
       'docs-item-riverbend', 'ins_docs_riverbend', 'Riverbend Credit Union',
       'requires_update', TIMESTAMPTZ '2026-05-04 09:00:00+00')
    ON CONFLICT (id) DO UPDATE SET
      institution_name = EXCLUDED.institution_name,
      status = EXCLUDED.status,
      created_at = EXCLUDED.created_at
  `;

  await sql`
    INSERT INTO plaid_accounts
      (id, plaid_item_id, account_id, name, official_name, type, subtype, mask,
       last_fetched_balance, last_fetched_at)
    VALUES
      (${PLAID_ACCOUNT_CHECKING_ID}::uuid, ${PLAID_ITEM_ACTIVE_ID}::uuid,
       'docs-acct-northgate-checking', 'Everyday Checking',
       'Northgate Everyday Checking', 'depository', 'checking', '4021',
       284713, TIMESTAMPTZ '2026-07-20 09:00:00+00'),
      ('d6000000-0000-4000-8000-000000000012'::uuid, ${PLAID_ITEM_ACTIVE_ID}::uuid,
       'docs-acct-northgate-savings', 'Reserve Savings',
       'Northgate Reserve Savings', 'depository', 'savings', '8890',
       912050, TIMESTAMPTZ '2026-07-20 09:00:00+00'),
      ('d6000000-0000-4000-8000-000000000013'::uuid, ${PLAID_ITEM_REAUTH_ID}::uuid,
       'docs-acct-riverbend-checking', 'Member Checking',
       'Riverbend Member Checking', 'depository', 'checking', '3157',
       NULL, NULL)
    ON CONFLICT (id) DO UPDATE SET
      name = EXCLUDED.name, mask = EXCLUDED.mask,
      last_fetched_balance = EXCLUDED.last_fetched_balance
  `;

  // A second budget carries the bank-linked state, so Family Budget keeps its
  // unflagged behaviour. Setting plaid_data_present on Family Budget would
  // force Integrated AI on in its Match Transactions dialog and replace the
  // file drop area with the bank-account list, breaking the file-uploads
  // captures.
  await sql`
    INSERT INTO accounts (id, budget_id, name, description, balance, icon_name, sort_order)
    VALUES (
      ${PLAID_BANK_ACCOUNT_ID}::uuid, ${bankBudgetId}::uuid, 'Everyday Checking',
      'Linked to Northgate Bank.', 284713, 'CreditCard', 1
    )
    ON CONFLICT (id) DO UPDATE SET
      name = EXCLUDED.name, balance = EXCLUDED.balance
  `;
  await sql`
    UPDATE accounts SET plaid_account_id = ${PLAID_ACCOUNT_CHECKING_ID}::uuid
    WHERE id = ${PLAID_BANK_ACCOUNT_ID}::uuid
  `;
  await sql`
    UPDATE plaid_accounts SET budget_account_id = ${PLAID_BANK_ACCOUNT_ID}::uuid
    WHERE id = ${PLAID_ACCOUNT_CHECKING_ID}::uuid
  `;
  await sql`
    UPDATE budgets SET plaid_data_present = true WHERE id = ${bankBudgetId}::uuid
  `;
}

export async function seedDocScreenshotData(
  sql: Sql,
  pgUserId: string,
  budgetId: string,
  /** The budget that carries the bank-linked state, kept separate from
   * Family Budget. See `seedDocScreenshotPlaid`. */
  bankBudgetId: string,
): Promise<void> {
  await sql`
    UPDATE users SET username = 'family-demo' WHERE id = ${pgUserId}::uuid
  `;
  await sql`
    UPDATE budgets SET name = 'Family Budget', access_type = 2
    WHERE id = ${budgetId}::uuid
  `;
  // The budgets grid appears in published captures, so every fixture budget
  // needs a name a real user's budget WORKSPACE would have. A budget here is
  // a whole workspace (accounts, categories, planner, history): a personal
  // budget, a household, a small business, a property, a group treasury, or
  // the documented "sandbox budget for trying something new". Never a
  // savings goal like "Vacation Fund" (that would be a category or flow).
  // Keyed by the seed names so no budget IDs need importing;
  // docs-screenshots specs that open one of these by name use the docs name.
  await sql`
    UPDATE budgets SET name = CASE name
      WHEN 'Sharing Budget' THEN ${"Jordan's Personal"}
      WHEN 'Notify Budget' THEN 'Side Business'
      WHEN 'Resolve Sandbox' THEN 'Rental Property'
      WHEN 'Schedule Sandbox' THEN ${"Mom's Budget"}
      WHEN 'Tab Buffer Sandbox' THEN 'Book Club'
      WHEN 'SSE Sandbox' THEN 'Lake Cabin'
      WHEN 'Categories Sandbox' THEN 'Scout Troop'
      WHEN 'Rename Target' THEN 'Road Trip 2026'
      WHEN 'History Sandbox' THEN 'Wedding'
      WHEN 'Receipts Sandbox' THEN 'Neighborhood HOA'
      WHEN 'Insights Sandbox' THEN 'Softball League'
      WHEN 'Recap Sandbox' THEN 'Sandbox'
      WHEN 'Receipt Volume Sandbox' THEN 'Food Truck'
      WHEN 'PDF Import Sandbox' THEN 'College Budget'
      WHEN 'Community Sandbox' THEN 'Church Group'
      WHEN 'Community Empty' THEN '2027 Planning'
      WHEN 'Stranger Budget' THEN 'Weekend Projects'
      ELSE name
    END
    WHERE name IN (
      'Sharing Budget', 'Notify Budget', 'Resolve Sandbox', 'Schedule Sandbox',
      'Tab Buffer Sandbox', 'SSE Sandbox', 'Categories Sandbox',
      'Rename Target', 'History Sandbox', 'Receipts Sandbox',
      'Insights Sandbox', 'Recap Sandbox', 'Receipt Volume Sandbox',
      'PDF Import Sandbox', 'Community Sandbox', 'Community Empty',
      'Stranger Budget'
    )
  `;
  await sql`
    UPDATE schedules
    SET start_date = CURRENT_DATE - 45
    WHERE flow_id IN (
      SELECT id FROM flows WHERE budget_id = ${budgetId}::uuid
    )
  `;
  await sql`
    UPDATE accounts SET icon_name = CASE name
      WHEN 'Checking' THEN 'CreditCard'
      WHEN 'Savings' THEN 'PiggyBank'
      ELSE 'Wallet'
    END
    WHERE budget_id = ${budgetId}::uuid
  `;
  await sql`
    UPDATE categories SET icon_name = CASE name
      WHEN 'Income' THEN 'TrendingUp'
      WHEN 'Expenses' THEN 'Receipt'
      WHEN 'Transfers' THEN 'ArrowLeftRight'
      WHEN 'Salary' THEN 'Briefcase'
      WHEN 'Housing' THEN 'House'
      WHEN 'Groceries' THEN 'ShoppingBasket'
      ELSE 'FolderKanban'
    END
    WHERE budget_id = ${budgetId}::uuid
  `;
  await sql`
    UPDATE schedules SET
      amount = 180000,
      start_date = (date_trunc('month', CURRENT_DATE) - INTERVAL '2 months')::date
    WHERE flow_id IN (
      SELECT id FROM flows WHERE budget_id = ${budgetId}::uuid AND name = 'Rent'
    )
  `;
  await seedDocScreenshotRecipes(sql, pgUserId, budgetId);
  await seedDocScreenshotPriceHistory(sql, pgUserId, budgetId);
  await seedDocScreenshotReceiptYear(sql, pgUserId, budgetId);
  await seedDocScreenshotShoppingLists(sql, pgUserId, budgetId);
  await seedDocScreenshotListInsights(sql, pgUserId, budgetId);
  await seedDocScreenshotCloseout(sql, pgUserId, budgetId);
  await seedDocScreenshotCollaborators(sql, pgUserId, budgetId);
  await seedDocScreenshotReportFlows(sql, budgetId);
  await seedDocScreenshotThemes(sql, pgUserId);
  await seedDocScreenshotIconSet(sql, pgUserId, budgetId);
  await seedDocScreenshotPlaid(sql, pgUserId, bankBudgetId);
  await seedDocScreenshotPublicBudget(sql, pgUserId);
  await seedDocScreenshotBlockedUser(sql, pgUserId);
  await seedDocScreenshotSharingExtras(sql, pgUserId);
  await seedDocScreenshotSubscription(sql, pgUserId);
  await seedDocScreenshotBillDigest(sql, pgUserId, budgetId);
  console.log('  Family Budget documentation fixture created');
}

/**
 * S13: give the docs user a normal paid subscription instead of the e2e
 * seed's manual premium override, so the Billing captures photograph the
 * state almost every Premium reader is in: the Premium Plan row with its
 * price, a Next Billing Date, and the Manage Subscription link, none of
 * which the Complimentary Premium branch renders. The synthetic Paddle ids
 * are never dereferenced by the capture flows (the portal opens only on
 * click, which no spec does).
 */
async function seedDocScreenshotSubscription(
  sql: Sql,
  pgUserId: string,
): Promise<void> {
  await sql`
    UPDATE users SET manual_premium_override = false
    WHERE id = ${pgUserId}::uuid
  `;
  // created_at is the allowance anchor (the premium activation day), so it
  // matches current_period_start and the period ends exactly one month
  // later: the Next Billing Date and the allowance reset land on the same
  // day-of-month, as they do for a real subscriber.
  await sql`
    INSERT INTO subscriptions
      (user_id, status, tier, source, subscription_id, customer_id,
       created_at, current_period_start, current_period_end)
    VALUES
      (${pgUserId}::uuid, 'active', 'premium', 'paddle',
       'sub_docs_fixture', 'ctm_docs_fixture',
       NOW() - INTERVAL '15 days', NOW() - INTERVAL '15 days',
       NOW() - INTERVAL '15 days' + INTERVAL '1 month')
    ON CONFLICT (user_id) DO UPDATE SET
      status = EXCLUDED.status,
      tier = EXCLUDED.tier,
      source = EXCLUDED.source,
      subscription_id = EXCLUDED.subscription_id,
      customer_id = EXCLUDED.customer_id,
      created_at = EXCLUDED.created_at,
      current_period_start = EXCLUDED.current_period_start,
      current_period_end = EXCLUDED.current_period_end
  `;
  console.log('  ✓ Created: paid-subscription billing state');
}

/**
 * S13: a READ Bills Due Soon digest for the notifications captures, built
 * from two of the report fixture's own bills (Electric Bill due in 2 days,
 * Phone Bill in 5) so the expanded breakdown matches the planner. Seeded
 * read so the bell badge stays empty in every other capture (the S10
 * convention); read digest rows keep their Show bills control.
 */
async function seedDocScreenshotBillDigest(
  sql: Sql,
  pgUserId: string,
  budgetId: string,
): Promise<void> {
  // Backdated an hour so the S10 invitation stays the newest row: the
  // desktop split view auto-selects the first (newest) notification, and the
  // invitation capture photographs its action buttons in the detail pane.
  await sql`
    INSERT INTO notifications (user_id, type, data, read_at, created_at)
    SELECT ${pgUserId}::uuid, 'bill_due_digest',
           jsonb_build_object(
             'digestDate', to_char(CURRENT_DATE, 'YYYY-MM-DD'),
             'leadDays', 7,
             'totalAmount', 16000,
             'bills', jsonb_build_array(
               jsonb_build_object(
                 'budgetId', ${budgetId}::text,
                 'budgetName', 'Family Budget',
                 'itemId', 'd4000000-0000-4000-8000-000000000003',
                 'itemName', 'Electric Bill',
                 'amount', 9200,
                 'dueDate', to_char(CURRENT_DATE + 2, 'YYYY-MM-DD')
               ),
               jsonb_build_object(
                 'budgetId', ${budgetId}::text,
                 'budgetName', 'Family Budget',
                 'itemId', 'd4000000-0000-4000-8000-000000000004',
                 'itemName', 'Phone Bill',
                 'amount', 6800,
                 'dueDate', to_char(CURRENT_DATE + 5, 'YYYY-MM-DD')
               )
             )
           ),
           NOW(), NOW() - INTERVAL '1 hour'
    WHERE NOT EXISTS (
      SELECT 1 FROM notifications
      WHERE user_id = ${pgUserId}::uuid AND type = 'bill_due_digest'
    )
  `;
  console.log('  ✓ Created: read Bills Due Soon digest');
}

/**
 * Extra sharing states the S10 backfill photographs (owner directive
 * 2026-07-27: every subfeature section carries its own screenshot):
 *
 * 1. A pending Budget Invitation TO the docs user, from sam's 'Weekend
 *    Projects' budget, so the notification's Accept / Decline / Decline &
 *    block buttons render on the Notifications page. Seeded already READ so
 *    the bell badge stays empty in every other capture; read-but-unactioned
 *    invites keep their action buttons.
 * 2. sam gets a username, so the invitation is attributed to a person the
 *    way a real one would be.
 * 3. 'Book Club' switches to Shared and fills to the 5-entry cap (owner +
 *    four pending fictional invitees), so the at-limit note and the missing
 *    add button can be photographed without touching Family Budget's
 *    3-of-5 state that the other sharing captures depend on.
 */
async function seedDocScreenshotSharingExtras(
  sql: Sql,
  pgUserId: string,
): Promise<void> {
  const [sam] = await sql`
    UPDATE users SET username = 'sam-patel'
    WHERE LOWER(email) = 'sam@example.com'
    RETURNING id
  `;
  const [strangerBudget] = await sql`
    SELECT id, name FROM budgets WHERE name = 'Weekend Projects'
  `;
  if (sam && strangerBudget) {
    const [invite] = await sql`
      INSERT INTO budget_access (
        budget_id, shared_by_user_id, shared_with_email, shared_with_user_id,
        permission, accepted_at
      )
      SELECT ${strangerBudget.id}, ${sam.id}, u.email, ${pgUserId}::uuid,
             'view', NULL
      FROM users u WHERE u.id = ${pgUserId}::uuid
      ON CONFLICT (budget_id, shared_with_email) DO UPDATE SET
        accepted_at = NULL, rejected_at = NULL
      RETURNING id
    `;
    await sql`
      INSERT INTO notifications (user_id, type, data, read_at)
      SELECT ${pgUserId}::uuid, 'budget_invite',
             jsonb_build_object(
               'budgetName', 'Weekend Projects',
               'inviterUsername', 'sam-patel',
               'permission', 'view',
               'inviteId', ${invite.id}::text,
               'budgetId', ${strangerBudget.id}::text,
               'inviterUserId', ${sam.id}::text
             ),
             NOW()
      WHERE NOT EXISTS (
        SELECT 1 FROM notifications
        WHERE user_id = ${pgUserId}::uuid AND type = 'budget_invite'
          AND data->>'budgetId' = ${strangerBudget.id}::text
      )
    `;
  }
  await sql`
    UPDATE budgets SET access_type = 2 WHERE name = 'Book Club'
  `;
  const [bookClub] = await sql`
    SELECT id FROM budgets WHERE name = 'Book Club'
  `;
  if (bookClub) {
    for (const email of [
      'casey@example.com',
      'drew@example.com',
      'morgan@example.com',
      'jamie@example.com',
    ]) {
      await sql`
        INSERT INTO budget_access (
          budget_id, shared_by_user_id, shared_with_email, shared_with_user_id,
          permission, accepted_at
        )
        VALUES (${bookClub.id}, ${pgUserId}::uuid, ${email}, NULL, 'view', NULL)
        ON CONFLICT (budget_id, shared_with_email) DO NOTHING
      `;
    }
  }
  console.log(
    '  ✓ Created: sharing extras (invite notification, full Book Club)',
  );
}

/**
 * A budget that is already published (access_type 3), so the docs specs can
 * photograph the public preview card, the masked viewer surfaces, the
 * profile's Budgets tab, and the Make Budget Private? dialog without mutating
 * Road Trip 2026 or Family Budget mid-run. Owned by the docs user, who has
 * username 'family-demo'; the stranger adds it in-spec via the real UI.
 *
 * Content is three flows across two accounts so the viewer's planner has
 * income, a bill, and a weekly expense to render. The account names are
 * deliberately personal ('Everyday Checking', 'Emergency Fund') so the masked
 * viewer labels ('Checking', 'Savings') visibly differ from the owner's view.
 */
const PUBLIC_DEMO_BUDGET_ID = 'dc000000-0000-4000-8000-000000000001';

async function seedDocScreenshotPublicBudget(
  sql: Sql,
  pgUserId: string,
): Promise<void> {
  await sql`
    INSERT INTO budgets (id, name, currency, is_ai_generated, access_type,
                         made_public_by_user_id, made_public_at)
    VALUES (
      ${PUBLIC_DEMO_BUDGET_ID}::uuid, 'Coaching Demo', 'USD', false, 3,
      ${pgUserId}::uuid, NOW() - INTERVAL '14 days'
    )
    ON CONFLICT (id) DO UPDATE SET
      name = EXCLUDED.name,
      access_type = EXCLUDED.access_type,
      made_public_by_user_id = EXCLUDED.made_public_by_user_id,
      made_public_at = EXCLUDED.made_public_at
  `;
  await sql`
    INSERT INTO budget_access (
      budget_id, shared_by_user_id, shared_with_email, shared_with_user_id,
      permission, accepted_at
    )
    SELECT ${PUBLIC_DEMO_BUDGET_ID}::uuid, ${pgUserId}::uuid, u.email,
           ${pgUserId}::uuid, 'owner', NOW()
    FROM users u WHERE u.id = ${pgUserId}::uuid
    ON CONFLICT (budget_id, shared_with_email) DO NOTHING
  `;
  const [checking] = await sql`
    INSERT INTO accounts (id, budget_id, name, description, balance, icon_name, sort_order, type)
    VALUES (
      'dc000000-0000-4000-8000-000000000011'::uuid,
      ${PUBLIC_DEMO_BUDGET_ID}::uuid,
      'Everyday Checking', 'Day-to-day spending', 231450, 'CreditCard', 1, 1
    )
    ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name
    RETURNING id
  `;
  await sql`
    INSERT INTO accounts (id, budget_id, name, description, balance, icon_name, sort_order, type)
    VALUES (
      'dc000000-0000-4000-8000-000000000012'::uuid,
      ${PUBLIC_DEMO_BUDGET_ID}::uuid,
      'Emergency Fund', 'Three months of expenses', 500000, 'PiggyBank', 2, 2
    )
    ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name
  `;
  const [income] = await sql`
    INSERT INTO categories (id, budget_id, type, name, icon_name, sort_order)
    VALUES (
      'dc000000-0000-4000-8000-000000000021'::uuid,
      ${PUBLIC_DEMO_BUDGET_ID}::uuid, 'I', 'Income', 'TrendingUp', 1
    )
    ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name
    RETURNING id
  `;
  const [expenses] = await sql`
    INSERT INTO categories (id, budget_id, type, name, icon_name, sort_order)
    VALUES (
      'dc000000-0000-4000-8000-000000000022'::uuid,
      ${PUBLIC_DEMO_BUDGET_ID}::uuid, 'E', 'Expenses', 'Receipt', 2
    )
    ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name
    RETURNING id
  `;
  const demoFlows: Array<{
    flowId: string;
    scheduleId: string;
    name: string;
    categoryId: string;
    amount: number;
    monthlyDay: number | null;
  }> = [
    {
      flowId: 'dc000000-0000-4000-8000-000000000031',
      scheduleId: 'dc000000-0000-4000-8000-000000000041',
      name: 'Paycheck',
      categoryId: income.id,
      amount: 412000,
      monthlyDay: 1,
    },
    {
      flowId: 'dc000000-0000-4000-8000-000000000032',
      scheduleId: 'dc000000-0000-4000-8000-000000000042',
      name: 'Rent',
      categoryId: expenses.id,
      amount: 165000,
      monthlyDay: 1,
    },
    {
      flowId: 'dc000000-0000-4000-8000-000000000033',
      scheduleId: 'dc000000-0000-4000-8000-000000000043',
      name: 'Groceries',
      categoryId: expenses.id,
      amount: 14000,
      monthlyDay: null,
    },
  ];
  for (const [i, flow] of demoFlows.entries()) {
    await sql`
      INSERT INTO flows (id, budget_id, account_id, category_id, name, auto_pay, sort_order)
      VALUES (
        ${flow.flowId}::uuid, ${PUBLIC_DEMO_BUDGET_ID}::uuid, ${checking.id},
        ${flow.categoryId}, ${flow.name}, ${flow.monthlyDay !== null}, ${i + 1}
      )
      ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name
    `;
    await sql`
      INSERT INTO schedules (id, flow_id, amount, is_repeating, is_weekly, interval_every, start_date)
      VALUES (
        ${flow.scheduleId}::uuid, ${flow.flowId}::uuid, ${flow.amount}, true,
        ${flow.monthlyDay === null}, 1,
        (date_trunc('month', CURRENT_DATE) - INTERVAL '2 months')::date
      )
      ON CONFLICT (id) DO UPDATE SET amount = EXCLUDED.amount
    `;
    if (flow.monthlyDay !== null) {
      await sql`
        INSERT INTO schedule_monthly_dates (schedule_id, day_of_month)
        VALUES (${flow.scheduleId}::uuid, ${flow.monthlyDay})
        ON CONFLICT DO NOTHING
      `;
    } else {
      await sql`
        INSERT INTO schedule_weekdays (schedule_id, day_of_week)
        VALUES (${flow.scheduleId}::uuid, 6)
        ON CONFLICT DO NOTHING
      `;
    }
  }
  console.log('  ✓ Created: Coaching Demo published budget (docs fixture)');
}

/**
 * One blocked user so the Privacy & Blocking card photographs with a real
 * row. Taylor exists only as a database user (no emulator account, a fake
 * firebase_uid): nothing signs in as them, and the fictional address matches
 * the fixture's published-image policy.
 */
async function seedDocScreenshotBlockedUser(
  sql: Sql,
  pgUserId: string,
): Promise<void> {
  const [taylor] = await sql`
    INSERT INTO users (firebase_uid, email, provider, locale, attested_us_resident, signup_country)
    VALUES (
      'docs-blocked-taylor-uid', 'taylor@example.com', 'password', 'en-US',
      true, 'US'
    )
    ON CONFLICT ((LOWER(email))) DO UPDATE SET firebase_uid = EXCLUDED.firebase_uid
    RETURNING id
  `;
  await sql`
    INSERT INTO blocked_users (user_id, blocked_user_id, reason)
    SELECT ${pgUserId}::uuid, ${taylor.id}, 'declined_invite'
    WHERE NOT EXISTS (
      SELECT 1 FROM blocked_users
      WHERE user_id = ${pgUserId}::uuid AND blocked_user_id = ${taylor.id}
    )
  `;
  console.log('  ✓ Created: blocked user taylor@example.com (docs fixture)');
}
