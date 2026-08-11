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

describe('buildParseMessages - printed product code (D1)', () => {
  // The prompt used to say "drop UPC/PLU digits", which threw away the one
  // exact identifier printed on the line and left the model guessing a product
  // from a 10-character abbreviation. Every variant of the prompt (image, PDF,
  // strict retry) must now ask for the digits and forbid them in the name.
  const VARIANTS: Array<[string, Parameters<typeof buildParseMessages>]> = [
    ['single image', [false, { kind: 'image', imageBase64: 'IMG' }]],
    ['pdf document', [false, { kind: 'pdf', pdfBase64: 'PDF' }]],
    ['strict retry', [true, { kind: 'image', imageBase64: 'IMG' }]],
    [
      'long receipt',
      [
        false,
        { kind: 'image', imageBase64: 'A', additionalImagesBase64: ['B'] },
      ],
    ],
  ];

  for (const [label, args] of VARIANTS) {
    it(`asks for the code and keeps digits out of the name (${label})`, () => {
      const system = systemOf(buildParseMessages(...args));
      expect(system).toContain('upc is the product code printed on the line');
      expect(system).toContain('transcribed EXACTLY as printed');
      expect(system).toContain(
        'never invent, correct, complete or pad them, and set upc null',
      );
      expect(system).toContain(
        'Never let UPC/PLU digits, taxability codes, or prices into name',
      );
      // The instruction that caused the defect must be gone.
      expect(system).not.toContain('drop UPC/PLU digits');
    });
  }

  it('tells the model the code identifies the product, not the abbreviation', () => {
    const system = systemOf(
      buildParseMessages(false, { kind: 'image', imageBase64: 'IMG' }),
    );
    expect(system).toContain('Read the code BEFORE naming the line');
    expect(system).toContain('the printed abbreviation is only a hint');
  });
});

describe('buildParseMessages - per-line taxability (D-072)', () => {
  // The prompt used to define taxability as a fixed two-value code
  // ("T = taxable, F = not"). A Walmart line prints TWO independent marks -
  // a food/SNAP flag before the price and the real tax code (X/N/O) after it -
  // so the model read the food column and `is_taxable` recorded food
  // eligibility. The rule is now positional, and the code is INTERPRETED into a
  // boolean because no fixed enum can hold every register's notation.
  const VARIANTS: Array<[string, Parameters<typeof buildParseMessages>]> = [
    ['single image', [false, { kind: 'image', imageBase64: 'IMG' }]],
    ['pdf document', [false, { kind: 'pdf', pdfBase64: 'PDF' }]],
    ['strict retry', [true, { kind: 'image', imageBase64: 'IMG' }]],
    [
      'long receipt',
      [
        false,
        { kind: 'image', imageBase64: 'A', additionalImagesBase64: ['B'] },
      ],
    ],
  ];

  for (const [label, args] of VARIANTS) {
    it(`reads taxability from the code after the price, not the food flag (${label})`, () => {
      const system = systemOf(buildParseMessages(...args));
      expect(system).toContain(
        'decided from the tax code printed AFTER the line price',
      );
      expect(system).toContain('INTERPRET the code rather than transcribing');
      expect(system).toContain(
        'A mark printed BEFORE the price (commonly F) is a food / SNAP-eligibility flag, not a tax code',
      );
      expect(system).toContain(
        'Set isTaxable null when no code is printed after the price',
      );
      // The definition that caused the defect must be gone: a fixed pair of
      // letters cannot express X/N/O, and naming only T and F is what sent the
      // model to the F column.
      expect(system).not.toContain('T = taxable, F = not');
      expect(system).not.toContain('taxabilityCode');
    });
  }

  it('asks for the line exactly as printed, marks included', () => {
    // The deterministic contradiction check reads the tax code back out of
    // rawText, so a rawText with the marks stripped would silently disable it.
    const system = systemOf(
      buildParseMessages(false, { kind: 'image', imageBase64: 'IMG' }),
    );
    expect(system).toContain(
      'rawText is the line EXACTLY as printed, including any marks printed before or after the price',
    );
  });
});

