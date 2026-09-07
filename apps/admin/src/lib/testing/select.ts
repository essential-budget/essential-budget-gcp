import { fireEvent, screen } from '@testing-library/react';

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
 * Test-only: nothing under `src/app` or `src/components` imports it.
 */
export async function chooseOption(
  label: string,
  option: string,
): Promise<void> {
  const trigger = screen.getByRole('combobox', { name: label });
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
