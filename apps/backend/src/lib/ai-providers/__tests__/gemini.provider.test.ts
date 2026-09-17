/**
 * Unit tests for the pure `buildTokensFromUsage` helper extracted from
 * gemini.provider.ts. We test the helper directly rather than mocking the
 * `@google/genai` SDK. The helper is the only token-shaping logic in the
 * provider, so testing it covers the behavior we care about (correct
 * extraction of `thoughtsTokenCount` and inclusion in the total).
 */

import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test';
import {
  buildTokensFromUsage,
  buildGenerationConfig,
  GeminiProvider,
  getGeminiModelCapabilities,
  mapGeminiThinkingLevel,
} from '../gemini.provider';

const originalGeminiApiKey = process.env.GEMINI_API_KEY;

afterEach(() => {
  if (originalGeminiApiKey === undefined) {
    delete process.env.GEMINI_API_KEY;
  } else {
    process.env.GEMINI_API_KEY = originalGeminiApiKey;
  }
});

describe('GeminiProvider environment binding', () => {
  it('reads a key when each provider instance is constructed', () => {
    process.env.GEMINI_API_KEY = 'test';
    const provider = new GeminiProvider();

    expect(provider.providerId).toBe('gemini');
  });

  it('constructs without a key and emits the existing configuration warning', () => {
    delete process.env.GEMINI_API_KEY;
    const warning = spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const provider = new GeminiProvider();
      expect(provider.providerId).toBe('gemini');
      expect(warning).toHaveBeenCalledWith(
        '[GeminiProvider] GEMINI_API_KEY not configured - AI features will not work',
      );
    } finally {
      warning.mockRestore();
    }
  });

  it('propagates the request deadline and disables ambiguous paid retries', async () => {
    process.env.GEMINI_API_KEY = 'test';
    const generateContent = mock(async (_request: unknown) => {
      throw new Error('503 Service Unavailable');
    });
    const provider = new GeminiProvider();
    Object.assign(provider as unknown as { client: unknown }, {
      client: { models: { generateContent } },
    });
    const controller = new AbortController();
    const warning = spyOn(console, 'warn').mockImplementation(() => {});
    const failure = spyOn(console, 'error').mockImplementation(() => {});
    const info = spyOn(console, 'log').mockImplementation(() => {});

    try {
      await expect(
        provider.getCompletion(
          [{ role: 'user', content: 'parse receipt' }],
          'minimal',
          {
            model: 'gemini-3.5-flash',
            requestTimeoutMs: 240_000,
            retryTransientErrors: false,
            abortSignal: controller.signal,
          },
        ),
      ).rejects.toThrow('503 Service Unavailable');

      expect(generateContent).toHaveBeenCalledTimes(1);
      const request = generateContent.mock.calls[0]?.[0] as {
        config: Record<string, unknown>;
      };
      expect(request.config.httpOptions).toEqual({ timeout: 240_000 });
      expect(request.config.abortSignal).toBe(controller.signal);
    } finally {
      warning.mockRestore();
      failure.mockRestore();
      info.mockRestore();
    }
  });

  it('rejects an unknown routed model before a provider request', async () => {
    process.env.GEMINI_API_KEY = 'test';
    const generateContent = mock(async (_request: unknown) => ({}));
    const provider = new GeminiProvider();
    Object.assign(provider as unknown as { client: unknown }, {
      client: { models: { generateContent } },
    });

    await expect(
      provider.getCompletion(
        [{ role: 'user', content: 'classify product' }],
        'low',
        { model: 'gemini-unknown' },
      ),
    ).rejects.toThrow('Unknown explicitly routed model');
    expect(generateContent).not.toHaveBeenCalled();
  });

  it('sends an exact selected model with its compatible request shape', async () => {
    process.env.GEMINI_API_KEY = 'test';
    const generateContent = mock(async (_request: unknown) => ({
      text: '{}',
      candidates: [{ finishReason: 'STOP' }],
      usageMetadata: {
        promptTokenCount: 10,
        candidatesTokenCount: 5,
        thoughtsTokenCount: 2,
      },
    }));
    const provider = new GeminiProvider();
    Object.assign(provider as unknown as { client: unknown }, {
      client: { models: { generateContent } },
    });
    const info = spyOn(console, 'log').mockImplementation(() => {});

    try {
      const response = await provider.getCompletion(
        [{ role: 'user', content: 'analyze budget' }],
        'high',
        {
          model: 'gemini-3.5-flash-lite',
          temperature: 0.2,
          maxOutputTokens: 1024,
        },
      );

      expect(response.model).toBe('gemini-3.5-flash-lite');
      const request = generateContent.mock.calls[0]?.[0] as {
        model: string;
        config: Record<string, unknown>;
      };
      expect(request.model).toBe('gemini-3.5-flash-lite');
      expect(request.config.temperature).toBeUndefined();
      expect(request.config.maxOutputTokens).toBe(1024);
      expect(request.config.thinkingConfig).toEqual({
        thinkingLevel: 'HIGH',
      });
    } finally {
      info.mockRestore();
    }
  });
});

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

  it('passes a bounded per-request HTTP timeout to the SDK', () => {
    const config = buildGenerationConfig({
      ...base,
      requestTimeoutMs: 240_000,
    });
    expect(config.httpOptions).toEqual({ timeout: 240_000 });
  });

  it('passes task cancellation to the SDK request config', () => {
    const controller = new AbortController();
    const config = buildGenerationConfig({
      ...base,
      abortSignal: controller.signal,
    });
    expect(config.abortSignal).toBe(controller.signal);
  });

  it('preserves 3.5 Flash sampling and token-budget thinking', () => {
    const config = buildGenerationConfig({
      ...base,
      model: 'gemini-3.5-flash',
      semanticReasoningLevel: 'low',
      thinkingBudget: 2048,
    });

    expect(config.temperature).toBe(0.2);
    expect(config.thinkingConfig).toEqual({ thinkingBudget: 2048 });
  });

  it('omits deprecated sampling and budget settings for 3.6 Flash', () => {
    const config = buildGenerationConfig({
      ...base,
      model: 'gemini-3.6-flash',
      semanticReasoningLevel: 'low',
      thinkingBudget: 2048,
    });

    expect(config.temperature).toBeUndefined();
    expect(config.topP).toBeUndefined();
    expect(config.topK).toBeUndefined();
    expect(config.thinkingConfig).toEqual({
      thinkingLevel: 'MEDIUM',
    });
  });

  it('treats 3.7 and 3.8 Flash like 3.6 Flash: level control, MEDIUM floor, no sampling', () => {
    // 3.7/3.8 Flash have no MINIMAL level, so a 'minimal' or 'low' request must
    // never reach the wire as MINIMAL; parity with the 3.6 floor keeps the
    // fleet's measurements comparable.
    for (const model of ['gemini-3.7-flash', 'gemini-3.8-flash'] as const) {
      for (const level of ['minimal', 'low', 'medium'] as const) {
        const config = buildGenerationConfig({
          ...base,
          model,
          semanticReasoningLevel: level,
          thinkingBudget: 2048,
        });
        expect(config.temperature).toBeUndefined();
        expect(config.topP).toBeUndefined();
        expect(config.topK).toBeUndefined();
        expect(config.thinkingConfig).toEqual({ thinkingLevel: 'MEDIUM' });
      }
      expect(
        buildGenerationConfig({
          ...base,
          model,
          semanticReasoningLevel: 'high',
        }).thinkingConfig,
      ).toEqual({ thinkingLevel: 'HIGH' });
    }
  });

  it('uses minimal thinking for low-complexity 3.5 Flash-Lite work', () => {
    const config = buildGenerationConfig({
      ...base,
      model: 'gemini-3.5-flash-lite',
      semanticReasoningLevel: 'low',
    });

    expect(config.temperature).toBeUndefined();
    expect(config.thinkingConfig).toEqual({
      thinkingLevel: 'MINIMAL',
    });
  });
});

