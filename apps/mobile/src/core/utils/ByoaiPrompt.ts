/**
 * BYOAI (Bring Your Own AI) Prompt Generator
 *
 * Generates detailed prompts for users to copy and use with their own AI tools
 * (ChatGPT, Claude, etc.) to create custom SVG icons.
 *
 * The 3-step BYOAI flow:
 * 1. User describes what icon they want
 * 2. We generate a prompt they can copy
 * 3. User pastes the AI-generated SVG back into our app
 */

/**
 * Style options for icon generation
 */
export interface IconStyleOptions {
  // Icon style variant
  variant?: 'outline' | 'filled' | 'duotone';
  // Primary color (for user preference guidance)
  primaryColor?: string;
  // Stroke width for outline icons
  strokeWidth?: '1' | '1.5' | '2';
}

/**
 * Generate a detailed prompt for BYOAI icon creation
 *
 * @param description - User's description of what icon they want
 * @param style - Optional style preferences
 * @param iconCategories - Available icon categories for the AI to suggest from
 * @returns A formatted prompt string the user can copy
 */
export function generateByoaiPrompt(
  description: string,
  style?: IconStyleOptions,
  iconCategories?: string[],
): string {
  const variant = style?.variant || 'outline';
  const strokeWidth = style?.strokeWidth || '1.5';
  const colorNote = style?.primaryColor
    ? `Use "${style.primaryColor}" as the primary color reference when choosing colors.`
    : 'Use "currentColor" for strokes and fills so the icon can be styled with CSS.';

  const variantInstructions = getVariantInstructions(variant, strokeWidth);

  const categoriesNote = iconCategories?.length
    ? `\n   - suggestedIconCategory: One of these categories: ${iconCategories.join(', ')}`
    : '';

  return `Create an SVG icon based on this description:

"${description}"

REQUIREMENTS:
1. Icon Style: ${variant.charAt(0).toUpperCase() + variant.slice(1)}
${variantInstructions}

2. SVG Structure:
   - Use viewBox="0 0 24 24" (24x24 grid)
   - Do NOT include width or height attributes
   - ${colorNote}
   - Keep the design simple and recognizable at small sizes

3. Technical Constraints:
   - No external resources or fonts
   - No embedded images or base64 data
   - No JavaScript or event handlers
   - No <foreignObject> elements
   - Keep total SVG under 5KB

4. Output Format:
   Return ONLY valid JSON with this exact structure (no markdown, no code blocks):
   {
     "svg": "<svg viewBox=\\"0 0 24 24\\" ...>...</svg>",
     "suggestedName": "A short descriptive name for the icon",
     "suggestedKey": "kebab-case-key"${iconCategories?.length ? ',' : ''}${categoriesNote}
   }

   Field descriptions:
   - svg: The complete SVG code as a string
   - suggestedName: Human-readable name, max 100 chars (e.g., "Piggy Bank Savings")
   - suggestedKey: Lowercase alphanumeric with dashes, max 50 chars (e.g., "piggy-bank-savings")${categoriesNote}

EXAMPLE OUTPUT:
{
  "svg": "<svg viewBox=\\"0 0 24 24\\" fill=\\"none\\" stroke=\\"currentColor\\" stroke-width=\\"${strokeWidth}\\" stroke-linecap=\\"round\\" stroke-linejoin=\\"round\\"><circle cx=\\"12\\" cy=\\"12\\" r=\\"10\\"/><path d=\\"M12 6v6l4 2\\"/></svg>",
  "suggestedName": "Clock Timer",
  "suggestedKey": "clock-timer"${iconCategories?.length ? ',\n  "suggestedIconCategory": "General"' : ''}
}`;
}

/**
 * Get variant-specific instructions
 */
