/**
 * AI Debug Logger
 * Provides consistent logging for AI requests and responses
 * Only logs when VITE_AI_DEBUG_LOGGING is enabled
 */

import { calculateGeminiCost, formatTokenCount, type TokenUsage } from './geminiCostCalculator';

// Check if debug logging is enabled
// Additional safety: Only allow logging in development (localhost)
const isDevelopment = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
const isDebugLoggingEnabled = import.meta.env.VITE_AI_DEBUG_LOGGING === 'true' && isDevelopment;

/**
 * Log a section header
 */
function logSection(title: string): void {
  if (!isDebugLoggingEnabled) return;
  console.log('>>> ========================================');
  console.log(`>>> ${title}`);
  console.log('>>> ========================================');
}

/**
 * Log a subsection divider
 */
function logDivider(): void {
  if (!isDebugLoggingEnabled) return;
  console.log('>>> ----------------------------------------');
}

/**
 * Log AI request details
 */
export function logAIRequest(params: {
  iconTheme: string;
  csvLines: number;
  csvPreview?: string;
  prompt: string;
}): void {
  if (!isDebugLoggingEnabled) return;

  logSection('SENDING TO GEMINI API (via backend)');
  console.log('>>> Icon Theme:', params.iconTheme);
  console.log('>>> CSV Lines:', params.csvLines);

  if (params.csvPreview) {
    console.log('>>> CSV Content (first 10 lines):');
    console.log(params.csvPreview);
  }

  logDivider();
  console.log('>>> PROMPT SENT TO GEMINI:');
  logDivider();

  // Chunk large prompts to avoid console truncation
  const chunkSize = 5000; // 5KB chunks
  console.log('>>> Prompt Length:', params.prompt.length, 'characters');

  if (params.prompt.length > chunkSize) {
    console.log('>>> Prompt is large, logging in chunks:');
    for (let i = 0; i < params.prompt.length; i += chunkSize) {
      const chunk = params.prompt.substring(i, Math.min(i + chunkSize, params.prompt.length));
      console.log(`>>> Chunk ${Math.floor(i/chunkSize) + 1}/${Math.ceil(params.prompt.length/chunkSize)}:`, chunk);
    }
  } else {
    console.log('>>> Full Prompt:', params.prompt);
  }

  console.log('>>> ========================================');
}

/**
 * Log AI response details
 */
export function logAIResponse(params: {
  model: string;
  tokens: TokenUsage;
  response: any;
  isRefinement?: boolean;
}): { cost: number } {
  if (!isDebugLoggingEnabled) return { cost: 0 };

  const title = params.isRefinement ? 'REFINED RESPONSE FROM GEMINI' : 'RECEIVED FROM GEMINI API';
  logSection(title);

  console.log('>>> Model Used:', params.model);
  console.log('>>> Token Usage:', params.tokens);

  // Calculate and log cost
  const costBreakdown = calculateGeminiCost(params.tokens, params.model);
  const totalCost = parseFloat(costBreakdown.total);

  console.log(`>>> Estimated Cost: $${costBreakdown.total}`);
  console.log(`>>>   Input Cost: $${costBreakdown.input} (${formatTokenCount(params.tokens.prompt)} tokens)`);
  console.log(`>>>   Output Cost: $${costBreakdown.output} (${formatTokenCount(params.tokens.completion)} tokens)`);

  logDivider();
  const responseTitle = params.isRefinement ? 'COMPLETE REFINED AI RESPONSE:' : 'COMPLETE AI RESPONSE:';
  console.log(`>>> ${responseTitle}`);
  logDivider();

  // Log the response
  if (params.response) {
    const responseStr = JSON.stringify(params.response);
    const chunkSize = 5000; // Log in 5KB chunks

    console.log('>>> AI Response Length:', responseStr.length, 'characters');
    console.log('>>> AI Response Object (expand in console):');
    console.dir(params.response, { depth: null, maxArrayLength: null });

    // If response is large, break it into chunks
    if (responseStr.length > chunkSize) {
      console.log('>>> Response is large, logging in chunks:');
      for (let i = 0; i < responseStr.length; i += chunkSize) {
        const chunk = responseStr.substring(i, Math.min(i + chunkSize, responseStr.length));
        console.log(`>>> Chunk ${Math.floor(i/chunkSize) + 1}/${Math.ceil(responseStr.length/chunkSize)}:`, chunk);
      }
    } else {
      console.log('>>> Full Response String:', responseStr);
    }
  } else {
    console.log('>>> AI Response is null or undefined');
  }

  console.log('>>> ========================================');

  return { cost: totalCost };
}

/**
 * Log validation failure
 */
export function logValidationFailure(errors: string[]): void {
  if (!isDebugLoggingEnabled) return;

  logSection('VALIDATION FAILED - REQUESTING REFINEMENT');
  console.log('>>> Validation Errors:');
  errors.forEach((error, index) => {
    console.log(`>>>   ${index + 1}. ${error}`);
  });
  logDivider();
  console.log('>>> SENDING REFINEMENT REQUEST TO GEMINI');
  console.log('>>> ========================================');
}

/**
 * Log budget creation details
 */
export function logBudgetCreation(params: {
  name: string;
  accounts: number;
  categories: number;
  items: number;
  totalCost?: number;
  isComplete?: boolean;
}): void {
  if (!isDebugLoggingEnabled) return;

  if (params.isComplete) {
    logSection('BUDGET CREATION COMPLETE');
    if (params.totalCost !== undefined) {
      console.log(`>>> Total API Cost: $${params.totalCost.toFixed(6)}`);
    }
  } else {
    logSection('CREATING BUDGET IN FIRESTORE');
    console.log('>>> Budget Name:', params.name);
    console.log('>>> Accounts:', params.accounts);
    console.log('>>> Categories:', params.categories);
    console.log('>>> Items:', params.items);
  }
  console.log('>>> ========================================');
}

/**
 * Log validation success
 */
export function logValidationSuccess(isFirstAttempt: boolean): void {
  if (!isDebugLoggingEnabled) return;

  const message = isFirstAttempt ? 'VALIDATION SUCCESSFUL (FIRST ATTEMPT)' : 'REFINEMENT SUCCESSFUL';
  logSection(message);
}

/**
 * Log error
 */
export function logError(title: string, error: any): void {
  if (!isDebugLoggingEnabled) return;

  console.error('>>> ========================================');
  console.error(`>>> ${title}`);
  console.error('>>> ========================================');
  console.error(error);
  console.error('>>> ========================================');
}