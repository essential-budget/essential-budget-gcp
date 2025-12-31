/**
 * Icon Metadata Suggestion Service
 *
 * Uses AI to suggest category and tags for icons based on their name and description.
 */

import { getDefaultProvider } from '../lib/ai-providers';
import { ICON_CATEGORY_NAMES } from '@my-eb-app/shared/schemas/budget-tracker';

export interface IconMetadataSuggestion {
  category: string;
  tags: string[];
  /** Expanded visual description that can be modified to generate variations */
  expandedDescription: string;
}

/**
 * Suggest category and tags for an icon based on its name and description
 *
 * @param name - The icon name (e.g., "Coffee Shop")
 * @param description - The icon description (e.g., "A coffee cup with steam")
 * @returns Suggested category and tags
 */
export async function suggestIconMetadata(
  name: string,
  description: string,
): Promise<IconMetadataSuggestion> {
  const provider = getDefaultProvider();

  const systemPrompt = `You are an icon categorization assistant for a budgeting app.
Given an icon name and description, suggest:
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
- Describe the visual elements (shape, objects, style)
- Be specific enough that small modifications can create variations
- Keep it under 200 characters
- Use simple, clear language
- NEVER mention colors - icons are black and white line art only
- Focus on shapes, objects, angles, and composition
- Example: "A steaming coffee mug with handle on the right side, shown from a side angle with wavy steam lines rising from the top"`;

  const userPrompt = `Icon Name: ${name}
Description: ${description}

Suggest category and tags.`;

  try {
    const response = await provider.getCompletion(
      [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      'low', // Use low reasoning level for simple classification
      { temperature: 0.3 }, // Low temperature for consistent results
    );

    const parsed = JSON.parse(response.content) as {
      category?: string;
      tags?: string[];
      expandedDescription?: string;
    };

    // Validate category is in allowed list
    const parsedCategory = parsed.category ?? '';
    const category = (ICON_CATEGORY_NAMES as readonly string[]).includes(parsedCategory)
      ? parsedCategory
      : 'Uncategorized';

    // Ensure tags is an array, truncate to 30 chars, and limit to 20 items
    // Filter out internal placeholder values like '_temp'
    const tags = Array.isArray(parsed.tags)
      ? parsed.tags
          .filter((t): t is string => typeof t === 'string')
          .filter((t) => t !== '_temp' && t !== 'temp')
          .map((t) => t.slice(0, 30))
          .slice(0, 20)
      : [];

    // Get expanded description, truncate to 300 chars, fallback to original description
    const expandedDescription = typeof parsed.expandedDescription === 'string'
      ? parsed.expandedDescription.slice(0, 300)
      : description;

    return { category, tags, expandedDescription };
  } catch (error) {
    console.error('[IconMetadataService] Error suggesting metadata:', error);
    // Return sensible defaults on error
    return {
      category: 'Uncategorized',
      tags: [name.toLowerCase()],
      expandedDescription: description,
    };
  }
}