describe('Gemini model capabilities', () => {
  it('maps pinned models to their supported request controls', () => {
    expect(getGeminiModelCapabilities('gemini-3.5-flash')).toEqual({
      samplingParametersSupported: true,
      thinkingControl: 'token-budget',
    });
    expect(getGeminiModelCapabilities('gemini-3.6-flash')).toEqual({
      samplingParametersSupported: false,
      thinkingControl: 'level',
    });
    expect(getGeminiModelCapabilities('gemini-3.7-flash')).toEqual({
      samplingParametersSupported: false,
      thinkingControl: 'level',
    });
    expect(getGeminiModelCapabilities('gemini-3.8-flash')).toEqual({
      samplingParametersSupported: false,
      thinkingControl: 'level',
    });
    expect(getGeminiModelCapabilities('gemini-3.5-flash-lite')).toEqual({
      samplingParametersSupported: false,
      thinkingControl: 'level',
    });
  });

  it('maps semantic levels to model-supported effective levels', () => {
    expect(String(mapGeminiThinkingLevel('gemini-3.6-flash', 'low'))).toBe(
      'MEDIUM',
    );
    expect(String(mapGeminiThinkingLevel('gemini-3.6-flash', 'high'))).toBe(
      'HIGH',
    );
    expect(String(mapGeminiThinkingLevel('gemini-3.8-flash', 'low'))).toBe(
      'MEDIUM',
    );
    expect(String(mapGeminiThinkingLevel('gemini-3.8-flash', 'high'))).toBe(
      'HIGH',
    );
    expect(String(mapGeminiThinkingLevel('gemini-3.5-flash-lite', 'low'))).toBe(
      'MINIMAL',
    );
    expect(
      String(mapGeminiThinkingLevel('gemini-3.5-flash-lite', 'medium')),
    ).toBe('MEDIUM');
  });
});
