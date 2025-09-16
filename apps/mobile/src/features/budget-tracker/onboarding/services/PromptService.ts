import { BudgetIcons } from '@/core/features/icons/config/BudgetIcons';

export interface UserContext {
  income?: string;
  expenses?: string;
  goals?: string;
  currency?: string;
  csvData?: string;
  iconTheme?: string;
}

export class PromptService {
  static generatePrompt(context: UserContext): string {
    const icons = this.getAvailableIcons();
    const colors = this.getAvailableColors();

    const prompt = `You are a financial planning assistant. Based on the following information, create a comprehensive budget plan in JSON format.

User Information:
${context.income ? `- Monthly income: ${context.income}` : '- No income information provided'}
${context.expenses ? `- Typical expenses: ${context.expenses}` : '- No expense information provided'}
${context.goals ? `- Financial goals: ${context.goals}` : '- No specific goals mentioned'}
${context.currency ? `- Currency: ${context.currency}` : '- Currency: USD'}

Create a budget plan with categories for typical expenses. Return ONLY valid JSON without any markdown formatting or explanation.

Required JSON Structure:
{
  "budgets": [
    {
      "name": "Category Name",
      "icon": "IconName", // Must be from available icons list
      "color": "color-name", // Must be from available colors list
      "monthlyBudget": 0, // Monthly budget amount
      "items": [
        {
          "name": "Item Name",
          "amount": 0,
          "frequency": "monthly" | "weekly" | "biweekly" | "annual",
          "dueDate": 1 // Day of month (1-31)
        }
      ]
    }
  ],
  "accounts": [
    {
      "name": "Account Name",
      "type": "checking" | "savings",
      "balance": 0,
      "icon": "IconName",
      "color": "color-name"
    }
  ]
}

Available Icons: ${icons.join(', ')}

Available Colors: ${colors.join(', ')}

Guidelines:
1. Create 5-10 budget categories based on typical expenses
2. Include common items in each category
3. Use realistic amounts based on the income level
4. Include at least one checking and one savings account
5. Ensure all amounts are positive numbers
6. Use appropriate icons and colors for each category
7. Make sure total expenses don't exceed income
8. IMPORTANT: For recurring items with different merchant names, create SEPARATE budget items even if they occur on the same day
   - Example: "MORTGAGE PAYMENT" and "HOME INSURANCE" on the 1st should be TWO separate items
   - Example: "GOOGLE STORAGE" and "GOOGLE WORKSPACE" should remain separate subscriptions
   - Only combine items if they have IDENTICAL merchant descriptions

Return ONLY the JSON object, no other text.`;

    return prompt;
  }

  static getAvailableIcons(): string[] {
    // Return commonly used budget icons
    return BudgetIcons.filter((icon) => !icon.systemOnly)
      .slice(0, 30) // Limit to prevent prompt from being too long
      .map((icon) => icon.name);
  }

  static getAvailableColors(): string[] {
    // Standard Ionic colors
    return [
      'primary',
      'secondary',
      'tertiary',
      'success',
      'warning',
      'danger',
      'dark',
      'medium',
      'light',
    ];
  }

  static formatPromptForCopy(prompt: string): string {
    // Add instructions for the user
    const instructions = `📋 COPY THIS ENTIRE MESSAGE TO YOUR AI ASSISTANT:
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

${prompt}

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
📝 After copying, paste this into your chosen AI assistant`;

    return instructions;
  }

  static extractJsonFromResponse(response: string): string | null {
    // Try to find JSON in the response
    let trimmed = response.trim();

    // First strip any wrapping triple backticks (with or without language specifier)
    // This handles cases like ```json {...} ``` or ``` {...} ```
    const backtickRegex = /^```(?:json)?\s*([\s\S]*?)\s*```$/;
    const backtickMatch = trimmed.match(backtickRegex);
    if (backtickMatch) {
      trimmed = backtickMatch[1].trim();
    }

    // Check if the response is now valid JSON (starts with { and ends with })
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      return trimmed;
    }

    // Try to extract JSON from markdown code blocks anywhere in the text
    const codeBlockRegex = /```(?:json)?\s*(\{[\s\S]*?\})\s*```/;
    const match = trimmed.match(codeBlockRegex);
    if (match) {
      return match[1];
    }

    // Try to find JSON anywhere in the response
    const jsonRegex = /(\{[\s\S]*"budgets"[\s\S]*\})/;
    const jsonMatch = trimmed.match(jsonRegex);
    if (jsonMatch) {
      return jsonMatch[1];
    }

    return null;
  }
}
