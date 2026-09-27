/**
 * Pins the Ionic internals DatePicker's R008 fix relies on (D-119, L8).
 *
 * DatePicker tells month/year browsing apart from a day tap by the
 * `month-year-picker-open` class on `ion-datetime`. That class is internal
 * and undocumented, and the reason browsing emits `ionChange` at all (the
 * wheel's change confirms immediately when there are no Done/Cancel buttons)
 * is Ionic behavior its maintainers could change (ionic-framework #27223).
 * jsdom cannot run the web component, so this test reads the copy of
 * `ion-datetime.js` that `@ionic/react` actually loads and fails when an Ionic
 * upgrade changes any of the facts below. If it fails, re-check the picker in
 * a browser (`e2e/tests/user-flows/date-picker.spec.ts`) before touching this
 * file; L8's documented fallback is Ionic's own Done/Cancel buttons
 * (`showDefaultButtons`), which is a product change for Weston to approve.
 *
 * Every lookup that finds nothing throws, so a moved or renamed anchor fails
 * this test instead of letting it pass while checking nothing.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, it, expect } from 'vitest';
import { MONTH_YEAR_PICKER_OPEN_CLASS } from './DatePicker';

const requireHere = createRequire(import.meta.url);
// Resolve `@ionic/core` from `@ionic/react`'s own location: that is the copy
// the app runs, even if another copy is installed elsewhere.
const requireFromIonicReact = createRequire(
  requireHere.resolve('@ionic/react/package.json'),
);
const datetimePath = requireFromIonicReact.resolve(
  '@ionic/core/components/ion-datetime.js',
);
const source = readFileSync(datetimePath, 'utf8');

/** The text of the `{ ... }` block that follows the first match of `anchor`. */
function blockAfter(anchor: RegExp): string {
  const match = anchor.exec(source);
  if (!match) {
    throw new Error(
      `ion-datetime.js no longer contains ${anchor}; re-check DatePicker (R008)`,
    );
  }
  const open = source.indexOf('{', match.index + match[0].length - 1);
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(open, i + 1);
    }
  }
  throw new Error(`unbalanced block after ${anchor} in ion-datetime.js`);
}

describe('Ionic ion-datetime internals DatePicker relies on (R008)', () => {
  it('reads the ion-datetime that @ionic/react loads', () => {
    expect(datetimePath).toMatch(
      /@ionic[\\/]core[\\/]components[\\/]ion-datetime\.js$/,
    );
    expect(source).toContain('ionChange');
  });

  it('sets month-year-picker-open on the host exactly while the calendar wheels are open', () => {
    const render = blockAfter(/\n {4}render\(\) \{/);
    expect(render).toMatch(
      /const monthYearPickerOpen = showMonthAndYear && !isMonthAndYearPresentation;/,
    );
    expect(render).toContain(
      `'${MONTH_YEAR_PICKER_OPEN_CLASS}': monthYearPickerOpen`,
    );
    // Only the calendar's own month/year toggle turns it on.
    expect(render).toMatch(
      /const isMonthAndYearPresentation = presentation === 'year' \|\| presentation === 'month' \|\| presentation === 'month-year';/,
    );
    expect(blockAfter(/this\.toggleMonthAndYearView = \(\) => \{/)).toMatch(
      /this\.showMonthAndYear = !this\.showMonthAndYear;/,
    );
  });

  it('emits ionChange on every month or year wheel change when there are no buttons', () => {
    // The month and year wheels set the active parts...
    for (const anchor of [
      /\n {4}renderMonthPickerColumn\(months\) \{/,
      /\n {4}renderYearPickerColumn\(years\) \{/,
    ]) {
      expect(blockAfter(anchor)).toMatch(
        /onIonChange: \(ev\) => \{[\s\S]*?this\.setActiveParts\(/,
      );
    }
    // ...which confirms unless buttons are shown...
    const setActiveParts = blockAfter(
      /this\.setActiveParts = \(parts, removeDate = false\) => \{/,
    );
    expect(setActiveParts).toMatch(
      /if \(hasSlottedButtons \|\| this\.showDefaultButtons\) \{\s*return;\s*\}\s*this\.confirm\(\);\s*\}$/,
    );
    // ...and confirm writes the value and emits ionChange from the host.
    const confirm = blockAfter(
      /\n {4}async confirm\(closeOverlay = false\) \{/,
    );
    expect(confirm).toMatch(
      /this\.setValue\(convertDataToISO\(activeParts\)\)/,
    );
    expect(blockAfter(/this\.setValue = \(value\) => \{/)).toMatch(
      /this\.value = value;\s*this\.ionChange\.emit\(\{ value \}\);/,
    );
  });

  it('keeps reset(startDate) re-reading the given value', () => {
    expect(blockAfter(/\n {4}async reset\(startDate\) \{/)).toMatch(
      /this\.processValue\(startDate\);/,
    );
  });
});
