/**
 * FirstRunCallout - a one-time, dismissible hint that POINTS AT a control and
 * says what it does.
 *
 * Shown the first time a user lands on a surface, then never again on that
 * device: dismissing it (the "Got it" button or a press outside) records the
 * key and the callout stays gone. There is no timer, no re-raise, and no
 * backdrop, so the control it points at stays tappable the whole time (a user
 * who already knows what the button does just uses it).
 *
 * Anchoring uses floating-ui, the app's popover primitive (see InfoPopover),
 * with `autoUpdate` so the arrow keeps tracking the control through scrolls,
 * font-scale changes, and orientation flips.
 *
 * When localStorage is unavailable (private mode, storage disabled) the failed
 * write falls back to an in-memory record, so the hint still never repeats
 * inside one session; a fresh session may show it once more, which errs on the
 * harmless side.
 */

import React, { useState } from 'react';
import {
  arrow,
  autoUpdate,
  flip,
  FloatingArrow,
  FloatingPortal,
  offset,
  shift,
  useDismiss,
  useFloating,
  useInteractions,
  useRole,
} from '@floating-ui/react';
import { IonButton } from '@ionic/react';
import './FirstRunCallout.scss';

interface FirstRunCalloutProps {
  /**
   * localStorage key that records the dismissal. Scope it to whatever the
   * hint is about (per budget, per feature) so a device shared between
   * accounts cannot leak anything but the fact that a hint was seen.
   */
  storageKey: string;
  /** What the control does, in one or two plain sentences. */
  message: string;
  /**
   * The control to point at. Hold it in state (a callback ref), not a plain
   * ref object, so the callout re-renders once the control mounts.
   */
  anchor: HTMLElement | null;
  /**
   * False keeps the callout unmounted and records nothing: use it when the
   * control it describes is not available to this user, so the hint is still
   * waiting the first time they can actually act on it.
   */
  enabled?: boolean;
  testId?: string;
}

/** Session fallbacks, populated ONLY when a localStorage write fails. */
const sessionDismissed = new Set<string>();

function readDismissed(storageKey: string): boolean {
  if (sessionDismissed.has(storageKey)) return true;
  try {
    return localStorage.getItem(storageKey) === 'true';
  } catch {
    return false;
  }
}

function recordDismissed(storageKey: string): void {
  try {
    localStorage.setItem(storageKey, 'true');
  } catch {
    // Private mode / storage disabled: remember for this session only.
    sessionDismissed.add(storageKey);
  }
}

export const FirstRunCallout: React.FC<FirstRunCalloutProps> = ({
  storageKey,
  message,
  anchor,
  enabled = true,
  testId,
}) => {
  const [dismissed, setDismissed] = useState(() => readDismissed(storageKey));
  const arrowRef = React.useRef<SVGSVGElement>(null);

  const open = enabled && !dismissed && !!anchor;

  const dismiss = () => {
    recordDismissed(storageKey);
    setDismissed(true);
  };

  const { refs, floatingStyles, context } = useFloating({
    open,
    onOpenChange: (next) => {
      // floating-ui only ever closes this one (there is no trigger to reopen
      // it), and a press outside is a deliberate "I have read it".
      if (!next) dismiss();
    },
    placement: 'bottom-end',
    middleware: [
      offset(10),
      flip({ padding: 8 }),
      shift({ padding: 8 }),
      arrow({ element: arrowRef }),
    ],
    whileElementsMounted: autoUpdate,
    elements: { reference: anchor },
  });

  const { getFloatingProps } = useInteractions([
    useDismiss(context, { outsidePressEvent: 'mousedown' }),
    useRole(context, { role: 'dialog' }),
  ]);

  if (!open) return null;

  return (
    <FloatingPortal>
      <div
        ref={refs.setFloating}
        className="first-run-callout"
        style={floatingStyles}
        data-testid={testId}
        {...getFloatingProps()}
      >
        {/* strokeWidth MUST be a prop, not CSS: FloatingArrow renders the
            outline as a separate clipped path (base excluded, so it does not
            draw a seam across the panel edge) only when this prop is > 0, and
            it derives the svg width and edge offset from it as well. Passing
            `stroke-width` through CSS leaves the prop at 0, so the arrow
            renders as a bare wedge with no border. 1 matches the panel's 1px
            border (the library doubles it internally). The two paths are
            colored in SCSS, since an SVG presentation attribute cannot take a
            var(). */}
        <FloatingArrow
          ref={arrowRef}
          context={context}
          strokeWidth={1}
          className="first-run-callout__arrow"
        />
        <p className="first-run-callout__message">{message}</p>
        <IonButton
          size="small"
          fill="clear"
          onClick={dismiss}
          data-testid={testId ? `${testId}-dismiss` : undefined}
        >
          Got it
        </IonButton>
      </div>
    </FloatingPortal>
  );
};

export default FirstRunCallout;
