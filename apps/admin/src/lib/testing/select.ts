import { fireEvent, screen, within } from '@testing-library/react';

/**
 * Choose an option from a `LabelledSelect`, the way a mouse does.
 *
 * Base UI's select does NOT respond to a plain `click` on either half of the
 * gesture, and every screen in the support module drives one - the queue's
 * two filters, the ticket's status and category, the composer's macro
 * picker, the macro library's category. A copy of this sequence in each test
 * file is a copy of two undocumented Base UI facts, and the day either
 * changes, some of those copies keep passing while doing nothing. One
 * helper, tested by every caller.
 *
 * `scope` narrows the search for the TRIGGER, for a screen that carries two
 * controls of the same name - the macro library has one category select on
 * its create form and one inside every row it is editing, and an unscoped
 * lookup would refuse them all as ambiguous. The popup itself is portalled
 * to the document, and only one select is ever open, so the option lookup
 * stays global.
 *
 * Test-only: nothing under `src/app` or `src/components` imports it.
 */
export async function chooseOption(
  label: string,
  option: string,
  scope?: HTMLElement,
): Promise<void> {
  const trigger = (scope === undefined ? screen : within(scope)).getByRole(
    'combobox',
    { name: label },
  );
  // Base UI opens this control on `mousedown`, not on `click`
  // (`useClick(..., { event: 'mousedown' })` in its `SelectRoot`).
  fireEvent.pointerDown(trigger, { pointerType: 'mouse' });
  fireEvent.mouseDown(trigger);
  const item = await screen.findByRole('option', { name: option });
  // It commits a mouse selection only when the press started on the item, so
  // the pointer-down half of the gesture is part of the test.
  fireEvent.pointerDown(item, { pointerType: 'mouse' });
  fireEvent.click(item);
}
