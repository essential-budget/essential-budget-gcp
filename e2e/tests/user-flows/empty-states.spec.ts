/**
 * Empty states are one component (presentation pass, slice 6.1; audit P2-1
 * counted four treatments plus two Settings variants plus the dashboard card
 * placeholder). This checks the converted surfaces still render their
 * message, and their action where they have one, through the shared
 * component's markup.
 *
 * The audit's desktop item (empty dashboard cards "with no message") was the
 * old placeholder vertically centred in a card body whose centre sat below a
 * 720px viewport; the shared component sits at the top of the card, so the
 * last check also requires the message to be inside the viewport.
 */
import { test, expect } from '../../fixtures/auth.fixture';
import {
  COMMUNITY_EMPTY_BUDGET_ID,
  STRANGER_BUDGET_ID,
} from '../../fixtures/test-users';
import { waitForAppReady } from '../../utils/test-helpers';

const chartRoute = (budgetId: string, chartName: string) =>
  `/tracker/budget/${budgetId}/reports/charts/${chartName}`;

test.describe('Empty states', () => {
  test('the recipes page: heading, glyph and the create action', async ({
    strangerPage,
  }) => {
    // The stranger budget seeds no recipes.
    await strangerPage.goto(`/tracker/budget/${STRANGER_BUDGET_ID}/recipes`);
    await waitForAppReady(strangerPage);
    const empty = strangerPage.getByTestId('recipes-empty');
    await expect(empty).toBeVisible({ timeout: 20000 });
    await expect(empty).toContainText('No recipes yet');
    await expect(empty.locator('.empty-list-message__icon')).toBeVisible();
    await expect(
      empty.getByRole('button', { name: 'Create your first recipe' }),
    ).toBeVisible();
  });

  test('the community chart: the in-chart note is the shared empty state', async ({
    authedPage,
  }) => {
    await authedPage.goto(
      chartRoute(COMMUNITY_EMPTY_BUDGET_ID, 'receipt-stores'),
    );
    await waitForAppReady(authedPage);
    const note = authedPage
      .getByTestId('chart-empty-message')
      .filter({ visible: true })
      .first();
    await expect(note).toBeVisible({ timeout: 20000 });
    await expect(note).toContainText('Nothing to show yet');
  });

  test('settings: the blocked-users section', async ({ authedPage }) => {
    await authedPage.goto('/user/settings');
    await waitForAppReady(authedPage);
    const empty = authedPage.getByTestId('blocked-users-empty');
    await empty.scrollIntoViewIfNeeded();
    await expect(empty).toBeVisible({ timeout: 20000 });
    await expect(empty).toContainText("You haven't blocked anyone");
  });

  test('the dashboard: an empty recent card shows its message inside the viewport', async ({
    strangerPage,
  }) => {
    await strangerPage.goto('/');
    await waitForAppReady(strangerPage);
    const card = strangerPage
      .locator('ion-card.home-card')
      .filter({ hasText: 'Recent Shopping Lists' });
    const empty = card.getByTestId('home-card-empty');
    await expect(empty).toBeVisible({ timeout: 20000 });
    await expect(empty).toContainText('No shopping lists yet');
    // Top of the card body, not its vertical centre: the old placeholder sat
    // mid-body, which on a 1280x720 desktop (second card row) and on a phone
    // (third card) was below the fold. Measured against the body itself, so
    // the check holds on every project.
    const body = await card.locator('ion-card-content').boundingBox();
    const heading = await empty.locator('h2').boundingBox();
    expect(body).not.toBeNull();
    expect(heading).not.toBeNull();
    expect(
      heading!.y - body!.y,
      'the heading sits at the top of the card body',
    ).toBeLessThanOrEqual(96);
  });
});
