// coverage-ignore-file: the vitest setup file itself. It runs BEFORE every
// test to patch jsdom gaps (ResizeObserver, scrollIntoView, matchMedia); it
// cannot be imported by a test and so can never be 'covered' by one.
// Add to src/setupTests.ts
import { install } from 'full-icu';

// Check if full ICU data is available
const hasFullICU = () => {
  try {
    const january = new Date(9e8);
    const formatter = new Intl.DateTimeFormat('pt', { month: 'long' });
    return formatter.format(january) === 'janeiro';
  } catch {
    return false;
  }
};

// Install full-icu if not already available
if (!hasFullICU()) {
  try {
    install();
    console.log('Full ICU data installed for tests');
  } catch (err) {
    console.warn(
      'Could not install full ICU data. Some internationalization tests may fail.',
      err,
    );
  }
}

// Your existing setup code continues below...
// jest-dom adds custom jest matchers for asserting on DOM nodes.
// allows you to do things like:
// expect(element).toHaveTextContent(/react/i)
// learn more: https://github.com/testing-library/jest-dom
import '@testing-library/jest-dom';

// Mock matchmedia
window.matchMedia =
  window.matchMedia ||
  function () {
    return {
      matches: false,
      addListener: function () {},
      removeListener: function () {},
    };
  };

// Mock ResizeObserver: jsdom does not implement it, yet several shared
// components observe layout with it (EBToolbar's responsive overflow, AppHeader,
// the D3 chart layouts). Any test that mounts one of these needs the stub.
if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
}

// Mock scrollIntoView: jsdom does not implement it, and several components
// scroll a selected row into view (TreeLegend's selection effect, the grids).
// Without the stub those calls throw from inside a timer, AFTER the test that
// triggered them has finished, which vitest reports as an unhandled error
// rather than a test failure and which no assertion can catch.
if (!Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = function scrollIntoView() {};
}
