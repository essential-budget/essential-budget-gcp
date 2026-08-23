/**
 * Self-test for eb/font-size-requires-unitless-line-height: a detector that
 * silently stops matching is worse than none, so this proves the rule fires,
 * stays quiet on the right blocks, honours the baseline, and is actually
 * wired by the committed `.stylelintrc.json`.
 *
 * Runs under `bun test` from the repo root (`bun run test:harness`).
 */
import { describe, expect, it } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import stylelint from 'stylelint';
import {
  baselineRoot,
  fileKeyFor,
  ruleName,
} from './font-size-requires-unitless-line-height.mjs';

const PLUGIN = path.resolve(
  import.meta.dir,
  'font-size-requires-unitless-line-height.mjs',
);
const FIXTURE = path.resolve(process.cwd(), 'apps/mobile/src/__fixture__.scss');
const FIXTURE_KEY = 'apps/mobile/src/__fixture__.scss';

async function lint(code: string, baseline?: string): Promise<string[]> {
  const { results } = await stylelint.lint({
    code,
    codeFilename: FIXTURE,
    config: {
      customSyntax: 'postcss-scss',
      plugins: [PLUGIN],
      rules: { [ruleName]: baseline ? [true, { baseline }] : true },
    },
  });
  return results[0].warnings.map((w) => w.text);
}

function tempBaseline(contents: Record<string, string[]>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stylelint-baseline-'));
  const file = path.join(dir, 'baseline.json');
  fs.writeFileSync(file, JSON.stringify(contents));
  return file;
}

