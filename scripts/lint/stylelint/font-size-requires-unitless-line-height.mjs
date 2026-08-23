/**
 * stylelint rule: eb/font-size-requires-unitless-line-height
 *
 * A block that sets `font-size` must also set `line-height`, and that value
 * must be unitless. Shrinking a font size without the leading following it is
 * how the Welcome sheet's caption ended up with one pixel between its lines
 * (screenshot audit P0-10, 2026-08-21): a fixed px `line-height` inherited
 * from larger text does not scale down. A unitless ratio does.
 *
 * Counted as unitless: a bare number (1, 1.4, .9), the keywords normal,
 * inherit, initial, unset and revert, and anything whose value cannot be
 * known statically (a custom property, a Sass variable or interpolation, a
 * function such as calc() or math.div()). The `font` shorthand counts as
 * setting the size; its `/line-height` part satisfies the rule under the same
 * test, and `font: inherit` or a system font keyword (menu, caption, ...) set
 * the leading with the size and are quiet. A block whose nearest enclosing
 * block declares a unitless `line-height` inherits the ratio and is quiet; a
 * px value there is exactly the inherited leading this rule exists to stop.
 * `font-size: 0` and the global keywords set no new size and are quiet.
 * Animation steps inside `@keyframes` are not prose and are skipped. Sass
 * nested properties (`font: { size: 12px; }`) count as `font-size`.
 *
 * Existing violations live in `.stylelint-baseline.json` (keyed by file and
 * block chain) so the rule errors only on new ones. Regenerate the baseline
 * with `bun run lint:styles:baseline`; shrink it whenever a sweep fixes a
 * block. The baseline path is resolved from the linted file upward (the
 * nearest ancestor directory that holds it), so an editor running stylelint
 * from a subdirectory agrees with the root `bun run lint:styles`.
 *
 * Known limits: two sibling blocks with the same selector chain in one file
 * share a baseline key; inline `style={{ fontSize }}` in TSX is outside
 * stylelint altogether; a parent's `line-height` declared inside its own
 * nested at-rule is not consulted for its children (own declarations only);
 * a function value (`calc()`, `var()`) counts as not knowable even when its
 * argument carries a unit. A block that sets `font: inherit` and then its own
 * `font-size` has set a new size under an inherited leading, and is checked
 * like any other block that sets a size. Self-test: font-size-requires-unitless-line-height.test.ts
 * (bun test, run by `bun run test:harness`).
 */
import fs from 'node:fs';
import path from 'node:path';
import stylelint from 'stylelint';

const {
  createPlugin,
  utils: { report, ruleMessages, validateOptions },
} = stylelint;

export const ruleName = 'eb/font-size-requires-unitless-line-height';

export const messages = ruleMessages(ruleName, {
  missing: (block) =>
    `"${block}" sets font-size without a line-height; add a unitless line-height (for example 1.4) to the same block`,
  unit: (block, value) =>
    `"${block}" sets font-size with line-height "${value}"; use a unitless value so the leading scales with the size`,
});

const meta = {
  url: 'https://github.com/eb-app/my-eb-app/blob/main/scripts/lint/stylelint/font-size-requires-unitless-line-height.mjs',
};

const GLOBAL_KEYWORDS = /^(inherit|initial|unset|revert|revert-layer)$/i;
/** System font keywords take size and leading from the platform together. */
const SYSTEM_FONTS =
  /^(caption|icon|menu|message-box|small-caption|status-bar)$/i;
/** A Sass variable or interpolation anywhere in the value: not knowable statically. */
const SASS_DYNAMIC = /\$[\w-]|#\{/;

function stripImportant(value) {
  return value
    .trim()
    .replace(/\s*!important$/i, '')
    .trim();
}

export function isUnitless(value) {
  const v = stripImportant(value);
  if (v === '') return false;
  if (/^normal$/i.test(v) || GLOBAL_KEYWORDS.test(v)) return true;
  if (/^\d*\.?\d+(?:e[+-]?\d+)?$/i.test(v)) return true; // bare number, 1.2e1 too
  if (/^[\d.\s()*/+-]+$/.test(v) && /\d/.test(v)) return true; // Sass arithmetic over bare numbers: 1.2 * 2
  if (SASS_DYNAMIC.test(v)) return true;
  if (/^[\w.-]+\(.*\)$/.test(v)) return true; // var(), calc(), math.div(), env(), ...
  return false;
}

