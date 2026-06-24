/**
 * Unit tests for buildGeminiContents: how provider messages (text plus an
 * optional image or PDF document) map to the Gemini `contents` / `inlineData`
 * shape. Pure helper, no SDK (Plan 4: PDF document parts).
 */

import { describe, it, expect } from 'bun:test';
import { buildGeminiContents } from '../gemini.provider';
import type { AIMessage } from '../base.provider';

describe('buildGeminiContents', () => {
  it('maps a text-only user message to a single text part', () => {
    const contents = buildGeminiContents([{ role: 'user', content: 'hello' }]);
    expect(contents).toEqual([{ role: 'user', parts: [{ text: 'hello' }] }]);
  });

  it('adds an image inlineData part with the given mime type', () => {
    const msg: AIMessage = {
      role: 'user',
      content: 'look',
      imageBase64: 'IMG',
      imageMimeType: 'image/jpeg',
    };
    const [entry] = buildGeminiContents([msg]);
    expect(entry.parts).toEqual([
      { text: 'look' },
      { inlineData: { mimeType: 'image/jpeg', data: 'IMG' } },
    ]);
  });

  it('adds a PDF document inlineData part (application/pdf)', () => {
    const msg: AIMessage = {
      role: 'user',
      content: 'extract',
      fileBase64: 'PDFDATA',
      fileMimeType: 'application/pdf',
    };
    const [entry] = buildGeminiContents([msg]);
    expect(entry.parts).toEqual([
      { text: 'extract' },
      { inlineData: { mimeType: 'application/pdf', data: 'PDFDATA' } },
    ]);
  });

  it('defaults the document mime type to application/pdf', () => {
    const [entry] = buildGeminiContents([
      { role: 'user', content: 'x', fileBase64: 'D' },
    ]);
    expect(entry.parts[1]).toEqual({
      inlineData: { mimeType: 'application/pdf', data: 'D' },
    });
  });

  it('maps an assistant message to the model role', () => {
    const [entry] = buildGeminiContents([{ role: 'assistant', content: 'ok' }]);
    expect(entry.role).toBe('model');
  });
});
