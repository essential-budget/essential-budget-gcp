/**
 * Unit tests for the pure `buildTokensFromUsage` helper extracted from
 * gemini.provider.ts. We test the helper directly rather than mocking the
 * `@google/genai` SDK — the helper is the only token-shaping logic in the
 * provider, so testing it covers the behavior we care about (correct
 * extraction of `thoughtsTokenCount` and inclusion in the total).
 */

import { describe, it, expect } from 'bun:test';
import {
  buildTokensFromUsage,
  buildGenerationConfig,
} from '../gemini.provider';

describe('buildTokensFromUsage', () => {
  it('handles a complete usageMetadata payload from a thinking-capable model', () => {
    const tokens = buildTokensFromUsage({
      promptTokenCount: 1000,
      candidatesTokenCount: 200,
      thoughtsTokenCount: 50,
    });

    expect(tokens).toEqual({
      prompt: 1000,
      completion: 200,
      thinking: 50,
      total: 1250,
    });
  });

  it('treats missing thoughtsTokenCount as zero thinking (non-thinking model)', () => {
    const tokens = buildTokensFromUsage({
      promptTokenCount: 1000,
      candidatesTokenCount: 200,
      // thoughtsTokenCount: undefined
    });

    expect(tokens.thinking).toBe(0);
    expect(tokens.total).toBe(1200);
  });

  it('total invariant: prompt + completion + thinking', () => {
    const tokens = buildTokensFromUsage({
      promptTokenCount: 12345,
      candidatesTokenCount: 678,
      thoughtsTokenCount: 90,
    });

    expect(tokens.total).toBe(
      tokens.prompt + tokens.completion + tokens.thinking,
    );
  });

  it('coerces missing fields to zero', () => {
    expect(buildTokensFromUsage({})).toEqual({
      prompt: 0,
      completion: 0,
      thinking: 0,
      total: 0,
    });
  });

  it('coerces undefined usage to zero across the board', () => {
    expect(buildTokensFromUsage(undefined)).toEqual({
      prompt: 0,
      completion: 0,
      thinking: 0,
      total: 0,
    });
  });

  it('treats falsy zero-valued counts as zero (not undefined)', () => {
    const tokens = buildTokensFromUsage({
      promptTokenCount: 0,
      candidatesTokenCount: 0,
      thoughtsTokenCount: 0,
    });

    expect(tokens).toEqual({
      prompt: 0,
      completion: 0,
      thinking: 0,
      total: 0,
    });
  });
});

describe('buildGenerationConfig', () => {
  const base = { temperature: 0.2, maxOutputTokens: 65535 };

  it('caps thinking when a budget is given (receipt-parse cost guard)', () => {
    const config = buildGenerationConfig({ ...base, thinkingBudget: 8192 });
    expect(config.thinkingConfig).toEqual({ thinkingBudget: 8192 });
  });

  it('omits thinkingConfig when no budget is given (model default)', () => {
    const config = buildGenerationConfig(base);
    expect(config.thinkingConfig).toBeUndefined();
  });

  it('a zero budget (thinking disabled) is still sent', () => {
    const config = buildGenerationConfig({ ...base, thinkingBudget: 0 });
    expect(config.thinkingConfig).toEqual({ thinkingBudget: 0 });
  });

  it('sends schemas as responseJsonSchema, never the OpenAPI field', () => {
    const schema = { type: 'object', properties: {} };
    const config = buildGenerationConfig({ ...base, responseSchema: schema });
    expect(config.responseJsonSchema).toBe(schema);
    expect(config.responseSchema).toBeUndefined();
    expect(config.responseMimeType).toBe('application/json');
  });
});