describe(ruleName, () => {
  it('fires on a block that sets font-size and no line-height', async () => {
    const out = await lint('.note { font-size: 0.8rem; color: red; }');
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('".note" sets font-size without a line-height');
  });

  it('is quiet when the block sets a unitless line-height', async () => {
    for (const lh of [
      '1.4',
      '1',
      '.9',
      'normal',
      'inherit',
      'var(--lh)',
      '$leading',
      'math.div(18, 12)',
      'calc(1 + 0.2)',
    ]) {
      expect(
        await lint(`.note { font-size: 0.8rem; line-height: ${lh}; }`),
      ).toEqual([]);
    }
  });

  it('fires when the line-height carries a unit', async () => {
    for (const lh of ['18px', '1.2rem', '120%', '1em']) {
      const out = await lint(
        `.note { font-size: 0.8rem; line-height: ${lh}; }`,
      );
      expect(out).toHaveLength(1);
      expect(out[0]).toContain(`line-height "${lh}"`);
    }
  });

  it('reads the font shorthand: its /line-height part counts, under the same test', async () => {
    expect(await lint('.a { font: 12px/1.4 sans-serif; }')).toEqual([]);
    expect(await lint('.a { font: 12px sans-serif; }')).toHaveLength(1);
    expect(await lint('.a { font: 12px/18px sans-serif; }')).toHaveLength(1);
  });

  it('does not let a nested block satisfy its parent, and names nested blocks by their chain', async () => {
    const out = await lint(
      '.a { font-size: 12px; &:hover { line-height: 1; } }',
    );
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('".a" sets font-size');

    const nested = await lint(
      '.a { .b { font-size: 12px; } @media (max-width: 600px) { font-size: 11px; } }',
    );
    expect(nested).toHaveLength(2);
    expect(nested[0]).toContain('".a .b" sets font-size');
    expect(nested[1]).toContain(
      '".a @media (max-width: 600px)" sets font-size',
    );
  });

  it('skips blocks listed in the baseline for that file, and only those', async () => {
    const baseline = tempBaseline({ [FIXTURE_KEY]: ['.old'] });
    expect(await lint('.old { font-size: 12px; }', baseline)).toEqual([]);
    const out = await lint(
      '.old { font-size: 12px; } .new { font-size: 12px; }',
      baseline,
    );
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('".new"');
  });

  it('treats Sass it cannot evaluate as unitless: interpolation and arithmetic', async () => {
    for (const lh of ['#{$x}', '$x * 1.1', '1.2 * $x', 'map.get($m, lh)']) {
      expect(
        await lint(`.note { font-size: 0.8rem; line-height: ${lh}; }`),
      ).toEqual([]);
    }
  });

  it('reads a shorthand leading with parentheses, and keywords that set the leading with the size', async () => {
    expect(await lint('.a { font: 12px/var(--lh, 1.2) sans-serif; }')).toEqual(
      [],
    );
    expect(await lint('.a { font: 12px/var(--lh, 18px) sans-serif; }')).toEqual(
      [],
    );
    expect(await lint('.a { font: 12px / 1.4 sans-serif; }')).toEqual([]);
    expect(await lint('.a { font: inherit; }')).toEqual([]);
    expect(await lint('.a { font: menu; }')).toEqual([]);
    expect(await lint('.a { font: $body-font; }')).toEqual([]);
    expect(
      await lint('.a { font: italic 12px/18px sans-serif; }'),
    ).toHaveLength(1);
  });

  it('is quiet when the nearest enclosing block declares a unitless leading, not a unit one', async () => {
    expect(
      await lint('.a { line-height: 1.4; &:hover { font-size: 12px; } }'),
    ).toEqual([]);
    expect(
      await lint(
        '.a { line-height: 1.4; @media (max-width: 600px) { font-size: 11px; } }',
      ),
    ).toEqual([]);
    expect(
      await lint('.a { line-height: 1.4; .b { font-size: 12px; } }'),
    ).toEqual([]);
    const px = await lint(
      '.a { line-height: 18px; &:hover { font-size: 12px; } }',
    );
    expect(px).toHaveLength(1);
    expect(px[0]).toContain(
      '".a &:hover" sets font-size without a line-height',
    );
    // The nearest declaration decides: px closer than a unitless one further up.
    expect(
      await lint(
        '.a { line-height: 1.4; .b { line-height: 18px; .c { font-size: 12px; } } }',
      ),
    ).toHaveLength(1);
  });

  it('skips sizes that set nothing new, and keyframe steps', async () => {
    expect(await lint('.a { font-size: 0; }')).toEqual([]);
    expect(await lint('.a { font-size: inherit !important; }')).toEqual([]);
    expect(
      await lint(
        '@keyframes grow { from { font-size: 10px; } to { font-size: 12px; } }',
      ),
    ).toEqual([]);
  });

  it('counts a Sass nested-property block as font-size on its parent', async () => {
    const out = await lint('.a { font: { size: 12px; family: serif; } }');
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('".a" sets font-size');
    expect(
      await lint('.a { line-height: 1.4; font: { size: 12px; } }'),
    ).toEqual([]);
  });

  it('resolves the baseline from the linted file upward, so a subdirectory run agrees with the root', () => {
    expect(baselineRoot(FIXTURE, '.stylelint-baseline.json')).toBe(
      process.cwd(),
    );
    expect(fileKeyFor(FIXTURE, '.stylelint-baseline.json')).toBe(FIXTURE_KEY);
    // An absolute baseline (the temp one these tests write) keeps the working directory.
    expect(fileKeyFor(FIXTURE, '/tmp/anywhere/baseline.json')).toBe(
      FIXTURE_KEY,
    );
  });

  it('does not let a sibling or at-root hop inherit the parent leading', async () => {
    for (const child of ['& + .b', '~ .b', '& ~ .b']) {
      expect(
        await lint(`.a { line-height: 1.4; ${child} { font-size: 12px; } }`),
      ).toHaveLength(1);
    }
    expect(
      await lint('.a { line-height: 1.4; @at-root .b { font-size: 12px; } }'),
    ).toHaveLength(1);
    // A sibling block with its own unitless leading still covers its children.
    expect(
      await lint(
        '.a { line-height: 18px; & + .b { line-height: 1.2; .c { font-size: 12px; } } }',
      ),
    ).toEqual([]);
  });

  it('reads the shorthand past quoted families and treats a function shorthand as not knowable', async () => {
    const quoted = await lint('.a { font: 12px "Foo/Bar", serif; }');
    expect(quoted).toHaveLength(1);
    expect(quoted[0]).toContain('without a line-height');
    expect(await lint('.a { font: var(--body-font); }')).toEqual([]);
  });

  it('counts bare-number arithmetic and scientific notation as unitless, and any zero size as no size', async () => {
    for (const lh of ['1.2 * 2', '(1 + 0.4)', '1.2e1']) {
      expect(await lint(`.a { font-size: 12px; line-height: ${lh}; }`)).toEqual(
        [],
      );
    }
    expect(await lint('.a { font-size: 0px; }')).toEqual([]);
    expect(await lint('.a { font-size: 0%; }')).toEqual([]);
  });

  it('checks a block that sets font: inherit and then its own font-size like any sized block', async () => {
    expect(await lint('.a { font: inherit; font-size: 0.9rem; }')).toHaveLength(
      1,
    );
    expect(
      await lint('.a { font: inherit; font-size: 0.9rem; line-height: 1.4; }'),
    ).toEqual([]);
    expect(
      await lint(
        '.p { line-height: 1.4; .a { font: inherit; font-size: 0.9rem; } }',
      ),
    ).toEqual([]);
    // The shorthand AFTER a font-size resets the leading with the size.
    expect(
      await lint('.a { font-size: 0.9rem; font: 12px/1.4 serif; }'),
    ).toEqual([]);
  });

  it('is wired by the committed .stylelintrc.json', async () => {
    const { results } = await stylelint.lint({
      code: '.brand-new-block-for-the-self-test { font-size: 12px; }',
      codeFilename: FIXTURE,
      configFile: path.resolve(process.cwd(), '.stylelintrc.json'),
    });
    const ours = results[0].warnings.filter((w) => w.rule === ruleName);
    expect(ours).toHaveLength(1);
  });
});