function getVariantInstructions(variant: string, strokeWidth: string): string {
  switch (variant) {
    case 'outline':
      return `   - Use stroke-based paths (no fills)
   - stroke-width="${strokeWidth}"
   - stroke-linecap="round"
   - stroke-linejoin="round"
   - fill="none" on the root svg`;

    case 'filled':
      return `   - Use solid filled shapes
   - Use fill="currentColor" for main elements
   - No strokes on primary shapes
   - Can use fill="none" for negative space`;

    case 'duotone':
      return `   - Two-tone icon with primary and secondary colors
   - Use fill="currentColor" for primary elements
   - Use fill="currentColor" with opacity="0.3" for secondary elements
   - Minimal or no strokes`;

    default:
      return '';
  }
}

/**
 * Generate a refinement prompt when user wants to modify an existing icon
 *
 * @param originalDescription - The original icon description
 * @param currentSvg - The current SVG content
 * @param refinementRequest - What the user wants to change
 * @param currentName - The current icon name (optional)
 * @param iconCategories - Available icon categories (optional)
 * @returns A formatted prompt for refinement
 */
export function generateRefinementPrompt(
  originalDescription: string,
  currentSvg: string,
  refinementRequest: string,
  currentName?: string,
  iconCategories?: string[],
): string {
  const categoriesNote = iconCategories?.length
    ? `\n   - suggestedIconCategory: One of these categories: ${iconCategories.join(', ')}`
    : '';

  return `Modify this SVG icon based on the refinement request.

ORIGINAL DESCRIPTION:
"${originalDescription}"

CURRENT SVG:
${currentSvg}

REFINEMENT REQUEST:
"${refinementRequest}"

REQUIREMENTS:
1. Keep the same viewBox="0 0 24 24"
2. Maintain the same general style (stroke-based or filled)
3. Keep using "currentColor" for strokes/fills
4. No external resources, fonts, images, or JavaScript
5. Keep total SVG under 5KB

OUTPUT FORMAT:
Return ONLY valid JSON with this exact structure (no markdown, no code blocks):
{
  "svg": "<svg viewBox=\\"0 0 24 24\\" ...>...</svg>",
  "suggestedName": "${currentName || 'A short descriptive name for the icon'}",
  "suggestedKey": "kebab-case-key"${iconCategories?.length ? ',' : ''}${categoriesNote}
}

Field descriptions:
- svg: The complete modified SVG code as a string
- suggestedName: Human-readable name, max 100 chars${currentName ? ` (can keep as "${currentName}")` : ''}
- suggestedKey: Lowercase alphanumeric with dashes, max 50 chars${categoriesNote}`;
}

/**
 * Validate if user-pasted content looks like SVG
 * (Quick check before full validation)
 */
export function quickValidatePastedSvg(content: string): {
  valid: boolean;
  error?: string;
} {
  if (!content || content.trim() === '') {
    return { valid: false, error: 'Please paste SVG content' };
  }

  const trimmed = content.trim();

  // Check for common AI output patterns and clean them
  if (trimmed.startsWith('```')) {
    return {
      valid: false,
      error: 'Please remove the code block markers (```) and paste only the SVG content',
    };
  }

  if (!trimmed.startsWith('<svg')) {
    // Check if it might be wrapped in explanation text
    if (trimmed.toLowerCase().includes('<svg')) {
      return {
        valid: false,
        error: 'Please paste only the SVG code, starting with <svg',
      };
    }
    return {
      valid: false,
      error: 'Content must start with <svg',
    };
  }

  if (!trimmed.endsWith('</svg>')) {
    return {
      valid: false,
      error: 'Content must end with </svg>',
    };
  }

  // Check for obviously too-large content
  if (content.length > 51200) {
    return {
      valid: false,
      error: 'SVG content is too large (max 50KB)',
    };
  }

  return { valid: true };
}

/**
 * Clean AI-generated SVG output
 * Removes common wrapping patterns from AI responses
 */
