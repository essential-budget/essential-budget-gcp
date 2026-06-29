/**
 * File drag-and-drop for desktop receipt capture: tracks a "dragging" state for
 * the drop affordance and hands the dropped files to `onFiles`. A depth counter
 * keeps the state stable while the cursor crosses child elements (a plain
 * dragleave fires on every child boundary and would flicker the overlay).
 *
 * Only file drags are handled - text or element drags are ignored so dragging
 * inside the page never lights up the drop target. Returns undefined `dragProps`
 * when disabled (touch devices never fire drag events) so callers can spread
 * them unconditionally.
 *
 * Each handler stops propagation so a drop zone nested inside another (the
 * capture dialog's zone lives inside the page's drop area in the React tree)
 * handles a drop exactly once, not once per level - otherwise a single dropped
 * file uploads twice.
 */

import { useCallback, useRef, useState } from 'react';

interface DragHandlers {
  onDragEnter: (e: React.DragEvent) => void;
  onDragOver: (e: React.DragEvent) => void;
  onDragLeave: (e: React.DragEvent) => void;
  onDrop: (e: React.DragEvent) => void;
}

interface ReceiptFileDrop {
  isDragging: boolean;
  dragProps: DragHandlers | undefined;
}

/** True when the drag carries files (vs. dragged text or page elements). */
function dragHasFiles(e: React.DragEvent): boolean {
  return Array.from(e.dataTransfer?.types ?? []).includes('Files');
}

export function useReceiptFileDrop(
  onFiles: (files: File[]) => void,
  disabled = false,
): ReceiptFileDrop {
  const [isDragging, setIsDragging] = useState(false);
  const depth = useRef(0);

  const onDragEnter = useCallback((e: React.DragEvent) => {
    if (!dragHasFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    depth.current += 1;
    setIsDragging(true);
  }, []);

  const onDragOver = useCallback((e: React.DragEvent) => {
    if (!dragHasFiles(e)) return;
    // Required: without preventDefault the browser refuses the drop.
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
  }, []);

  const onDragLeave = useCallback((e: React.DragEvent) => {
    if (!dragHasFiles(e)) return;
    e.stopPropagation();
    depth.current = Math.max(0, depth.current - 1);
    if (depth.current === 0) setIsDragging(false);
  }, []);

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      if (!dragHasFiles(e)) return;
      e.preventDefault();
      // Consume the drop so a nested drop zone does not also fire an ancestor's
      // handler (which would upload the same file twice).
      e.stopPropagation();
      depth.current = 0;
      setIsDragging(false);
      const files = Array.from(e.dataTransfer.files);
      if (files.length > 0) onFiles(files);
    },
    [onFiles],
  );

  if (disabled) return { isDragging: false, dragProps: undefined };
  return {
    isDragging,
    dragProps: { onDragEnter, onDragOver, onDragLeave, onDrop },
  };
}
