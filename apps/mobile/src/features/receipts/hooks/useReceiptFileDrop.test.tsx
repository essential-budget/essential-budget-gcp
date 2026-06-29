import { describe, it, expect, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useReceiptFileDrop } from './useReceiptFileDrop';

/** A minimal stand-in for a React.DragEvent carrying the given files/types. */
function drag(files: File[] = [], types = ['Files']) {
  return {
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
    dataTransfer: { types, files, dropEffect: '' },
  } as unknown as React.DragEvent;
}

describe('useReceiptFileDrop', () => {
  it('returns no drag props when disabled (touch devices)', () => {
    const { result } = renderHook(() => useReceiptFileDrop(vi.fn(), true));
    expect(result.current.dragProps).toBeUndefined();
    expect(result.current.isDragging).toBe(false);
  });

  it('marks dragging while a file drag is over the target', () => {
    const { result } = renderHook(() => useReceiptFileDrop(vi.fn()));
    act(() => result.current.dragProps!.onDragEnter(drag()));
    expect(result.current.isDragging).toBe(true);
  });

  it('hands dropped files to the callback and clears the dragging state', () => {
    const onFiles = vi.fn();
    const file = new File(['x'], 'r.jpg', { type: 'image/jpeg' });
    const { result } = renderHook(() => useReceiptFileDrop(onFiles));
    act(() => result.current.dragProps!.onDragEnter(drag([file])));
    act(() => result.current.dragProps!.onDrop(drag([file])));
    expect(onFiles).toHaveBeenCalledTimes(1);
    expect(onFiles).toHaveBeenCalledWith([file]);
    expect(result.current.isDragging).toBe(false);
  });

  it('stops the drop from propagating to an ancestor drop zone (no double upload)', () => {
    const onFiles = vi.fn();
    const file = new File(['x'], 'r.jpg', { type: 'image/jpeg' });
    const { result } = renderHook(() => useReceiptFileDrop(onFiles));
    const event = drag([file]);
    act(() => result.current.dragProps!.onDrop(event));
    expect(event.stopPropagation).toHaveBeenCalled();
  });

  it('ignores drags that carry no files', () => {
    const onFiles = vi.fn();
    const { result } = renderHook(() => useReceiptFileDrop(onFiles));
    act(() => result.current.dragProps!.onDragEnter(drag([], ['text/plain'])));
    expect(result.current.isDragging).toBe(false);
    act(() => result.current.dragProps!.onDrop(drag([], ['text/plain'])));
    expect(onFiles).not.toHaveBeenCalled();
  });

  it('stays in the dragging state until every nested drag has left', () => {
    const { result } = renderHook(() => useReceiptFileDrop(vi.fn()));
    act(() => result.current.dragProps!.onDragEnter(drag())); // enter page
    act(() => result.current.dragProps!.onDragEnter(drag())); // enter a child
    act(() => result.current.dragProps!.onDragLeave(drag())); // leave the child
    expect(result.current.isDragging).toBe(true);
    act(() => result.current.dragProps!.onDragLeave(drag())); // leave the page
    expect(result.current.isDragging).toBe(false);
  });
});
