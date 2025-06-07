export interface ColorShade {
  hex: string;
  name: string;
  label: string;
}

export interface ColorGroup {
  base: ColorShade;
  shades: ColorShade[];
}
