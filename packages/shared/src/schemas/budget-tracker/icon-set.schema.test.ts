import { describe, it, expect } from 'vitest';
import { SaveAIGeneratedIconSchema, UpdateIconSchema } from './icon-set.schema';

const UUID = '11111111-1111-4111-8111-111111111111';

describe('SaveAIGeneratedIconSchema — token-based, no client SVG', () => {
  it('accepts a generationId with no svg', () => {
    const r = SaveAIGeneratedIconSchema.safeParse({
      generationId: UUID,
      nm: 'Cat',
      desc: 'A cat',
    });
    expect(r.success).toBe(true);
  });

  it('requires a generationId', () => {
    const r = SaveAIGeneratedIconSchema.safeParse({ nm: 'Cat', desc: 'A cat' });
    expect(r.success).toBe(false);
  });

  it('drops any client-supplied svg from the parsed output', () => {
    const parsed = SaveAIGeneratedIconSchema.parse({
      generationId: UUID,
      nm: 'Cat',
      desc: 'A cat',
      svg: '<svg onload="alert(1)"></svg>',
    });
    expect('svg' in parsed).toBe(false);
  });
});

describe('UpdateIconSchema — token-based, no client SVG', () => {
  it('accepts a metadata-only edit (no generationId, no svg)', () => {
    expect(
      UpdateIconSchema.safeParse({ desc: 'updated description' }).success,
    ).toBe(true);
  });

  it('accepts a generationId to change the image', () => {
    expect(UpdateIconSchema.safeParse({ generationId: UUID }).success).toBe(
      true,
    );
  });

  it('drops a client-supplied svg from the parsed output', () => {
    const parsed = UpdateIconSchema.parse({
      desc: 'updated description',
      svg: '<svg onload="alert(1)"></svg>',
    });
    expect('svg' in parsed).toBe(false);
  });
});