/** Index of `ch` outside any parentheses and quoted strings, or -1. */
function topLevelIndexOf(s, ch) {
  let depth = 0;
  let quote = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) {
      if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'") quote = c;
    else if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (c === ch && depth === 0) return i;
  }
  return -1;
}

/**
 * The leading a `font` shorthand carries: the token after its top-level `/`,
 * read with balanced parentheses so `12px/var(--lh, 1.2) sans` yields
 * `var(--lh, 1.2)`. A global or system keyword, or Sass in the value, sets
 * the leading with the size and counts as unitless. Null when there is none.
 */
export function shorthandLineHeight(value) {
  const v = stripImportant(value);
  if (GLOBAL_KEYWORDS.test(v) || SYSTEM_FONTS.test(v) || SASS_DYNAMIC.test(v))
    return 'inherit';
  if (/^[\w.-]+\(.*\)$/.test(v)) return 'inherit'; // font: var(--body-font): not knowable
  const slash = topLevelIndexOf(v, '/');
  if (slash < 0) return null;
  let i = slash + 1;
  while (i < v.length && /\s/.test(v[i])) i++;
  const start = i;
  let depth = 0;
  for (; i < v.length; i++) {
    const c = v[i];
    if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (/\s/.test(c) && depth === 0) break;
  }
  return v.slice(start, i) || null;
}

/**
 * A block's stable identity: the chain of enclosing selectors and at-rules,
 * outermost first. Line numbers shift; this does not.
 */
export function blockKey(container) {
  const parts = [];
  for (let node = container; node && node.type !== 'root'; node = node.parent) {
    if (node.type === 'rule')
      parts.unshift(node.selector.replace(/\s+/g, ' ').trim());
    else if (node.type === 'atrule')
      parts.unshift(`@${node.name} ${node.params}`.trim());
  }
  return parts.join(' ');
}

const NESTED_FONT = /^font\s*:$/i;

/** The block's own declarations, with a Sass nested-property block
 * (`font: { size: 12px; }`) folded in as `font-size`, `font-family`, ... */
function ownDeclarations(container) {
  const decls = [];
  for (const n of container.nodes ?? []) {
    if (n.type === 'decl') {
      decls.push({ prop: n.prop.toLowerCase(), value: n.value, node: n });
    } else if (n.type === 'rule' && NESTED_FONT.test(n.selector)) {
      for (const d of n.nodes ?? []) {
        if (d.type === 'decl')
          decls.push({
            prop: `font-${d.prop.toLowerCase()}`,
            value: d.value,
            node: d,
          });
      }
    }
  }
  return decls;
}

function insideKeyframes(container) {
  for (let node = container; node && node.type !== 'root'; node = node.parent) {
    if (node.type === 'atrule' && /keyframes$/i.test(node.name)) return true;
  }
  return false;
}

/** A nested block that styles a SIBLING of its parent (`& + .b`, `~ .b`) or
 * is hoisted (`@at-root`) inherits nothing from that parent. */
function breaksInheritance(node) {
  if (node.type === 'atrule') return /^at-root$/i.test(node.name);
  if (node.type === 'rule') return /^(&\s*)?[+~]/.test(node.selector.trim());
  return false;
}

/**
 * The nearest enclosing block that declares `line-height` decides what this
 * block inherits: a unitless ratio scales with the new size (quiet); a unit
 * value is the inherited leading the rule exists to stop (the block must set
 * its own). No declaration anywhere above, or a sibling/at-root hop on the
 * way up: the block must set its own.
 */
function inheritsUnitlessLineHeight(container) {
  for (let node = container; node && node.type !== 'root'; node = node.parent) {
    if (node.type !== 'rule' && node.type !== 'atrule') continue;
    if (node !== container) {
      const lh = ownDeclarations(node).find((d) => d.prop === 'line-height');
      if (lh) return isUnitless(lh.value);
    }
    if (breaksInheritance(node)) return false;
  }
  return false;
}

