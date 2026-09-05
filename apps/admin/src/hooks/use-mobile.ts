import * as React from 'react';

const MOBILE_BREAKPOINT = 768;
const QUERY = `(max-width: ${MOBILE_BREAKPOINT - 1}px)`;

function subscribe(onChange: () => void) {
  const mql = window.matchMedia(QUERY);
  mql.addEventListener('change', onChange);
  return () => mql.removeEventListener('change', onChange);
}

function getSnapshot() {
  return window.matchMedia(QUERY).matches;
}

// Server render has no viewport: assume desktop, the same value the
// original shadcn hook returned before its effect ran.
function getServerSnapshot() {
  return false;
}

// The media query is an external store, so it is read through
// useSyncExternalStore rather than mirrored into state from an effect (the
// shadcn original; flagged by react-hooks/set-state-in-effect).
export function useIsMobile() {
  return React.useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
