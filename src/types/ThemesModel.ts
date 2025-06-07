export enum Themes {
  None = 0,

  LightRed = 1,
  LightGreen = 2,
  LightBlue = 3,
  LightYellow = 4,
  LightPink = 5,
  LightOrange = 6,
  LightPurple = 7,

  DarkRed = 8,
  DarkGreen = 9,
  DarkBlue = 10,
  DarkYellow = 11,
  DarkPink = 12,
  DarkOrange = 13,
  DarkPurple = 14,

  Custom = 15,
}

export interface ThemeColors {
  background: string;
  font: string;
  error: string;
  accent: string;
  accentFont: string;
  toolbarBackground: string;
  disabled: string;
  negativeNumberBackground: string;
  negativeNumberFont: string;
  negativeNumberFontHover: string;
  rowBorder: string;
  rowHeaderBackground: string;
  rowHeaderFont: string;
}