/** `font-size: 0` (any unit) hides text; the global keywords set no new size. */
const SIZE_EXEMPT = /^(0[a-z%]*|inherit|initial|unset|revert|revert-layer)$/i;

// ---- baseline -------------------------------------------------------------

/**
 * The directory the baseline path is relative to: the nearest ancestor of the
 * linted file that contains it (an absolute baseline path, as the self-test
 * passes, keeps the working directory). Falls back to the working directory.
 */
export function baselineRoot(file, baselinePath) {
  if (!baselinePath || path.isAbsolute(baselinePath) || !file)
    return process.cwd();
  let dir = path.dirname(path.resolve(file));
  for (;;) {
    if (fs.existsSync(path.join(dir, baselinePath))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return process.cwd();
}

/** The baseline key for a file: its path relative to the baseline root, with
 * forward slashes. */
export function fileKeyFor(file, baselinePath) {
  if (!file) return '<stdin>';
  return path
    .relative(baselineRoot(file, baselinePath), path.resolve(file))
    .split(path.sep)
    .join('/');
}

const baselineCache = new Map(); // abs path -> { mtimeMs, data }

function loadBaseline(abs) {
  if (!fs.existsSync(abs)) return {};
  const { mtimeMs } = fs.statSync(abs);
  const cached = baselineCache.get(abs);
  if (cached && cached.mtimeMs === mtimeMs) return cached.data;
  const data = JSON.parse(fs.readFileSync(abs, 'utf8'));
  baselineCache.set(abs, { mtimeMs, data });
  return data;
}

/** Exposed for the self-test. */
export function clearBaselineCache() {
  baselineCache.clear();
}

// ---- the rule -------------------------------------------------------------

const ruleFunction = (primary, secondaryOptions) => (root, result) => {
  const valid = validateOptions(
    result,
    ruleName,
    { actual: primary, possible: [true] },
    {
      actual: secondaryOptions,
      possible: { baseline: [(v) => typeof v === 'string'] },
      optional: true,
    },
  );
  if (!valid) return;

  const file = root.source?.input.file;
  const baselinePath = secondaryOptions?.baseline;
  const baseline = baselinePath
    ? loadBaseline(path.resolve(baselineRoot(file, baselinePath), baselinePath))
    : {};
  const baselined = new Set(baseline[fileKeyFor(file, baselinePath)] ?? []);

  root.walk((container) => {
    if (container.type !== 'rule' && container.type !== 'atrule') return;
    if (container.type === 'rule' && NESTED_FONT.test(container.selector))
      return; // folded into its parent
    if (insideKeyframes(container)) return;

    const own = ownDeclarations(container);
    const sizeDecl = own.find((d) => d.prop === 'font-size');
    const fontDecl = own.find((d) => d.prop === 'font');
    if (!sizeDecl && !fontDecl) return;
    if (
      sizeDecl &&
      !fontDecl &&
      SIZE_EXEMPT.test(stripImportant(sizeDecl.value))
    )
      return;

    const lineHeightDecl = own.find((d) => d.prop === 'line-height');
    let value = lineHeightDecl ? lineHeightDecl.value : null;
    // The shorthand's leading counts unless a later `font-size` sets a new
    // size under it (`font: inherit; font-size: 0.9rem;` inherits the
    // parent's leading, px or not).
    const sizeAfterShorthand =
      sizeDecl && fontDecl && own.indexOf(sizeDecl) > own.indexOf(fontDecl);
    if (value === null && fontDecl && !sizeAfterShorthand)
      value = shorthandLineHeight(fontDecl.value);
    if (value === null && inheritsUnitlessLineHeight(container)) return;

    const key = blockKey(container);
    let message = null;
    if (value === null) message = messages.missing(key);
    else if (!isUnitless(value)) message = messages.unit(key, value);
    if (!message || baselined.has(key)) return;

    report({ message, node: (sizeDecl ?? fontDecl).node, result, ruleName });
  });
};

ruleFunction.ruleName = ruleName;
ruleFunction.messages = messages;
ruleFunction.meta = meta;

export default createPlugin(ruleName, ruleFunction);
