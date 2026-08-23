/**
 * LoginPage - signed-out branding contract.
 *
 * A NARROW test, deliberately. LoginPage pulls in Firebase auth, the router,
 * AuthService and PlatformService; a full-behaviour test of it is its own
 * piece of work. What is pinned here is the one thing that regressed and that
 * a screenshot of the dark screen would never have revealed.
 *
 * The tagline colour used to be hardcoded at the call site:
 * `<FeaturesList variant="inline" color="#8AB4F8" />`. A colour prop makes
 * FeaturesList set an INLINE style, inline beats the stylesheet, so
 * LoginPage.scss could not vary it per palette. That single value measures
 * 6.24:1 on the dark navy hero and 2.07:1 on the light card, so every
 * dark-mode capture looked correct while the light signed-out screen carried
 * the worst text contrast in the app.
 *
 * The assertion is on the RENDERED element rather than the source text, so it
 * fails whether the hex comes back as a literal, a constant or a computed
 * value.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';

vi.mock('firebase/app', () => ({ initializeApp: vi.fn(() => ({})) }));
vi.mock('firebase/auth', () => ({
  getAuth: vi.fn(() => ({
    onAuthStateChanged: vi.fn(() => vi.fn()),
    currentUser: null,
  })),
  // Must be a CLASS: firebase-config runs `new GoogleAuthProvider()`.
  GoogleAuthProvider: class {
    setCustomParameters = vi.fn();
  },
  connectAuthEmulator: vi.fn(),
  signInWithPopup: vi.fn(),
}));
vi.mock('firebase/storage', () => ({ getStorage: vi.fn(() => ({})) }));
vi.mock('react-router-dom', () => ({
  useHistory: () => ({ push: vi.fn(), replace: vi.fn() }),
  useLocation: () => ({ pathname: '/login', search: '' }),
}));

import { render } from '@testing-library/react';
import LoginPage from './LoginPage';

describe('LoginPage branding', () => {
  it('renders the tagline', () => {
    const { container } = render(<LoginPage />);
    expect(container.querySelector('.features-list--inline')).toBeTruthy();
  });

  it('leaves the tagline colour to the palette, not an inline style', () => {
    const { container } = render(<LoginPage />);
    const tagline = container.querySelector(
      '.features-list--inline',
    ) as HTMLElement;
    // Both are what a colour prop would set, and either one beats the
    // stylesheet's per-palette value.
    expect(tagline.style.color).toBe('');
    expect(tagline.style.getPropertyValue('--features-list-color')).toBe('');
  });
});
