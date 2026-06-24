/**
 * Unit tests: buildParseMessages (Plan 4 Milestone A) - the PDF document
 * branch, the distinct-pages (oversized-PDF fallback) branch, and the existing
 * single-image / overlapping-long-receipt branches. Pure prompt assembly.
 */

import { describe, it, expect } from 'bun:test';
import {
  buildParseMessages,
  buildPdfParseMessagesForEval,
} from '../receipt-parse.service';
import type { AIMessage } from '../../lib/ai-providers';

const systemOf = (messages: AIMessage[]): string =>
  messages.find((m) => m.role === 'system')?.content ?? '';
const usersOf = (messages: AIMessage[]): AIMessage[] =>
  messages.filter((m) => m.role === 'user');

describe('buildParseMessages - PDF document', () => {
  it('sends the PDF as a document part with no image parts', () => {
    const messages = buildParseMessages(false, {
      kind: 'pdf',
      pdfBase64: 'PDF',
    });
    const users = usersOf(messages);
    expect(users).toHaveLength(1);
    expect(users[0].fileBase64).toBe('PDF');
    expect(users[0].fileMimeType).toBe('application/pdf');
    expect(users[0].imageBase64).toBeUndefined();
    expect(systemOf(messages)).toContain('PDF document');
  });

  it('the golden-eval PDF seam reuses the production document prompt (plan 12.2)', () => {
    // buildPdfParseMessagesForEval must be byte-identical to the non-strict
    // production PDF path, so the golden suite measures what users get.
    const eval_ = buildPdfParseMessagesForEval('PDF');
    const prod = buildParseMessages(false, { kind: 'pdf', pdfBase64: 'PDF' });
    expect(eval_).toEqual(prod);
    const users = usersOf(eval_);
    expect(users).toHaveLength(1);
    expect(users[0].fileMimeType).toBe('application/pdf');
    expect(users[0].imageBase64).toBeUndefined();
  });
});

describe('buildParseMessages - reduction/credit classification (Plan 5 Phase 0)', () => {
  // Deduction accuracy depends on credits being classified before any
  // netting. The single discount rule is extended to name credits,
  // prorations, returns, store credit, and rebates so Gemini tags them
  // isDiscount (a mis-tag breaks line-sum reconciliation and lands the
  // receipt in review - the deterministic backstop).
  const REDUCTION_TERMS = [
    'discount',
    'coupon',
    'credit',
    'proration',
    'return',
    'rebate',
  ];

  it('names every reduction type and keeps the isDiscount/positive-magnitude contract', () => {
    const system = systemOf(
      buildParseMessages(false, { kind: 'image', imageBase64: 'IMG' }),
    );
    const lower = system.toLowerCase();
    for (const term of REDUCTION_TERMS) {
      expect(lower).toContain(term);
    }
    expect(system).toContain('isDiscount true');
    expect(system).toContain('positive magnitude');
  });

  it('applies the same reduction rule on the PDF document path', () => {
    const system = systemOf(
      buildParseMessages(false, { kind: 'pdf', pdfBase64: 'PDF' }),
    );
    const lower = system.toLowerCase();
    for (const term of REDUCTION_TERMS) {
      expect(lower).toContain(term);
    }
    expect(system).toContain('isDiscount true');
  });

  it('keeps the reduction rule in strict (retry) mode', () => {
    const system = systemOf(
      buildParseMessages(true, { kind: 'image', imageBase64: 'IMG' }),
    );
    const lower = system.toLowerCase();
    for (const term of REDUCTION_TERMS) {
      expect(lower).toContain(term);
    }
    expect(system).toContain('isDiscount true');
  });
});

describe('buildParseMessages - images', () => {
  it('single image: one user image message', () => {
    const messages = buildParseMessages(false, {
      kind: 'image',
      imageBase64: 'IMG',
    });
    const users = usersOf(messages);
    expect(users).toHaveLength(1);
    expect(users[0].imageBase64).toBe('IMG');
    expect(users[0].fileBase64).toBeUndefined();
  });

  it('overlapping long receipt: overlap-merge instruction and Photo labels', () => {
    const messages = buildParseMessages(false, {
      kind: 'image',
      imageBase64: 'A',
      additionalImagesBase64: ['B'],
    });
    expect(systemOf(messages)).toContain('OVERLAPPING');
    expect(usersOf(messages)[1].content).toContain('Photo 2');
  });

  it('distinct pages (oversized-PDF fallback): concatenate instruction and Page labels', () => {
    const messages = buildParseMessages(false, {
      kind: 'image',
      imageBase64: 'A',
      additionalImagesBase64: ['B'],
      distinctPages: true,
    });
    const system = systemOf(messages);
    expect(system).toContain('NON-overlapping pages');
    expect(system).not.toContain('OVERLAPPING photos');
    expect(usersOf(messages)[1].content).toContain('Page 2');
  });
});
