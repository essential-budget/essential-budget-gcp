/**
 * The Support & Feedback stylesheets (R016, bug batch L12).
 *
 * WHY A STYLESHEET TEST. The report was about what the screens look like:
 * the user's bubble painted `--ion-color-primary-tint` under
 * `--ion-color-primary-contrast` (unreadable in the dark palette), and the
 * form's notes and captions were fixed at 0.75rem to 0.85rem, below every
 * other secondary line in the app. jsdom computes neither colour nor layout,
 * so this pins the facts CI can check from the compiled CSS;
 * `e2e/tests/user-flows/support-surfaces.spec.ts` measures the rendered
 * contrast and font growth, but e2e runs only locally.
 *
 * Each sheet is compiled with the real Sass compiler (the one Vite uses), so
 * nesting resolves exactly as it ships. Every rule a check depends on is
 * looked up by its full selector and must exist: a rename fails here rather
 * than passing on zero matches.
 */
import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { compile } from 'sass';

interface CssRule {
  selector: string;
  declarations: string[];
}

/** Innermost `selector { declarations }` blocks, including ones inside @media. */
function parseRules(source: string): CssRule[] {
  const rules: CssRule[] = [];
  for (const match of source.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    rules.push({
      selector: match[1].replace(/\s+/g, ' ').trim(),
      declarations: match[2]
        .split(';')
        .map((d) => d.replace(/\s+/g, ' ').trim())
        .filter(Boolean),
    });
  }
  return rules;
}

const SHEETS = [
  'components/MessageBubble.scss',
  'components/AttachmentImage.scss',
  'pages/SupportPage.scss',
  'pages/SupportTicketPage.scss',
  'SupportTicketModal.scss',
  'SupportAttachmentPicker.scss',
] as const;

const compiled = Object.fromEntries(
  SHEETS.map((sheet) => [
    sheet,
    parseRules(compile(join(__dirname, sheet), { style: 'expanded' }).css),
  ]),
) as Record<(typeof SHEETS)[number], CssRule[]>;

/** Declarations of the rule with exactly this selector; fails if none. */
function declarationsFor(
  sheet: (typeof SHEETS)[number],
  selector: string,
): string[] {
  const found = compiled[sheet].filter((r) => r.selector === selector);
  expect(found.length, `no rule for "${selector}" in ${sheet}`).toBeGreaterThan(
    0,
  );
  return found.flatMap((r) => r.declarations);
}

/** Every `font-size` value in a sheet, with the selector that sets it. */
function fontSizes(sheet: (typeof SHEETS)[number]) {
  return compiled[sheet].flatMap((rule) =>
    rule.declarations
      .filter((d) => d.startsWith('font-size:'))
      .map((d) => ({
        selector: rule.selector,
        value: d.slice('font-size:'.length).trim(),
      })),
  );
}

/** The smallest secondary text the app uses (IonNote's own size). */
const MIN_REM = 0.875;

describe('support stylesheets', () => {
  it('parses every sheet into rules', () => {
    for (const sheet of SHEETS) {
      expect(compiled[sheet].length, sheet).toBeGreaterThan(0);
    }
  });

  it.each(SHEETS)('%s sizes all text in rem, never below 0.875rem', (sheet) => {
    for (const { selector, value } of fontSizes(sheet)) {
      const rem = /^([\d.]+)rem$/.exec(value);
      expect(rem, `${sheet} ${selector}: ${value} is not rem`).not.toBeNull();
      expect(
        Number(rem![1]),
        `${sheet} ${selector}: ${value}`,
      ).toBeGreaterThanOrEqual(MIN_REM);
    }
  });

  it('sizes the message body, the bubble header and the notes it checks', () => {
    // Guards the loop above against passing on sheets that set no size.
    expect(
      declarationsFor(
        'components/MessageBubble.scss',
        '.support-message__body',
      ),
    ).toContain('font-size: 1rem');
    expect(
      declarationsFor(
        'components/MessageBubble.scss',
        '.support-message__header',
      ),
    ).toContain('font-size: 0.875rem');
    expect(
      declarationsFor('SupportTicketModal.scss', '.support-ticket-modal__note'),
    ).toContain('font-size: 0.875rem');
    expect(
      declarationsFor(
        'components/AttachmentImage.scss',
        '.support-attachment-image__failed',
      ),
    ).toContain('font-size: 0.875rem');
  });
});

describe('message bubbles read on a text surface (R016)', () => {
  const bubble = 'components/MessageBubble.scss';
  const everything = () =>
    compiled[bubble].flatMap((r) => r.declarations).join('\n');

  it('never pairs the primary tint with the primary contrast colour', () => {
    expect(everything()).not.toMatch(/--ion-color-primary-tint/);
    expect(everything()).not.toMatch(/--ion-color-primary-contrast/);
  });

  it('paints both bubbles with surfaces the theme contrast pass covers', () => {
    // `generateIonicColorOverrides` enforces text and medium at AA against
    // the background, the item surface and the alt surface (--ion-color-light).
    expect(declarationsFor(bubble, '.support-message')).toEqual(
      expect.arrayContaining([
        'background: var(--ion-color-light)',
        'color: var(--ion-text-color)',
      ]),
    );
    const user = declarationsFor(bubble, '.support-message.is-user');
    expect(user).toContain(
      'background: var(--ion-item-background, var(--ion-color-light))',
    );
    // The two authors differ by position and an accent edge, not by a fill
    // behind the words.
    expect(user).toContain('align-self: flex-end');
    expect(user.some((d) => d.startsWith('border-inline-end:'))).toBe(true);
    const staff = declarationsFor(bubble, '.support-message.is-staff');
    expect(staff).toContain('align-self: flex-start');
    expect(staff.some((d) => d.startsWith('border-inline-start:'))).toBe(true);
  });

  it('uses the text tokens for the words and medium for the time', () => {
    expect(declarationsFor(bubble, '.support-message__body')).toContain(
      'color: var(--ion-text-color)',
    );
    expect(declarationsFor(bubble, '.support-message__author')).toContain(
      'color: var(--ion-text-color)',
    );
    expect(declarationsFor(bubble, '.support-message__time')).toContain(
      'color: var(--ion-color-medium)',
    );
    // Opacity would push the medium token back under AA.
    expect(
      declarationsFor(bubble, '.support-message__time').join(),
    ).not.toMatch(/opacity/);
  });
});

describe('the thread page has no separator rule (R016)', () => {
  it('draws no border above the reply', () => {
    const all = compiled['pages/SupportTicketPage.scss']
      .flatMap((r) => r.declarations)
      .join('\n');
    expect(all).not.toMatch(/border-top/);
    expect(
      declarationsFor(
        'pages/SupportTicketPage.scss',
        '.support-thread__subject',
      ),
    ).toContain('overflow-wrap: anywhere');
  });
});
