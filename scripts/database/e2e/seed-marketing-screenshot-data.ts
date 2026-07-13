import type postgres from 'postgres';
import { createSampleBudget } from '../../../apps/backend/src/services/sample-budget.service';
import { seedDocScreenshotIconSet } from './seed-doc-screenshot-data';

type Sql = postgres.Sql;

export const MARKETING_SCREENSHOT_START_DAYS_AGO = 45;

async function addShowcaseSavingsFlow(
  sql: Sql,
  budgetId: string,
): Promise<void> {
  await sql`
    WITH checking AS (
      SELECT id FROM accounts
      WHERE budget_id = ${budgetId}::uuid AND name = 'Account 1'
    ), savings AS (
      INSERT INTO accounts
        (budget_id, name, description, balance, icon_name, sort_order, type)
      VALUES
        (${budgetId}::uuid, 'Savings', 'Emergency and long-term savings.',
         850000, 'PiggyBank', 2, 2)
      RETURNING id
    ), transfers AS (
      INSERT INTO categories
        (budget_id, type, name, icon_name, sort_order)
      VALUES
        (${budgetId}::uuid, 'T', 'Account Transfers', 'ArrowLeftRight', 34)
      RETURNING id
    ), transfer_flow AS (
      INSERT INTO flows
        (budget_id, account_id, transfer_to_account_id, category_id, name,
         description, auto_pay, sort_order)
      SELECT ${budgetId}::uuid, checking.id, savings.id, transfers.id,
             'Monthly Savings', 'Monthly transfer to savings.', true, 32
      FROM checking, savings, transfers
      RETURNING id
    ), transfer_schedule AS (
      INSERT INTO schedules
        (flow_id, amount, is_repeating, is_weekly, interval_every, start_date)
      SELECT id, 45000, true, false, 1,
             CURRENT_DATE - ${MARKETING_SCREENSHOT_START_DAYS_AGO}::integer
      FROM transfer_flow
      RETURNING id
    )
    INSERT INTO schedule_monthly_dates (schedule_id, day_of_month)
    SELECT id, 15 FROM transfer_schedule
  `;
}

async function addShowcaseFlowEventChanges(
  sql: Sql,
  budgetId: string,
): Promise<void> {
  await sql`
    INSERT INTO flow_event_changes
      (budget_id, flow_id, schedule_id, position)
    SELECT
      ${budgetId}::uuid,
      f.id,
      s.id,
      positions.position
    FROM (VALUES ('Groceries'), ('Gas'), ('Dining Out')) AS seed(flow_name)
    CROSS JOIN generate_series(1, 16) AS positions(position)
    INNER JOIN flows f
      ON f.budget_id = ${budgetId}::uuid
     AND f.name = seed.flow_name
    INNER JOIN schedules s ON s.flow_id = f.id
    ON CONFLICT DO NOTHING
  `;
}

async function addUrgencyShowcaseFlows(
  sql: Sql,
  budgetId: string,
): Promise<void> {
  await sql`
    WITH showcase(name, category_name, amount, days_until, sort_order) AS (
      VALUES
        ('Home Repair', 'Maintenance', 22500, 9, 39),
        ('Vehicle Registration', 'Transportation', 18500, -2, 40),
        ('Prescription Refill', 'Medications', 2745, 2, 41),
        ('Vet Checkup', 'Pets', 8600, 5, 42),
        ('Annual Membership', 'Subscriptions', 9900, 12, 44)
    ), checking AS (
      SELECT id FROM accounts
      WHERE budget_id = ${budgetId}::uuid AND name = 'Account 1'
    ), showcase_flows AS (
      INSERT INTO flows
        (budget_id, account_id, category_id, name, description, sort_order)
      SELECT
        ${budgetId}::uuid, checking.id, categories.id, showcase.name,
        'One-time expense for the marketing screenshot urgency palette.',
        showcase.sort_order
      FROM showcase
      CROSS JOIN checking
      INNER JOIN categories
        ON categories.budget_id = ${budgetId}::uuid
       AND categories.name = showcase.category_name
      RETURNING id, name
    )
    INSERT INTO schedules (flow_id, amount, one_time_date)
    SELECT showcase_flows.id, showcase.amount,
           CURRENT_DATE + showcase.days_until
    FROM showcase_flows
    INNER JOIN showcase ON showcase.name = showcase_flows.name
  `;
}

async function addShowcaseTransactions(
  sql: Sql,
  budgetId: string,
): Promise<void> {
  await sql`
    INSERT INTO transactions_active
      (budget_id, flow_id, schedule_id, position, amount, date, description, source)
    SELECT
      ${budgetId}::uuid,
      f.id,
      s.id,
      positions.position,
      CASE seed.flow_name
        WHEN 'Groceries' THEN CASE WHEN positions.position % 2 = 0 THEN 6417 ELSE 4523 END
        WHEN 'Gas' THEN CASE WHEN positions.position % 2 = 0 THEN 1850 ELSE 1280 END
        ELSE CASE WHEN positions.position % 2 = 0 THEN 3110 ELSE 2033 END
      END,
      (CURRENT_DATE - ${MARKETING_SCREENSHOT_START_DAYS_AGO}::integer)
        + ((positions.position - 1) * seed.days_between),
      seed.description,
      'manual'
    FROM (VALUES
      ('Groceries', 7, 'Neighborhood Market'),
      ('Gas', 7, 'Fuel stop'),
      ('Dining Out', 14, 'Family dinner')
    ) AS seed(flow_name, days_between, description)
    CROSS JOIN generate_series(1, 16) AS positions(position)
    INNER JOIN flows f
      ON f.budget_id = ${budgetId}::uuid
     AND f.name = seed.flow_name
    INNER JOIN schedules s ON s.flow_id = f.id
    ON CONFLICT DO NOTHING
  `;
}

export async function seedMarketingScreenshotData(
  sql: Sql,
  pgUserId: string,
  firebaseUid: string,
): Promise<void> {
  const sample = await createSampleBudget({ pgUserId, firebaseUid });

  await sql`
    UPDATE schedules
    SET start_date = CURRENT_DATE - ${MARKETING_SCREENSHOT_START_DAYS_AGO}::integer
    WHERE flow_id IN (
      SELECT id FROM flows WHERE budget_id = ${sample.budgetId}::uuid
    )
  `;
  await sql`
    UPDATE schedules s
    SET start_date = CASE
      WHEN CURRENT_DATE <= make_date(EXTRACT(YEAR FROM CURRENT_DATE)::integer, 12, 1)
        THEN make_date(EXTRACT(YEAR FROM CURRENT_DATE)::integer, 12, 1)
      ELSE make_date(EXTRACT(YEAR FROM CURRENT_DATE)::integer + 1, 12, 1)
    END
    FROM flows f
    WHERE s.flow_id = f.id
      AND f.budget_id = ${sample.budgetId}::uuid
      AND f.name IN ('Christmas Presents', 'Christmas Tree')
  `;
  await addShowcaseSavingsFlow(sql, sample.budgetId);
  await addUrgencyShowcaseFlows(sql, sample.budgetId);
  await addShowcaseFlowEventChanges(sql, sample.budgetId);
  await addShowcaseTransactions(sql, sample.budgetId);
  await seedDocScreenshotIconSet(sql, pgUserId);

  console.log(
    `  Sample Budget marketing fixture created (${sample.flowCount + 6} flows, rolling ${MARKETING_SCREENSHOT_START_DAYS_AGO} days)`,
  );
}
