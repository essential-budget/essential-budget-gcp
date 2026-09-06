/**
 * openFilePicker (support modal A2, Amendment A1 #6): the one `<input
 * type=file>` the receipt picker and the support screenshot picker share.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openFilePicker } from './openFilePicker';

/** The input the picker created, captured off `document.createElement`. */
function captureInput(): { input: () => HTMLInputElement } {
  let created: HTMLInputElement | null = null;
  const original = document.createElement.bind(document);
  vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
    const el = original(tag);
    if (tag === 'input') {
      created = el as HTMLInputElement;
      vi.spyOn(created, 'click').mockImplementation(() => {});
    }
    return el;
  });
  return {
    input: () => {
      if (!created) throw new Error('no input created');
      return created;
    },
  };
}

function withFiles(input: HTMLInputElement, files: File[]): void {
  Object.defineProperty(input, 'files', { value: files, configurable: true });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('openFilePicker', () => {
  it('creates a file input with the accept list and multi-select, clicks it, and resolves the chosen files', async () => {
    const { input } = captureInput();
    const pending = openFilePicker({
      accept: 'image/jpeg,image/png',
      multiple: true,
    });
    const el = input();
    expect(el.type).toBe('file');
    expect(el.accept).toBe('image/jpeg,image/png');
    expect(el.multiple).toBe(true);
    expect(el.click).toHaveBeenCalledTimes(1);

    const a = new File(['a'], 'a.png', { type: 'image/png' });
    const b = new File(['b'], 'b.jpg', { type: 'image/jpeg' });
    withFiles(el, [a, b]);
    el.onchange?.(new Event('change'));
    await expect(pending).resolves.toEqual([a, b]);
  });

  it('is single-select by default', async () => {
    const { input } = captureInput();
    const pending = openFilePicker({ accept: 'image/png' });
    const el = input();
    expect(el.multiple).toBe(false);
    withFiles(el, []);
    el.onchange?.(new Event('change'));
    await expect(pending).resolves.toEqual([]);
  });

  it('resolves to an empty list when the dialog is cancelled', async () => {
    const { input } = captureInput();
    const pending = openFilePicker({ accept: 'image/png', multiple: true });
    input().oncancel?.(new Event('cancel'));
    await expect(pending).resolves.toEqual([]);
  });

  it('resolves to an empty list when the change event carries no files', async () => {
    const { input } = captureInput();
    const pending = openFilePicker({ accept: 'image/png' });
    const el = input();
    Object.defineProperty(el, 'files', { value: null, configurable: true });
    el.onchange?.(new Event('change'));
    await expect(pending).resolves.toEqual([]);
  });
});