describe('buildParseMessages - classification follows identity (D6, D-073)', () => {
  // The prompt used to carry ONE line about the category: "canonicalProduct
  // MUST be one of this taxonomy". Nothing said what to classify, so the model
  // classified the printed shorthand - "KG SLTD STX" (salted pretzel sticks)
  // was filed as `buns and rolls` from the letters "STX". That key is what the
  // community price rollups aggregate on, so the bucket is the one line field
  // whose error leaves the user's budget.
  const VARIANTS: Array<[string, Parameters<typeof buildParseMessages>]> = [
    ['single image', [false, { kind: 'image', imageBase64: 'IMG' }]],
    ['pdf document', [false, { kind: 'pdf', pdfBase64: 'PDF' }]],
    ['strict retry', [true, { kind: 'image', imageBase64: 'IMG' }]],
    [
      'long receipt',
      [
        false,
        { kind: 'image', imageBase64: 'A', additionalImagesBase64: ['B'] },
      ],
    ],
  ];

  for (const [label, args] of VARIANTS) {
    it(`classifies the resolved product, not the abbreviation (${label})`, () => {
      const system = systemOf(buildParseMessages(...args));
      expect(system).toContain(
        'canonicalProduct is the shopping category of the product you RESOLVED above',
      );
      expect(system).toContain(
        'never a category read off the printed abbreviation',
      );
      expect(system).toContain(
        'Set canonicalProduct null when you could not identify the line',
      );
      // The taxonomy itself is still handed over, so the field stays clamped to
      // the keys the rollups aggregate on.
      expect(system).toContain('It MUST be one of this taxonomy (or "other")');
      expect(system).toContain('pretzels');
      // The bare rule that carried the defect must be gone: it named the field
      // and the list, and said nothing about what to classify.
      expect(system).not.toContain(
        '- canonicalProduct MUST be one of this taxonomy',
      );
    });

    it(`fixes identity before it asks for a category (${label})`, () => {
      // The same ordering trick as `upc` before `name` (S1): structured output
      // is generated in key order, and the prompt is read in reading order, so
      // the three identity rules must PRECEDE the classification rule. If a
      // future edit moves the category rule up, the model is back to
      // classifying letters.
      const system = systemOf(buildParseMessages(...args));
      const at = (rule: string): number => {
        const index = system.indexOf(rule);
        expect(index).toBeGreaterThanOrEqual(0);
        return index;
      };
      expect(at('- upc is the product code')).toBeLessThan(at('- name is the'));
      expect(at('- name is the')).toBeLessThan(at('- brand is the maker'));
      expect(at('- brand is the maker')).toBeLessThan(
        at('- canonicalProduct is the shopping category'),
      );
    });

    it(`asks for a brand only where one is supported (${label})`, () => {
      const system = systemOf(buildParseMessages(...args));
      expect(system).toContain(
        'brand is the maker of the product you resolved',
      );
      expect(system).toContain(
        'set brand null when neither of them tells you who made the item',
      );
      expect(system).toContain('a guessed brand is worse than none');
    });
  }

  it('teaches the rule on a case no fixture measures', () => {
    // The worked example is deliberately NOT the golden fixture's own line
    // ("KG SLTD STX" -> pretzels). Putting the measured case in the prompt
    // would raise the number the suite reports without teaching the model
    // anything general, which is measuring the answer key rather than the
    // parser.
    const system = systemOf(
      buildParseMessages(false, { kind: 'image', imageBase64: 'IMG' }),
    );
    expect(system).toContain('CHKN NDL SP');
    expect(system).not.toContain('KG SLTD STX');
    expect(system).not.toContain('SLTD');
  });
});

