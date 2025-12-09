/**
 * Default theme data for new themes
 */

import type { ThemeData } from '@my-eb-app/shared/schemas/budget-tracker';

/**
 * Returns default theme data for new theme creation
 */
export function getDefaultThemeData(): ThemeData {
  const defaultVariant = {
    clr: {
      // Primary colors
      pri: '#3880ff',
      priC: '#ffffff',
      priS: '#3171e0',
      priT: '#4c8dff',

      // Secondary colors
      sec: '#3dc2ff',
      secC: '#ffffff',

      // Tertiary colors
      ter: '#5260ff',
      terC: '#ffffff',

      // Semantic colors
      suc: '#2dd36f',
      sucC: '#ffffff',
      wrn: '#ffc409',
      wrnC: '#000000',
      dng: '#eb445a',
      dngC: '#ffffff',
      inf: '#3dc2ff',
      infC: '#ffffff',

      // Background colors
      bg: '#ffffff',
      bgAlt: '#f4f5f8',
      srf: '#ffffff',
      srfAlt: '#f4f5f8',

      // Text colors
      txt: '#000000',
      txtSec: '#666666',
      txtMut: '#999999',
      txtInv: '#ffffff',

      // Border colors
      brd: '#c8c7cc',
      brdLt: '#e5e5e5',
      brdFcs: '#3880ff',

      // Chart colors
      chrt: [
        '#3880ff',
        '#3dc2ff',
        '#5260ff',
        '#2dd36f',
        '#ffc409',
        '#eb445a',
        '#92949c',
        '#222428',
      ],
    },
    typ: {
      fnt: 'system-ui',
      fntMono: 'ui-monospace',
      fwNorm: '400',
      fwMed: '500',
      fwBold: '600',
      fntScale: 1,
      lnHgt: 1.5,
      ltrSpc: 0,
      hdStyle: 'normal',
      hdTrans: 'none',
      numFnt: 'tabular',
      curWgt: 'bold',
    },
    spc: {
      brSm: 4,
      brMd: 8,
      brLg: 12,
      brFull: false,
      spcScale: 1,
      brWidth: '1px',
    },
    cmp: {
      btnStyle: 'filled',
      inpStyle: 'outlined',
      cardStyle: 'bordered',
      listStyle: 'default',
      hdrStyle: 'solid',
      tabStyle: 'solid',
    },
    eff: {
      shdInt: 'subtle',
      glass: false,
    },
    grd: {
      grdDens: 'default',
      grdLine: 'horizontal',
      cardGap: 'default',
    },
    chrt: {
      chrtStyle: 'filled',
      legStyle: 'default',
      tipStyle: 'default',
      grdLines: 'horizontal',
      dpStyle: 'dot',
      lnThick: 'default',
    },
    icn: {
      icnSize: 'default',
      icnWgt: 'regular',
      icnFill: 'outlined',
    },
  };

  // Dark variant with adjusted colors
  const darkVariant = {
    ...defaultVariant,
    clr: {
      ...defaultVariant.clr,
      // Background colors for dark mode
      bg: '#1e1e1e',
      bgAlt: '#2d2d2d',
      srf: '#2d2d2d',
      srfAlt: '#3d3d3d',

      // Text colors for dark mode
      txt: '#ffffff',
      txtSec: '#b0b0b0',
      txtMut: '#808080',
      txtInv: '#000000',

      // Border colors for dark mode
      brd: '#444444',
      brdLt: '#333333',
    },
  };

  return {
    lt: defaultVariant,
    dk: darkVariant,
  } as ThemeData;
}
