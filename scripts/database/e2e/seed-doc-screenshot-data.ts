import type postgres from 'postgres';
import { readFileSync } from 'fs';
import { diamond } from 'ionicons/icons';
import { resolve } from 'path';

type Sql = postgres.Sql;

const RECIPE_IDS = {
  pasta: 'b1000000-0000-4000-8000-000000000001',
  chili: 'b1000000-0000-4000-8000-000000000002',
  bread: 'b1000000-0000-4000-8000-000000000003',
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

  await sql`DELETE FROM recipe_ingredients WHERE recipe_id = ANY(${Object.values(RECIPE_IDS)}::uuid[])`;
  await sql`
    INSERT INTO recipe_ingredients
      (recipe_id, budget_id, product_canonical, name, raw_input, quantity, unit, sort_order)
    VALUES
      (${RECIPE_IDS.pasta}::uuid, ${budgetId}::uuid, 'pasta', 'spaghetti', '1 lb spaghetti', 1, 'lb', 1),
      (${RECIPE_IDS.pasta}::uuid, ${budgetId}::uuid, 'tomato-sauce', 'marinara', '2 cups marinara', 2, 'cup', 2),
      (${RECIPE_IDS.pasta}::uuid, ${budgetId}::uuid, 'ground-beef', 'ground beef', '1 cup ground beef', 1, 'cup', 3),
      (${RECIPE_IDS.pasta}::uuid, ${budgetId}::uuid, 'onion', 'onion', '1 onion', 1, 'ea', 4),
      (${RECIPE_IDS.chili}::uuid, ${budgetId}::uuid, 'beans', 'black beans', '2 cans black beans', 2, 'can', 1),
      (${RECIPE_IDS.chili}::uuid, ${budgetId}::uuid, 'tomato', 'tomatoes', '2 cans tomatoes', 2, 'can', 2),
      (${RECIPE_IDS.chili}::uuid, ${budgetId}::uuid, 'ground-beef', 'ground beef', '1 lb ground beef', 1, 'lb', 3),
      (${RECIPE_IDS.bread}::uuid, ${budgetId}::uuid, 'banana', 'bananas', '3 bananas', 3, 'ea', 1),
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
  await sql`
    INSERT INTO receipts
      (id, budget_id, parse_status, needs_review, merchant_raw,
       merchant_normalized, receipt_date, total_amount, currency, fingerprint,
       line_item_count, created_by_user_id)
    VALUES
      (${receiptId}::uuid, ${budgetId}::uuid, 'C', false, 'Neighborhood Market',
       'NEIGHBORHOOD MARKET', CURRENT_DATE - 2, 2040, 'USD',
       'docs-family-budget-prices', 4, ${pgUserId}::uuid)
    ON CONFLICT (id) DO UPDATE SET
      receipt_date = EXCLUDED.receipt_date,
      total_amount = EXCLUDED.total_amount,
      line_item_count = EXCLUDED.line_item_count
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
       'ground-beef', 1, 'lb', 900, 900, false, 1),
      (${receiptId}::uuid, ${budgetId}::uuid, 3, 'GROCERY WHOLE MILK', 'Whole milk',
       'milk', 1, 'gal', 399, 399, false, 1),
      (${receiptId}::uuid, ${budgetId}::uuid, 4, 'GROCERY BANANAS', 'Bananas',
       'banana', 1, 'lb', 179, 179, false, 1)
  `;
  await sql`
    UPDATE receipt_line_items SET category_hint = 'Dairy'
    WHERE receipt_id = ${receiptId}::uuid AND product_canonical = 'milk'
  `;
  await sql`
    UPDATE receipt_line_items SET category_hint = 'Produce'
    WHERE receipt_id = ${receiptId}::uuid AND product_canonical = 'banana'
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
  }

  const insertReceipt = async (
    daysAgo: number,
    store: { raw: string; norm: string },
    lines: SeedLine[],
  ) => {
    const id = nextId();
    const subtotal = lines.reduce((s, l) => s + l.tot, 0);
    const tax = Math.round(subtotal * 0.06);
    await sql`
      INSERT INTO receipts
        (id, budget_id, parse_status, needs_review, merchant_raw,
         merchant_normalized, receipt_date, subtotal_amount, tax_amount,
         total_amount, currency, store_country, store_state, store_city,
         store_postal, fingerprint, line_item_count, created_by_user_id)
      VALUES
        (${id}::uuid, ${budgetId}::uuid, 'C', false, ${store.raw},
         ${store.norm}, CURRENT_DATE - ${daysAgo}::int, ${subtotal}, ${tax},
         ${subtotal + tax}, 'USD', 'US', 'ID', 'Boise', '83702',
         ${`docs-yr-${seq}`}, ${lines.length}, ${pgUserId}::uuid)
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
           ${l.name}, ${l.prod}, ${l.qty}, ${l.unit}, ${l.tot}, false, 1)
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
        name: 'Whole milk',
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
      (${CLOSEOUT_LIST_ID}::uuid, ${budgetId}::uuid, 'banana', 'Bananas', 'Bananas', 1, 'Produce', true, ${pgUserId}::uuid, NOW(), ${pgUserId}::uuid, 1, ${DOCS_RECEIPT_ID}::uuid, 600, 650),
      (${CLOSEOUT_LIST_ID}::uuid, ${budgetId}::uuid, 'apple', 'Apples', 'Apples', 1, 'Produce', true, ${pgUserId}::uuid, NOW(), ${pgUserId}::uuid, 2, ${DOCS_RECEIPT_ID}::uuid, 700, 750),
      (${CLOSEOUT_LIST_ID}::uuid, ${budgetId}::uuid, 'milk', 'Whole milk', 'Whole milk', 1, 'Dairy', true, ${pgUserId}::uuid, NOW(), ${pgUserId}::uuid, 3, ${DOCS_RECEIPT_ID}::uuid, 650, 700),
      (${CLOSEOUT_LIST_ID}::uuid, ${budgetId}::uuid, 'eggs', 'Eggs', 'Eggs', 1, 'Dairy', true, ${pgUserId}::uuid, NOW(), ${pgUserId}::uuid, 4, ${DOCS_RECEIPT_ID}::uuid, 650, 700),
      (${CLOSEOUT_LIST_ID}::uuid, ${budgetId}::uuid, 'bread', 'Bread', 'Bread', 1, 'Bakery', true, ${pgUserId}::uuid, NOW(), ${pgUserId}::uuid, 5, ${DOCS_RECEIPT_ID}::uuid, 700, 750),
      (${CLOSEOUT_LIST_ID}::uuid, ${budgetId}::uuid, 'roll', 'Dinner rolls', 'Dinner rolls', 1, 'Bakery', true, ${pgUserId}::uuid, NOW(), ${pgUserId}::uuid, 6, ${DOCS_RECEIPT_ID}::uuid, 718, 743)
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
      (${SHOPPING_LIST_ID}::uuid, ${budgetId}::uuid, 'banana', 'Bananas', 'Bananas', 1, 'Produce', false, null, null, ${pgUserId}::uuid, 499, 1),
      (${SHOPPING_LIST_ID}::uuid, ${budgetId}::uuid, 'apple', 'Apples', 'Apples', 1, 'Produce', false, null, null, ${pgUserId}::uuid, 699, 2),
      (${SHOPPING_LIST_ID}::uuid, ${budgetId}::uuid, 'milk', 'Whole milk', 'Whole milk', 1, 'Dairy', false, null, null, ${pgUserId}::uuid, 599, 3),
      (${SHOPPING_LIST_ID}::uuid, ${budgetId}::uuid, 'eggs', 'Eggs', 'Eggs', 1, 'Dairy', false, null, null, ${pgUserId}::uuid, 499, 4),
      (${SHOPPING_LIST_ID}::uuid, ${budgetId}::uuid, 'bread', 'Sourdough bread', 'Sourdough bread', 1, 'Bakery', false, null, null, ${pgUserId}::uuid, 599, 5),
      (${SHOPPING_LIST_ID}::uuid, ${budgetId}::uuid, 'tortilla', 'Tortillas', 'Tortillas', 1, 'Bakery', false, null, null, ${pgUserId}::uuid, 499, 6),
      (${SHOPPING_LIST_ID}::uuid, ${budgetId}::uuid, null, 'Coffee filters', 'Coffee filters', 1, 'Pantry', false, null, null, ${pgUserId}::uuid, null, 7),
      (${SHOPPING_LIST_ID}::uuid, ${budgetId}::uuid, null, 'Dish soap', 'Dish soap', 1, 'Household', false, null, null, ${pgUserId}::uuid, null, 8),
      (${SHOPPING_LIST_ID}::uuid, ${budgetId}::uuid, null, 'Paper towels', 'Paper towels', 1, 'Household', false, null, null, ${pgUserId}::uuid, null, 9),
      (${SHOPPING_LIST_ID}::uuid, ${budgetId}::uuid, 'cheese', 'Cheddar cheese', 'Cheddar cheese', 1, 'Dairy', true, ${pgUserId}::uuid, NOW(), ${pgUserId}::uuid, 399, 10),
      (${SHOPPING_LIST_ID}::uuid, ${budgetId}::uuid, 'roll', 'Dinner rolls', 'Dinner rolls', 1, 'Bakery', true, ${pgUserId}::uuid, NOW(), ${pgUserId}::uuid, 425, 11)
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

export async function seedDocScreenshotData(
  sql: Sql,
  pgUserId: string,
  budgetId: string,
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
      ELSE name
    END
    WHERE name IN (
      'Sharing Budget', 'Notify Budget', 'Resolve Sandbox', 'Schedule Sandbox',
      'Tab Buffer Sandbox', 'SSE Sandbox', 'Categories Sandbox',
      'Rename Target', 'History Sandbox', 'Receipts Sandbox',
      'Insights Sandbox', 'Recap Sandbox', 'Receipt Volume Sandbox',
      'PDF Import Sandbox', 'Community Sandbox', 'Community Empty'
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
  await seedDocScreenshotCloseout(sql, pgUserId, budgetId);
  await seedDocScreenshotCollaborators(sql, pgUserId, budgetId);
  await seedDocScreenshotReportFlows(sql, budgetId);
  await seedDocScreenshotThemes(sql, pgUserId);
  await seedDocScreenshotIconSet(sql, pgUserId, budgetId);
  console.log('  Family Budget documentation fixture created');
}
