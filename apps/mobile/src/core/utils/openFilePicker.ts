/**
 * The `<input type="file">` dance, once (support modal A2, Amendment A1 #6).
 *
 * A hidden input is created, clicked, and resolved on its `change`; a
 * cancelled dialog fires `cancel` and resolves to an empty list, so a caller
 * never waits on a picker the user closed. Every feature that lets the user
 * choose files (the receipt picker, the support screenshot picker) goes
 * through here rather than owning its own input, so the accept list and the
 * multi-select flag are the only things a caller decides.
 */
export interface OpenFilePickerOptions {
  /** The input's `accept` attribute, e.g. `image/jpeg,image/png`. */
  accept: string;
  /** Allow more than one file (default false). */
  multiple?: boolean;
}

export function openFilePicker({
  accept,
  multiple = false,
}: OpenFilePickerOptions): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = multiple;
    input.onchange = () => resolve([...(input.files ?? [])]);
    // Cancel produces no change event; resolve empty when the dialog closes.
    input.oncancel = () => resolve([]);
    input.click();
  });
}
