import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import type { AIMessage } from '../../lib/ai-providers';
import { hashBenchmarkContract } from '../../benchmarks/ai-models/hash';
import {
  buildIconMetadataMessages,
  createIconMetadataFallback,
  ICON_METADATA_MAX_OUTPUT_TOKENS,
  ICON_METADATA_RESPONSE_SCHEMA,
  parseIconMetadataResponse,
} from '../icon-metadata.core';
import {
  iconMetadataDeps,
  suggestIconMetadata,
} from '../icon-metadata.service';

const originalDeps = { ...iconMetadataDeps };
const getCompletion = mock(async (..._args: unknown[]) => ({}));
let clock = 100;

beforeEach(() => {
  getCompletion.mockReset();
  clock = 100;
  iconMetadataDeps.getProvider = (() => ({
    getCompletion,
  })) as unknown as typeof iconMetadataDeps.getProvider;
  iconMetadataDeps.now = () => {
    const current = clock;
    clock += 25;
    return current;
  };
});

afterAll(() => {
  Object.assign(iconMetadataDeps, originalDeps);
});

function iconAiResponse(content: string, model = 'gemini-3.8-flash') {
  return {
    content,
    tokens: { prompt: 31, completion: 14, thinking: 0, total: 45 },
    provider: 'gemini',
    model,
    finishReason: 'STOP',
  };
}

describe('icon metadata production core', () => {
  it('preserves the exact text prompt and image attachment structure', () => {
    const textMessages = buildIconMetadataMessages(
      'Coffee Shop',
      'A simple line-art coffee mug with steam and a side handle',
    );
    expect(hashBenchmarkContract(textMessages)).toBe(
      '0315e4104c1a215167bc25a02e3f51a9b1befa5235a4c4f888ee0d1761c958a1',
    );
    expect(textMessages[0].content).toContain(
      'The best matching category from this list: Banking & Finance',
    );
    expect(textMessages[0].content).toContain(
      '- Describe the visual elements (shape, objects, style)',
    );
    expect(textMessages[1]).toEqual({
      role: 'user',
      content:
        'Icon Name: Coffee Shop\nDescription: A simple line-art coffee mug with steam and a side handle\n\nSuggest category and tags.',
    });

    const visionMessages = buildIconMetadataMessages(
      'Bicycle',
      'A side-view bicycle line icon',
      'png-base64',
    );
    expect(visionMessages[0].content).toContain(
      'Describe what you SEE in the provided image',
    );
    expect(visionMessages[0].content).toContain(
      'Inventory every clearly visible structural part',
    );
    expect(visionMessages[0].content).toContain(
      'Do not invent details that are unclear or hidden',
    );
    expect(visionMessages[1].imageBase64).toBe('png-base64');
  });

  it('preserves category fallback, tag filtering/truncation, and descriptions', () => {
    const longTag = 'a'.repeat(40);
    const parsed = parseIconMetadataResponse(
      JSON.stringify({
        category: 'Unknown Category',
        tags: ['_temp', 'temp', longTag, 42],
        expandedDescription: 'A mug with steam',
      }),
      'Original description',
    );
    expect(parsed).toEqual({
      suggestion: {
        category: 'Uncategorized',
        tags: ['a'.repeat(30)],
        expandedDescription: 'A mug with steam',
      },
      contractValid: false,
    });
    expect(
      parseIconMetadataResponse(
        JSON.stringify({ category: 'Food', tags: [] }),
        'Original description',
      ).suggestion.expandedDescription,
    ).toBe('Original description');
    expect(() => parseIconMetadataResponse('null', 'description')).toThrow();
    expect(
      parseIconMetadataResponse('"primitive"', 'description'),
    ).toMatchObject({ contractValid: false });
    expect(createIconMetadataFallback('Coffee Shop', 'Mug')).toEqual({
      category: 'Uncategorized',
      tags: ['coffee shop'],
      expandedDescription: 'Mug',
    });
  });
});

describe('suggestIconMetadata preservation seam', () => {
  it('retains text request shape, normalized output, timing, and usage fields', async () => {
    const content = JSON.stringify({
      category: 'Food',
      tags: ['coffee', 'cafe', '_temp'],
      expandedDescription: 'A mug with steam and a curved handle.',
    });
    getCompletion.mockResolvedValueOnce(iconAiResponse(content));

    const result = await suggestIconMetadata(
      'Coffee Shop',
      'A coffee mug with steam',
    );

    expect(result).toEqual({
      category: 'Food',
      tags: ['coffee', 'cafe'],
      expandedDescription: 'A mug with steam and a curved handle.',
      usage: {
        model: 'gemini-3.8-flash',
        promptTokens: 31,
        completionTokens: 14,
        totalTokens: 45,
        responseTimeMs: 25,
        usedVision: false,
      },
    });
    const [messages, level, config] = getCompletion.mock.calls[0] as [
      AIMessage[],
      string,
      Record<string, unknown>,
    ];
    expect(messages).toEqual(
      buildIconMetadataMessages('Coffee Shop', 'A coffee mug with steam'),
    );
    expect(level).toBe('high'); // fleet-wide 'high' since 2026-08-18
    expect(config).toEqual({
      model: 'gemini-3.8-flash',
      temperature: 0.3,
      maxOutputTokens: ICON_METADATA_MAX_OUTPUT_TOKENS,
      responseSchema: ICON_METADATA_RESPONSE_SCHEMA,
    });
  });

  it('retains vision attachment and sensible defaults on provider or parse errors', async () => {
    getCompletion.mockResolvedValueOnce(
      iconAiResponse(
        JSON.stringify({
          category: 'Transportation',
          tags: ['bicycle'],
          expandedDescription: 'Two wheels joined by a triangular frame.',
        }),
        'gemini-3.8-flash',
      ),
    );
    const vision = await suggestIconMetadata(
      'Bicycle',
      'A bicycle',
      'png-base64',
    );
    expect(vision.usage).toEqual({
      model: 'gemini-3.8-flash',
      promptTokens: 31,
      completionTokens: 14,
      totalTokens: 45,
      responseTimeMs: 25,
      usedVision: true,
    });
    const visionMessages = getCompletion.mock.calls[0][0] as AIMessage[];
    const visionConfig = getCompletion.mock.calls[0][2] as Record<
      string,
      unknown
    >;
    expect(visionMessages[1].imageBase64).toBe('png-base64');
    expect(visionConfig).toEqual({
      model: 'gemini-3.8-flash',
      temperature: 0.3,
      maxOutputTokens: ICON_METADATA_MAX_OUTPUT_TOKENS,
      responseSchema: ICON_METADATA_RESPONSE_SCHEMA,
    });

    getCompletion.mockResolvedValueOnce(iconAiResponse('not json'));
    expect(await suggestIconMetadata('Coffee Shop', 'A mug')).toEqual({
      category: 'Uncategorized',
      tags: ['coffee shop'],
      expandedDescription: 'A mug',
    });

    getCompletion.mockRejectedValueOnce(new Error('provider failed'));
    expect(await suggestIconMetadata('Bicycle', 'A bike')).toEqual({
      category: 'Uncategorized',
      tags: ['bicycle'],
      expandedDescription: 'A bike',
    });
  });
});
