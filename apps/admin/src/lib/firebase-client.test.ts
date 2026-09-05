import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const firebase = vi.hoisted(() => {
  const app = { name: '[DEFAULT]' };
  const auth = { app };
  const user = {
    getIdToken: vi.fn(async () => 'id-token-1'),
    refreshToken: 'refresh-token-1',
  };
  return {
    app,
    auth,
    user,
    apps: [] as unknown[],
    initializeApp: vi.fn(() => app),
    getApps: vi.fn(() => firebase.apps),
    initializeAuth: vi.fn(() => auth),
    connectAuthEmulator: vi.fn(),
    signInWithPopup: vi.fn(async () => ({ user })),
    signOut: vi.fn(async () => undefined),
    inMemoryPersistence: { type: 'NONE' },
    browserPopupRedirectResolver: { _resolver: true },
    setCustomParameters: vi.fn(),
  };
});

vi.mock('firebase/app', () => ({
  initializeApp: firebase.initializeApp,
  getApps: firebase.getApps,
}));

vi.mock('firebase/auth', () => ({
  initializeAuth: firebase.initializeAuth,
  connectAuthEmulator: firebase.connectAuthEmulator,
  signInWithPopup: firebase.signInWithPopup,
  signOut: firebase.signOut,
  inMemoryPersistence: firebase.inMemoryPersistence,
  browserPopupRedirectResolver: firebase.browserPopupRedirectResolver,
  // Must be a class: the module runs `new GoogleAuthProvider()`.
  GoogleAuthProvider: class {
    setCustomParameters = firebase.setCustomParameters;
  },
}));

import {
  _resetForTesting,
  FIREBASE_AUTH_EMULATOR_URL,
  getClientAuth,
  signInWithGoogle,
} from './firebase-client';

function respond(status: number, body?: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
  });
}

describe('getClientAuth', () => {
  beforeEach(() => {
    _resetForTesting();
    firebase.apps = [];
    vi.stubEnv(
      'NEXT_PUBLIC_FIREBASE_API_KEY',
      'public-web-api-key-placeholder',
    );
    vi.stubEnv('NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN', 'test.firebaseapp.com');
    vi.stubEnv('NEXT_PUBLIC_FIREBASE_PROJECT_ID', 'test-project');
    vi.stubEnv('NEXT_PUBLIC_FIREBASE_APP_ID', '1:1:web:1');
    vi.stubEnv('NEXT_PUBLIC_USE_FIREBASE_EMULATOR', 'false');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
    _resetForTesting();
  });

  it('initialises the app from NEXT_PUBLIC_FIREBASE_* with in-memory persistence and the popup resolver', () => {
    expect(getClientAuth()).toBe(firebase.auth);
    expect(firebase.initializeApp).toHaveBeenCalledWith({
      apiKey: 'public-web-api-key-placeholder',
      authDomain: 'test.firebaseapp.com',
      projectId: 'test-project',
      appId: '1:1:web:1',
    });
    expect(firebase.initializeAuth).toHaveBeenCalledTimes(1);
    expect(firebase.initializeAuth).toHaveBeenCalledWith(firebase.app, {
      persistence: firebase.inMemoryPersistence,
      popupRedirectResolver: firebase.browserPopupRedirectResolver,
    });
    expect(firebase.connectAuthEmulator).not.toHaveBeenCalled();
  });

  it('is a singleton: a second call initialises nothing', () => {
    expect(getClientAuth()).toBe(getClientAuth());
    expect(firebase.initializeApp).toHaveBeenCalledTimes(1);
    expect(firebase.initializeAuth).toHaveBeenCalledTimes(1);
  });

  it('reuses an already-initialised app', () => {
    firebase.apps = [firebase.app];
    getClientAuth();
    expect(firebase.initializeApp).not.toHaveBeenCalled();
    expect(firebase.initializeAuth).toHaveBeenCalledWith(
      firebase.app,
      expect.anything(),
    );
  });

  it('connects to the Auth emulator on 127.0.0.1:9099 only when the public flag is true', () => {
    vi.stubEnv('NEXT_PUBLIC_USE_FIREBASE_EMULATOR', 'true');
    getClientAuth();
    expect(FIREBASE_AUTH_EMULATOR_URL).toBe('http://127.0.0.1:9099');
    expect(firebase.connectAuthEmulator).toHaveBeenCalledWith(
      firebase.auth,
      FIREBASE_AUTH_EMULATOR_URL,
      { disableWarnings: true },
    );
  });
});

describe('signInWithGoogle', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    _resetForTesting();
    firebase.apps = [];
    fetchMock = vi.fn(async () => respond(204));
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
    _resetForTesting();
  });

  it('runs the popup, posts the tokens once to /session, signs the SDK out, and reports 204', async () => {
    const result = await signInWithGoogle();

    expect(result).toEqual({ status: 204, code: null });
    expect(firebase.setCustomParameters).toHaveBeenCalledWith({
      prompt: 'select_account',
    });
    expect(firebase.signInWithPopup).toHaveBeenCalledTimes(1);
    expect(firebase.signInWithPopup).toHaveBeenCalledWith(
      firebase.auth,
      expect.anything(),
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('/session', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({
        idToken: 'id-token-1',
        refreshToken: 'refresh-token-1',
      }),
    });
    expect(firebase.signOut).toHaveBeenCalledTimes(1);
    expect(firebase.signOut).toHaveBeenCalledWith(firebase.auth);
    // Sign-out happens after the post, not before it.
    expect(firebase.signOut.mock.invocationCallOrder[0]).toBeGreaterThan(
      fetchMock.mock.invocationCallOrder[0],
    );
  });

  it('returns the server code on a rejected sign-in and still signs out', async () => {
    fetchMock.mockResolvedValue(
      respond(403, { error: 'Not allowed', code: 'NOT_ALLOWLISTED' }),
    );
    expect(await signInWithGoogle()).toEqual({
      status: 403,
      code: 'NOT_ALLOWLISTED',
    });
    expect(firebase.signOut).toHaveBeenCalledTimes(1);
  });

  it('reports a null code when the failure body carries none', async () => {
    fetchMock.mockResolvedValue(respond(502, 'bad gateway'));
    expect(await signInWithGoogle()).toEqual({ status: 502, code: null });
    fetchMock.mockResolvedValue(respond(500, { code: 7 }));
    expect(await signInWithGoogle()).toEqual({ status: 500, code: null });
  });

  it('signs out even when the post fails, and lets the failure propagate', async () => {
    fetchMock.mockRejectedValue(new TypeError('network down'));
    await expect(signInWithGoogle()).rejects.toThrow('network down');
    expect(firebase.signOut).toHaveBeenCalledTimes(1);
  });

  it('signs out even when the popup fails, posts nothing, and lets the failure propagate', async () => {
    firebase.signInWithPopup.mockRejectedValueOnce(
      Object.assign(new Error('closed'), { code: 'auth/popup-closed-by-user' }),
    );
    await expect(signInWithGoogle()).rejects.toMatchObject({
      code: 'auth/popup-closed-by-user',
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(firebase.signOut).toHaveBeenCalledTimes(1);
  });
});