export function cleanAiGeneratedSvg(content: string): string {
  let cleaned = content.trim();

  // Remove markdown code blocks
  if (cleaned.startsWith('```svg')) {
    cleaned = cleaned.substring(6);
  } else if (cleaned.startsWith('```xml')) {
    cleaned = cleaned.substring(6);
  } else if (cleaned.startsWith('```')) {
    cleaned = cleaned.substring(3);
  }

  if (cleaned.endsWith('```')) {
    cleaned = cleaned.substring(0, cleaned.length - 3);
  }

  cleaned = cleaned.trim();

  // Try to extract SVG if wrapped in other text
  const svgMatch = cleaned.match(/<svg[\s\S]*<\/svg>/i);
  if (svgMatch) {
    cleaned = svgMatch[0];
  }

  return cleaned;
}

/**
 * Parsed BYOAI response from AI tools
 */
export interface ByoaiParsedResponse {
  svg: string;
  suggestedName: string;
  suggestedKey: string;
  suggestedIconCategory?: string;
}

/**
 * Parse BYOAI JSON response from AI tools
 * Handles common AI output patterns (code blocks, extra text, etc.)
 *
 * @param content - Raw content pasted by user
 * @returns Parsed response or error
 */
export function parseByoaiResponse(content: string): {
  success: true;
  data: ByoaiParsedResponse;
} | {
  success: false;
  error: string;
  fallbackSvg?: string;
} {
  if (!content || content.trim() === '') {
    return { success: false, error: 'Please paste the AI response' };
  }

  let cleaned = content.trim();

  // Remove markdown code blocks (json, etc.)
  if (cleaned.startsWith('```json')) {
    cleaned = cleaned.substring(7);
  } else if (cleaned.startsWith('```')) {
    cleaned = cleaned.substring(3);
  }
  if (cleaned.endsWith('```')) {
    cleaned = cleaned.substring(0, cleaned.length - 3);
  }
  cleaned = cleaned.trim();

  // Try to extract JSON object if wrapped in other text
  const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
  if (jsonMatch) {
    cleaned = jsonMatch[0];
  }

  // Check if it's raw SVG (old format fallback)
  if (cleaned.startsWith('<svg') && cleaned.endsWith('</svg>')) {
    return {
      success: false,
      error: 'Please use an AI that returns JSON format. If your AI returned raw SVG, you can still use it:',
      fallbackSvg: cleanAiGeneratedSvg(cleaned),
    };
  }

  try {
    const parsed = JSON.parse(cleaned);

    // Validate required fields
    if (!parsed.svg || typeof parsed.svg !== 'string') {
      return { success: false, error: 'Response missing "svg" field' };
    }
    if (!parsed.suggestedName || typeof parsed.suggestedName !== 'string') {
      return { success: false, error: 'Response missing "suggestedName" field' };
    }
    if (!parsed.suggestedKey || typeof parsed.suggestedKey !== 'string') {
      return { success: false, error: 'Response missing "suggestedKey" field' };
    }

    // Validate SVG content
    const svgTrimmed = parsed.svg.trim();
    if (!svgTrimmed.startsWith('<svg') || !svgTrimmed.endsWith('</svg>')) {
      return { success: false, error: 'Invalid SVG content in response' };
    }

    return {
      success: true,
      data: {
        svg: svgTrimmed,
        suggestedName: parsed.suggestedName.trim(),
        suggestedKey: parsed.suggestedKey.trim().toLowerCase(),
        suggestedIconCategory: parsed.suggestedIconCategory?.trim(),
      },
    };
  } catch {
    // Check if it might be SVG that got mangled
    const svgMatch = cleaned.match(/<svg[\s\S]*<\/svg>/i);
    if (svgMatch) {
      return {
        success: false,
        error: 'Could not parse JSON response. Found SVG in the response which you can use:',
        fallbackSvg: cleanAiGeneratedSvg(svgMatch[0]),
      };
    }

    return {
      success: false,
      error: 'Invalid JSON format. Please copy the complete AI response including the JSON.',
    };
  }
}