describe('buildParseMessages - the count the register rang up (D7)', () => {
  // Two regressions in sequence, and this block now guards against both.
  //
  // First the prompt said NOTHING about quantity, so the model filled it from
  // the package: `GV PREM 6M` (a 2-roll pack, "six mega rolls worth") came
  // back as 6 units, a unit price three times too low in data that leaves the
  // budget. Then the rule written to stop that said quantity applied "only
  // when the line states it" and closed by asking for a null, and the model
  // resolved it toward null on EVERY single-item line: quantity accuracy fell
  // from 7/8 to 2/8 on the live measurement of 2026-08-10.
  //
  // The corrected D7 has three parts, and a test that checks only the pack
  // descriptor passes while the default silently collapses again.
  const VARIANTS: Array<[string, Parameters<typeof buildParseMessages>]> = [
    ['single image', [false, { kind: 'image', imageBase64: 'IMG' }]],
    ['pdf document', [false, { kind: 'pdf', pdfBase64: 'PDF' }]],
    ['strict retry', [true, { kind: 'image', imageBase64: 'IMG' }]],
    [
      'long receipt',
      [
        false,
        { kind: 'image', imageBase64: 'A', additionalImagesBase64: ['B'] },
      ],
    ],
  ];

  for (const [label, args] of VARIANTS) {
    it(`asks for the count the register rang up, defaulting to 1 (${label})`, () => {
      const system = systemOf(buildParseMessages(...args));
      expect(system).toContain(
        'quantity is HOW MANY THE REGISTER RANG UP on that line',
      );

      // 1. An unmarked line is 1. This is the clause whose absence caused the
      //    2/8 collapse, and it is stated as the DEFAULT rather than as an
      //    aside, because the aside is what the model resolved away from.
      expect(system).toContain('the DEFAULT is 1');
      expect(system).toContain(
        'a line that prints no count at all is quantity 1 with unit null',
      );

      // 2. A stated count is that count, in both printed forms.
      expect(system).toContain('"2 @ 3.97" is quantity 2');
      expect(system).toContain('"2.34 lb @ 0.58 /lb" is quantity 2.34');

      // 3. A pack descriptor is never a count: the three shapes from the
      //    receipt that opened the defect.
      expect(system).toContain(
        'A size or pack descriptor printed in the description is NOT a count',
      );
      expect(system).toContain('"6M" on a paper-towel pack');
      expect(system).toContain('"4X" is a pack claim');
      expect(system).toContain('"8OZ" describes the package');

      // The multi-buy offer, verified at three of six sampled chains. It is
      // the one shape where the wrong count is printed on the line, so the
      // prompt has to name it: the deterministic seam can only refuse a count
      // the line does not state, and this line states it.
      expect(system).toContain('"1 @ 2 FOR 3.00"');
      expect(system).toContain('the count is the number BEFORE the @');
    });

    it(`never reintroduces the framing that collapsed quantity (${label})`, () => {
      const system = systemOf(buildParseMessages(...args));
      // The exact wording of the regression. "Only when the line states it",
      // followed by a closing instruction to null, is what the model resolved
      // into a null on every single-item line.
      expect(system).not.toContain('only when the line states it');
      expect(system).not.toContain('leave quantity and unit null instead');
    });
  }

  it('states the cost of a guessed count, so the default has a reason', () => {
    const system = systemOf(
      buildParseMessages(false, { kind: 'image', imageBase64: 'IMG' }),
    );
    expect(system).toContain(
      'a guessed count becomes a unit price wrong by that factor',
    );
    // And what the default buys, which is the half the old wording lost: a
    // count of 1 is not a concession, it is what the receipt recorded.
    expect(system).toContain('Quantity 1 prices the package');
  });

  it('asks for quantity after it has asked what the product is', () => {
    // Same ordering discipline as the identity keys: the schema declares
    // quantity after canonicalProduct, and structured output follows key order.
    const system = systemOf(
      buildParseMessages(false, { kind: 'image', imageBase64: 'IMG' }),
    );
    expect(
      system.indexOf('- canonicalProduct is the shopping category'),
    ).toBeLessThan(system.indexOf('- quantity is HOW MANY'));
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
