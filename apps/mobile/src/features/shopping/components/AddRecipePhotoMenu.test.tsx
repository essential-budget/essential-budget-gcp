/**
 * Add-photo menu (slice P.8c).
 *
 * The platform behaviour lives in the shared CaptureMenu and is proven by
 * ScanReceiptMenu's suite passing untouched. What is tested here is the option
 * set this menu declares, which is what makes it a photo menu rather than a
 * receipt one.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const capture = vi.hoisted(() => ({ options: [] as unknown[], title: '' }));

vi.mock('@/core/components/CaptureMenu', () => ({
  default: (props: {
    title: string;
    options: unknown[];
    dropzone: { onDropFiles: (f: File[]) => void; onPickFiles: () => void };
  }) => {
    capture.options = props.options;
    capture.title = props.title;
    return (
      <div data-testid="capture-menu">
        <button
          data-testid="drop"
          onClick={() => props.dropzone.onDropFiles([])}
        />
        <button data-testid="browse" onClick={props.dropzone.onPickFiles} />
      </div>
    );
  },
}));
vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({ isMobile: false }),
}));
vi.mock('@/features/receipts/hooks/useHasCamera', () => ({
  useHasCamera: () => true,
}));
// Capture the drop handler the component registers, so the test can invoke it
// exactly as a real drop would.
const drop = vi.hoisted(() => ({
  handler: null as ((f: File[]) => void) | null,
}));
vi.mock('@/features/receipts/hooks/useReceiptFileDrop', () => ({
  useReceiptFileDrop: (onFiles: (f: File[]) => void) => {
    drop.handler = onFiles;
    return { isDragging: false, dragProps: {} };
  },
}));

import AddRecipePhotoMenu from './AddRecipePhotoMenu';

type Option = { id: string; text: string; available?: boolean };

function renderMenu() {
  const props = {
    isOpen: true,
    onClose: vi.fn(),
    onTakePhoto: vi.fn(),
    onChooseLibrary: vi.fn(),
    onPickFiles: vi.fn(),
    onDropFiles: vi.fn(),
  };
  render(<AddRecipePhotoMenu {...props} />);
  return { props, options: capture.options as Option[] };
}

describe('the option set', () => {
  it('offers take, library and upload, and nothing receipt-specific', () => {
    const { options } = renderMenu();
    const ids = options.map((o) => o.id);
    expect(ids).toEqual(['take-photo', 'library', 'upload']);
    // No PDF and no long-receipt sweep: neither means anything for a recipe.
    expect(options.some((o) => /pdf/i.test(o.text))).toBe(false);
    expect(options.some((o) => /long/i.test(o.text))).toBe(false);
  });

  it('says PHOTOS, plural, because a recipe holds several', () => {
    const { options } = renderMenu();
    expect(capture.title).toBe('Add Photos');
    expect(options.find((o) => o.id === 'upload')?.text).toBe('Upload Photos');
  });

  it('renders through the shared capture menu', () => {
    renderMenu();
    expect(screen.getByTestId('capture-menu')).toBeTruthy();
  });
});

describe('a real drop', () => {
  it('forwards the files and closes the menu', () => {
    // The registered handler is what the drop hook calls, so this is the path a
    // genuine drag-and-drop takes, not just the dialog button.
    const { props } = renderMenu();
    const files = [new File(['x'], 'a.jpg', { type: 'image/jpeg' })];
    drop.handler?.(files);
    expect(props.onDropFiles).toHaveBeenCalledWith(files);
    expect(props.onClose).toHaveBeenCalled();
  });
});

describe('the drop zone', () => {
  it('forwards dropped files and the browse action', () => {
    const { props } = renderMenu();
    fireEvent.click(screen.getByTestId('drop'));
    expect(props.onDropFiles).toHaveBeenCalledWith([]);
    fireEvent.click(screen.getByTestId('browse'));
    expect(props.onPickFiles).toHaveBeenCalled();
  });
});
