import { z } from 'zod';
import { ICON_CATEGORY_NAMES } from '@my-eb-app/shared/schemas/budget-tracker';
import type { AIMessage } from '../lib/ai-providers';

// Owner direction 2026-09-17: every flash-tier feature runs at 'high' thinking on gemini-3.8-flash. Unmeasured; the cost and accuracy effect are open until a live run records them.
// (Was 'low'; the flash fleet's MEDIUM floor meant it ran at MEDIUM anyway.)
export const ICON_METADATA_REASONING_LEVEL = 'high' as const;
export const ICON_METADATA_TEMPERATURE = 0.3;
export const ICON_METADATA_MAX_OUTPUT_TOKENS = 1024;
export const ICON_METADATA_PARSER_CONTRACT = {
  allowedCategories: ICON_CATEGORY_NAMES,
  fallbackCategory: 'Uncategorized',
  maximumTags: 10,
  maximumTagCharacters: 30,
  maximumDescriptionCharacters: 200,
  filteredTags: ['_temp', 'temp'],
} as const;
const IconMetadataRawSchema = z.object({
  category: z.string().min(1).max(100),
  tags: z
    .array(
      z.string().min(1).max(ICON_METADATA_PARSER_CONTRACT.maximumTagCharacters),
    )
    .max(ICON_METADATA_PARSER_CONTRACT.maximumTags),
  expandedDescription: z
    .string()
    .min(1)
    .max(ICON_METADATA_PARSER_CONTRACT.maximumDescriptionCharacters),
});
export const ICON_METADATA_RESPONSE_SCHEMA = z.toJSONSchema(
  IconMetadataRawSchema,
) as Record<string, unknown>;

export interface ParsedIconMetadata {
  category: string;
  tags: string[];
  expandedDescription: string;
}

export interface ParsedIconMetadataResponse {
  suggestion: ParsedIconMetadata;
  contractValid: boolean;
}

export function buildIconMetadataMessages(
  name: string,
  description: string,
  imageBase64?: string,
): AIMessage[] {
  const systemPrompt = `You are an icon categorization assistant for a budgeting app.
Given an icon name and description${imageBase64 ? ' and the actual generated icon image' : ''}, suggest:
1. The best matching category from this list: ${ICON_CATEGORY_NAMES.join(', ')}
2. Up to 10 search tags (single words or short phrases) that users might search for to find this icon
3. An expanded visual description (2-3 sentences) that describes exactly what the icon looks like in detail

Return JSON in this exact format:
{
  "category": "Category Name",
  "tags": ["tag1", "tag2", "tag3"],
  "expandedDescription": "A detailed visual description..."
}

Guidelines for tags:
- Keep each tag under 30 characters
- Include the icon name as a tag
- Include synonyms and related terms
- Include common abbreviations
- Include the category as a tag
- Focus on terms users would search for

Guidelines for expandedDescription:
${
  imageBase64
    ? `- IMPORTANT: Describe what you SEE in the provided image, not what you imagine
- Look at the actual icon and describe its visual elements accurately
- Inventory every clearly visible structural part, then mention each one
- Do not invent details that are unclear or hidden`
    : `- Describe the visual elements (shape, objects, style)`
}
- Be specific enough that small modifications can create variations
- Keep it under 200 characters
- Use simple, clear language
- NEVER mention colors - icons are black and white line art only
- Focus on shapes, objects, angles, and composition
- Example: "A steaming coffee mug with handle on the right side, shown from a side angle with wavy steam lines rising from the top"`;

  const userPrompt = `Icon Name: ${name}
Description: ${description}

${imageBase64 ? 'Look at the attached icon image and describe what you actually see.' : 'Suggest category and tags.'}`;

  return [
    { role: 'system', content: systemPrompt },
    {
      role: 'user',
      content: userPrompt,
      ...(imageBase64 && { imageBase64 }),
    },
  ];
}

function hasCompleteModelContract(value: unknown): boolean {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const parsed = value as Record<string, unknown>;
  return (
    typeof parsed.category === 'string' &&
    Array.isArray(parsed.tags) &&
    parsed.tags.every((tag) => typeof tag === 'string') &&
    typeof parsed.expandedDescription === 'string'
  );
}

export function parseIconMetadataResponse(
  content: string,
  description: string,
): ParsedIconMetadataResponse {
  const parsed = JSON.parse(content) as {
    category?: string;
    tags?: string[];
    expandedDescription?: string;
  };
  const parsedCategory = parsed.category ?? '';
  const category = (ICON_CATEGORY_NAMES as readonly string[]).includes(
    parsedCategory,
  )
    ? parsedCategory
    : ICON_METADATA_PARSER_CONTRACT.fallbackCategory;
  const tags = Array.isArray(parsed.tags)
    ? parsed.tags
        .filter((tag): tag is string => typeof tag === 'string')
        .filter(
          (tag) =>
            !(
              ICON_METADATA_PARSER_CONTRACT.filteredTags as readonly string[]
            ).includes(tag),
        )
        .map((tag) =>
          tag.slice(0, ICON_METADATA_PARSER_CONTRACT.maximumTagCharacters),
        )
        .slice(0, ICON_METADATA_PARSER_CONTRACT.maximumTags)
    : [];
  const expandedDescription =
    typeof parsed.expandedDescription === 'string'
      ? parsed.expandedDescription.slice(
          0,
          ICON_METADATA_PARSER_CONTRACT.maximumDescriptionCharacters,
        )
      : description;
  return {
    suggestion: { category, tags, expandedDescription },
    contractValid: hasCompleteModelContract(parsed),
  };
}

export function createIconMetadataFallback(
  name: string,
  description: string,
): ParsedIconMetadata {
  return {
    category: ICON_METADATA_PARSER_CONTRACT.fallbackCategory,
    tags: [name.toLowerCase()],
    expandedDescription: description,
  };
}