/**
 * Generate an error correction prompt for BYOAI validation failures
 *
 * @param originalDescription - The original icon description
 * @param pastedResponse - The response the user pasted that failed validation
 * @param errors - The validation errors that occurred
 * @param iconCategories - Available icon categories
 * @returns A formatted prompt to fix the issues
 */
export function generateErrorCorrectionPrompt(
  originalDescription: string,
  pastedResponse: string,
  errors: string[],
  iconCategories?: string[],
): string {
  const categoriesNote = iconCategories?.length
    ? `\n   - suggestedIconCategory: One of these categories: ${iconCategories.join(', ')}`
    : '';

  return `The previous response had validation errors. Please fix them and return a corrected response.

ORIGINAL REQUEST:
"${originalDescription}"

YOUR PREVIOUS RESPONSE (with errors):
${pastedResponse.substring(0, 1000)}${pastedResponse.length > 1000 ? '...' : ''}

VALIDATION ERRORS:
${errors.map((e, i) => `${i + 1}. ${e}`).join('\n')}

REQUIREMENTS FOR VALID OUTPUT:
1. Return ONLY valid JSON (no markdown code blocks, no extra text)
2. Use this exact structure:
   {
     "svg": "<svg viewBox=\\"0 0 24 24\\" ...>...</svg>",
     "suggestedName": "A short name",
     "suggestedKey": "kebab-case-key"${iconCategories?.length ? ',' : ''}${categoriesNote}
   }

3. SVG requirements:
   - viewBox="0 0 24 24"
   - Use stroke="currentColor" and fill="none" for outline style
   - stroke-width="1.5", stroke-linecap="round", stroke-linejoin="round"
   - No width/height attributes
   - No external resources, fonts, or JavaScript

4. Escape all double quotes inside the SVG string with backslash (\\")

Please return ONLY the corrected JSON response.`;
}

/**
 * Get a list of example prompts for icon ideas
 */
export function getExampleIconPrompts(): Array<{
  category: string;
  prompts: Array<{ description: string; hint: string }>;
}> {
  return [
    {
      category: 'Finance & Budget',
      prompts: [
        { description: 'A piggy bank with a coin slot', hint: 'Savings' },
        { description: 'A wallet with dollar bills', hint: 'Cash' },
        { description: 'A credit card with a shield', hint: 'Secure payment' },
        { description: 'A graph trending upward', hint: 'Investment growth' },
        { description: 'A receipt or invoice', hint: 'Expenses' },
      ],
    },
    {
      category: 'Categories',
      prompts: [
        { description: 'A grocery bag with food items', hint: 'Groceries' },
        { description: 'A house with a roof', hint: 'Housing/Rent' },
        { description: 'A car or automobile', hint: 'Transportation' },
        { description: 'A medical cross or first aid kit', hint: 'Healthcare' },
        { description: 'A lightning bolt or power plug', hint: 'Utilities' },
      ],
    },
    {
      category: 'Lifestyle',
      prompts: [
        { description: 'A dumbbell or fitness icon', hint: 'Gym/Fitness' },
        { description: 'A coffee cup with steam', hint: 'Cafe/Coffee' },
        { description: 'A movie clapboard or film reel', hint: 'Entertainment' },
        { description: 'An airplane or travel icon', hint: 'Travel' },
        { description: 'A gift box with a ribbon', hint: 'Gifts' },
      ],
    },
    {
      category: 'Work & Business',
      prompts: [
        { description: 'A briefcase or laptop', hint: 'Work expenses' },
        { description: 'A pen and notepad', hint: 'Office supplies' },
        { description: 'A handshake or contract', hint: 'Business deals' },
        { description: 'A graduation cap', hint: 'Education' },
        { description: 'A toolbox or wrench', hint: 'Tools/Equipment' },
      ],
    },
  ];
}
