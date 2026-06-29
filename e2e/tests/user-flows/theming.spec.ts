/**
 * Theming E2E tests (overhaul plan Phase C item 6).
 *
 * A theme with a distinctive primary color is created through the API and
 * assigned to the Notify Budget (no other spec themes it); the assertions
 * cover the observable contract: the eb-custom-theme class and CSS
 * variables apply when the budget is opened, and persist across a reload.
 */

import { test, expect } from '../../fixtures/auth.fixture';
import { NOTIFY_BUDGET_ID } from '../../fixtures/test-users';
import { createApiClient } from '../../utils/api-factory';

const DISTINCTIVE_PRIMARY = '#ff00aa';

/** Default-shaped theme variant with a distinctive primary color. */
function themeVariant(dark: boolean) {
  return {
    colors: {
      primary: DISTINCTIVE_PRIMARY,
      primaryContrast: '#ffffff',
      primaryShade: '#e0009a',
      primaryTint: '#ff1ab6',
      secondary: '#3dc2ff',
      secondaryContrast: '#ffffff',
      tertiary: '#5260ff',
      tertiaryContrast: '#ffffff',
      success: '#2dd36f',
      successContrast: '#ffffff',
      warning: '#ffc409',
      warningContrast: '#000000',
      danger: '#eb445a',
      dangerContrast: '#ffffff',
      info: '#3dc2ff',
      infoContrast: '#ffffff',
      disabled: dark ? '#5a5a5a' : '#9e9e9e',
      disabledContrast: dark ? '#a0a0a0' : '#ffffff',
      background: dark ? '#1e1e1e' : '#ffffff',
      backgroundAlt: dark ? '#2d2d2d' : '#f4f5f8',
      surface: dark ? '#2d2d2d' : '#ffffff',
      surfaceAlt: dark ? '#3d3d3d' : '#f4f5f8',
      text: dark ? '#ffffff' : '#000000',
      textSecondary: dark ? '#b0b0b0' : '#666666',
      textMuted: dark ? '#808080' : '#999999',
      textInverse: dark ? '#000000' : '#ffffff',
      border: dark ? '#444444' : '#c8c7cc',
      borderLight: dark ? '#333333' : '#e5e5e5',
      borderFocus: DISTINCTIVE_PRIMARY,
      chart: ['#3880ff', '#3dc2ff', '#5260ff', '#ffc409'],
      palette: [
        '#3880ff',
        '#5260ff',
        '#eb445a',
        '#ffc409',
        '#3dc2ff',
        '#92949c',
        '#f4a261',
        '#8b5cf6',
      ],
      income: '#10b981',
    },
    typography: {
      heading: 'system-ui',
      body: 'system-ui',
      headingSize: 100,
      headingWeight: 400,
      bodySize: 100,
      bodyWeight: 400,
    },
    spacing: {
      borderRadiusSmall: 4,
      borderRadiusMedium: 8,
      borderRadiusLarge: 12,
      borderRadiusFull: false,
      spacingScale: 1,
      borderWidth: '1px',
    },
    components: {
      buttonStyle: 'filled',
      inputStyle: 'outlined',
      cardStyle: 'bordered',
      listStyle: 'default',
      headerStyle: 'solid',
      tabStyle: 'solid',
    },
    effects: { shadowIntensity: 'subtle', glass: false },
    grid: {
      gridDensity: 'default',
      row: dark ? '#1e1e1e' : '#ffffff',
      rowAlt: dark ? '#252525' : '#f9f9f9',
      rowBorder: dark ? '#3a3a3a' : '#e0e0e0',
      col: dark ? '#1e1e1e' : '#ffffff',
      colAlt: dark ? '#2a2a2a' : '#f5f5f5',
      colBorder: dark ? '#3a3a3a' : '#e0e0e0',
      rowHover: dark ? '#2a3a4a' : '#e8f0fe',
      rowSelected: dark ? '#3a5070' : '#d0e3ff',
      cardGap: 'default',
    },
    charts: {
      chartStyle: 'filled',
      legendStyle: 'default',
      tooltipStyle: 'default',
      gridLines: 'horizontal',
      dataPointStyle: 'dot',
      lineThickness: 'default',
    },
    icons: { iconSize: 'default', iconWeight: 'regular', iconFill: 'outlined' },
  };
}

test.describe('Theming', () => {
  test('an assigned theme applies on budget entry and survives a reload', async ({
    authedPage,
  }) => {
    const themeName = `E2E Theme ${Date.now()}`;
    const client = await createApiClient();

    // Create the theme and assign it to the budget through the API
    const createRes = await client.api.post('/api/themes', {
      data: {
        nm: themeName,
        data: { light: themeVariant(false), dark: themeVariant(true) },
      },
    });
    expect(createRes.ok(), await createRes.text()).toBe(true);
    const created = await createRes.json();
    const themeId = created.id ?? created.theme?.id;
    expect(themeId).toBeTruthy();

    try {
      const assignRes = await client.api.put(
        `/api/budgets/${NOTIFY_BUDGET_ID}`,
        { data: { thmId: themeId } },
      );
      expect(assignRes.ok(), await assignRes.text()).toBe(true);

      // Opening the budget applies the theme: class + CSS variable
      await authedPage.goto(
        `/tracker/budget/${NOTIFY_BUDGET_ID}/setup/accounts`,
      );
      await expect(
        authedPage.locator('[data-testid="accounts-data-grid"]'),
      ).toBeVisible({ timeout: 15000 });

      await expect(authedPage.locator('html.eb-custom-theme')).toBeAttached({
        timeout: 15000,
      });
      await expect
        .poll(
          () =>
            authedPage.evaluate(() =>
              getComputedStyle(document.documentElement)
                .getPropertyValue('--ion-color-primary')
                .trim(),
            ),
          { timeout: 10000 },
        )
        .toBe(DISTINCTIVE_PRIMARY);

      // The theme persists across a reload
      await authedPage.reload();
      await expect(
        authedPage.locator('[data-testid="accounts-data-grid"]'),
      ).toBeVisible({ timeout: 15000 });
      await expect(authedPage.locator('html.eb-custom-theme')).toBeAttached({
        timeout: 15000,
      });
      await expect
        .poll(
          () =>
            authedPage.evaluate(() =>
              getComputedStyle(document.documentElement)
                .getPropertyValue('--ion-color-primary')
                .trim(),
            ),
          { timeout: 10000 },
        )
        .toBe(DISTINCTIVE_PRIMARY);
    } finally {
      // Detach the theme so other specs see the default look
      await client.api.put(`/api/budgets/${NOTIFY_BUDGET_ID}`, {
        data: { thmId: null },
      });
      await client.dispose();
    }
  });
});
