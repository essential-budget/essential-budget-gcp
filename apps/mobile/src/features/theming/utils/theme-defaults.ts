/**
 * Default theme data for new themes
 */

import type { ThemeData } from '@my-eb-app/shared/schemas/budget-tracker';

/**
 * Returns default theme data for new theme creation
 */
export function getDefaultThemeData(): ThemeData {
  const defaultVariant = {
    colors: {
      // Primary colors
      primary: '#3880ff',
      primaryContrast: '#ffffff',
      primaryShade: '#3171e0',
      primaryTint: '#4c8dff',

      // Secondary colors
      secondary: '#3dc2ff',
      secondaryContrast: '#ffffff',

      // Tertiary colors
      tertiary: '#5260ff',
      tertiaryContrast: '#ffffff',

      // Semantic colors
      success: '#2dd36f',
      successContrast: '#ffffff',
      warning: '#ffc409',
      warningContrast: '#000000',
      danger: '#eb445a',
      dangerContrast: '#ffffff',
      info: '#3dc2ff',
      infoContrast: '#ffffff',
      disabled: '#9e9e9e',
      disabledContrast: '#ffffff',

      // Background colors
      background: '#ffffff',
      backgroundAlt: '#f4f5f8',
      surface: '#ffffff',
      surfaceAlt: '#f4f5f8',

      // Text colors
      text: '#000000',
      textSecondary: '#666666',
      textMuted: '#999999',
      textInverse: '#ffffff',

      // Border colors
      border: '#c8c7cc',
      borderLight: '#e5e5e5',
      borderFocus: '#3880ff',

      // Chart colors (deprecated - use palette instead)
      chart: [
        '#3880ff',
        '#3dc2ff',
        '#5260ff',
        '#ffc409',
        '#eb445a',
        '#92949c',
        '#f4a261',
        '#8b5cf6',
      ],

      // Palette colors for categories/accounts/charts (no greens - reserved for income)
      palette: [
        '#3880ff', // Blue
        '#5260ff', // Indigo
        '#eb445a', // Red
        '#ffc409', // Yellow
        '#3dc2ff', // Cyan
        '#92949c', // Gray
        '#f4a261', // Orange
        '#8b5cf6', // Purple
      ],

      // Income color (green)
      income: '#10b981',
    },
    typography: {
      heading: 'system-ui', // Display/heading font for titles
      body: 'system-ui', // Body text font (also used for data/numbers)
      headingSize: 100, // Heading font size percentage (75-125)
      headingWeight: 400, // Heading font weight (100-900)
      bodySize: 100, // Body font size percentage (75-125)
      bodyWeight: 400, // Body font weight (100-900)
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
    effects: {
      shadowIntensity: 'subtle',
      glass: false,
    },
    grid: {
      gridDensity: 'default',
      row: '#ffffff', // Default row background (light theme)
      rowAlt: '#f9f9f9', // Light gray for alternating rows (light theme)
      rowBorder: '#e0e0e0', // Row border color (light theme)
      col: '#ffffff', // Default column background
      colAlt: '#f5f5f5', // Slightly different gray for alternating columns
      colBorder: '#e0e0e0', // Column border color (light theme)
      rowHover: '#e8f0fe', // Light blue tint for row hover
      rowSelected: '#d0e3ff', // Stronger blue for row selected (primary-based)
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
    icons: {
      iconSize: 'default',
      iconWeight: 'regular',
      iconFill: 'outlined',
    },
  };

  // Dark variant with adjusted colors
  const darkVariant = {
    ...defaultVariant,
    colors: {
      ...defaultVariant.colors,
      // Background colors for dark mode
      background: '#1e1e1e',
      backgroundAlt: '#2d2d2d',
      surface: '#2d2d2d',
      surfaceAlt: '#3d3d3d',

      // Text colors for dark mode
      text: '#ffffff',
      textSecondary: '#b0b0b0',
      textMuted: '#808080',
      textInverse: '#000000',

      // Border colors for dark mode
      border: '#444444',
      borderLight: '#333333',

      // Disabled colors for dark mode
      disabled: '#5a5a5a',
      disabledContrast: '#a0a0a0',
    },
    grid: {
      ...defaultVariant.grid,
      row: '#1e1e1e', // Default row background (dark theme)
      rowAlt: '#252525', // Dark gray for alternating rows (dark theme)
      rowBorder: '#3a3a3a', // Row border color (dark theme)
      col: '#1e1e1e', // Default column background (dark theme)
      colAlt: '#2a2a2a', // Slightly different dark gray for alternating columns
      colBorder: '#3a3a3a', // Column border color (dark theme)
      rowHover: '#2a3a4a', // Dark blue tint for row hover
      rowSelected: '#3a5070', // Stronger blue for row selected (primary-based)
    },
  };

  return {
    light: defaultVariant,
    dark: darkVariant,
  } as ThemeData;
}
