/**
 * Theme Colors Generation Service
 *
 * Generates complete theme color palettes using AI.
 * Uses text completion API with structured output validation.
 */

import { aiProvider } from '../lib/ai-providers';
import { ThemeDataSchema, type ThemeData } from '@my-eb-app/shared/schemas/budget-tracker';
import type { AIMessage } from '../lib/ai-providers';

export interface ThemeColorsResult {
  success: boolean;
  data?: ThemeData;
  error?: string;
}

/**
 * System prompt for theme colors generation
 */
const THEME_SYSTEM_PROMPT = `You are a UI/UX designer creating a cohesive app color theme for a budget tracking app.

REQUIREMENTS:
1. Generate BOTH light and dark theme variants
2. Ensure WCAG AA contrast ratios (4.5:1 for text against backgrounds)
3. Create cohesive color palettes using color theory principles
4. Both variants should feel like the same theme, adapted for light/dark mode

COLOR THEORY GUIDELINES:
- Use complementary or analogous color schemes
- Derive shades/tints by adjusting lightness (HSL)
- Semantic colors should complement the primary palette
- Chart colors (8-12) must be distinguishable from each other
- Success = green tones, Warning = orange/yellow, Danger = red, Info = blue

ABBREVIATED FIELD NAMES (you MUST use these exact keys):
- clr: color palette object
  - pri, priC, priS, priT: primary, contrast, shade, tint
  - sec, secC: secondary, contrast
  - ter, terC: tertiary, contrast
  - suc, sucC: success, contrast
  - wrn, wrnC: warning, contrast
  - dng, dngC: danger, contrast
  - inf, infC: info, contrast
  - bg, bgAlt: background, alternate background
  - srf, srfAlt: surface, alternate surface
  - txt, txtSec, txtMut, txtInv: text, secondary, muted, inverse
  - brd, brdLt, brdFcs: border, light border, focus border
  - chrt: array of 8-12 chart colors

- typ: typography (use these defaults unless specified otherwise)
  - fnt: "system-ui", fntMono: "ui-monospace"
  - fwNorm: "400", fwMed: "500", fwBold: "700"
  - fntScale: 1.0, lnHgt: 1.5, ltrSpc: 0
  - hdStyle: "normal", hdTrans: "none"
  - numFnt: "tabular", curWgt: "bold"

- spc: spacing (use these defaults unless specified otherwise)
  - brSm: 4, brMd: 8, brLg: 16, brFull: false
  - spcScale: 1.0, brWidth: "1px"

- cmp: component styles
  - btnStyle: "filled" | "outlined" | "soft" | "ghost"
  - inpStyle: "filled" | "outlined" | "underlined"
  - cardStyle: "flat" | "raised" | "bordered" | "glass"
  - listStyle: "default" | "cards" | "minimal" | "separated"
  - hdrStyle: "solid" | "transparent" | "blurred" | "gradient"
  - tabStyle: "solid" | "transparent" | "blurred" | "floating"

- eff: effects
  - shdInt: "none" | "subtle" | "medium" | "strong"
  - glass: boolean

- grd: grid layout
  - grdDens: "compact" | "default" | "comfortable"
  - grdLine: "none" | "horizontal" | "full" | "zebra"
  - cardGap: "tight" | "default" | "loose"

- chrt: chart style
  - chrtStyle: "filled" | "outlined" | "gradient"
  - legStyle: "default" | "minimal" | "hidden"
  - tipStyle: "default" | "minimal" | "detailed"
  - grdLines: "none" | "horizontal" | "both" | "subtle"
  - dpStyle: "none" | "dot" | "ring"
  - lnThick: "thin" | "default" | "thick"

- icn: icon style
  - icnSize: "small" | "default" | "large"
  - icnWgt: "light" | "regular" | "bold"
  - icnFill: "outlined" | "filled" | "duotone"

STRUCTURE:
{
  "lt": { light variant with all objects above },
  "dk": { dark variant with all objects above }
}

Return ONLY valid JSON, no markdown or explanation.`;

/**
 * Style preset descriptions
 */
const STYLE_PRESETS: Record<string, string> = {
  modern:
    'Clean, minimal design with sharp edges, subtle shadows, and a professional color palette',
  classic:
    'Traditional look with warm colors, softer edges, and a timeless feel',
  playful:
    'Vibrant colors, rounded corners, and a fun, energetic appearance',
  professional:
    'Corporate feel with muted colors, clean lines, and business-like aesthetics',
  minimal:
    'Monochromatic or near-monochromatic, lots of whitespace, ultra-clean',
  vibrant:
    'Bold, saturated colors with high contrast and visual impact',
};

/**
 * Build the theme generation prompt
 */
function buildThemePrompt(description: string, preset?: string): string {
  let prompt = `${THEME_SYSTEM_PROMPT}

THEME DESCRIPTION: "${description}"`;

  if (preset && STYLE_PRESETS[preset]) {
    prompt += `\nSTYLE PRESET: ${preset} - ${STYLE_PRESETS[preset]}`;
  }

  prompt += `\n\nGenerate a complete theme with both light (lt) and dark (dk) variants. Return ONLY valid JSON.`;

  return prompt;
}

/**
 * Generate theme colors using AI
 *
 * @param description - Description of the desired theme
 * @param preset - Optional style preset
 */
export async function generateThemeColors(
  description: string,
  preset?: string,
): Promise<ThemeColorsResult> {
  const prompt = buildThemePrompt(description, preset);

  const messages: AIMessage[] = [
    {
      role: 'system',
      content:
        'You are a UI/UX designer creating color themes. Return only valid JSON matching the required schema.',
    },
    { role: 'user', content: prompt },
  ];

  try {
    console.log(`[ThemeColors] Generating theme: "${description}" (preset: ${preset || 'none'})`);
    const startTime = Date.now();

    const response = await aiProvider.getCompletion(messages, 'medium', {
      temperature: 0.4, // Lower temperature for more consistent JSON output
    });

    console.log(`[ThemeColors] Response received in ${Date.now() - startTime}ms`);

    // Parse the JSON response
    let parsed: unknown;
    try {
      // Try to extract JSON from the response (in case there's markdown wrapper)
      const jsonMatch = response.content.match(/\{[\s\S]*\}/);
      if (!jsonMatch) {
        return {
          success: false,
          error: 'AI response did not contain valid JSON',
        };
      }
      parsed = JSON.parse(jsonMatch[0]);
    } catch {
      console.error('[ThemeColors] Failed to parse JSON:', response.content.substring(0, 500));
      return {
        success: false,
        error: 'AI generated invalid JSON',
      };
    }

    // Validate with Zod schema
    const validated = ThemeDataSchema.safeParse(parsed);

    if (!validated.success) {
      console.error('[ThemeColors] Schema validation failed:', validated.error.issues);
      return {
        success: false,
        error: `AI generated invalid theme data: ${validated.error.issues[0]?.message || 'Schema validation failed'}`,
      };
    }

    console.log(`[ThemeColors] Successfully generated theme: "${description}"`);
    return {
      success: true,
      data: validated.data,
    };
  } catch (error) {
    console.error('[ThemeColors] Error:', error);
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error',
    };
  }
}

