/**
 * Push token request schemas.
 *
 * `SetPushTokenEnabledSchema` is the wire contract behind the
 * "Enable on this device" toggle (defect D-017): it names ONE device and what
 * to do with it, which is what makes the switch per device rather than
 * account-wide.
 */
import { describe, expect, it } from 'vitest';
import {
  RegisterPushTokenSchema,
  DeletePushTokenSchema,
  SetPushTokenEnabledSchema,
} from './notification-prefs.schema';

const DEVICE_ID = 'fcm-device-abc';

describe('SetPushTokenEnabledSchema (D-017)', () => {
  it('accepts a token with an explicit enabled flag', () => {
    expect(
      SetPushTokenEnabledSchema.parse({ token: DEVICE_ID, enabled: false }),
    ).toEqual({ token: DEVICE_ID, enabled: false });
    expect(
      SetPushTokenEnabledSchema.parse({ token: DEVICE_ID, enabled: true }),
    ).toEqual({ token: DEVICE_ID, enabled: true });
  });

  it('requires the token, so the call can never mean "all my devices"', () => {
    expect(
      SetPushTokenEnabledSchema.safeParse({ enabled: false }).success,
    ).toBe(false);
    expect(
      SetPushTokenEnabledSchema.safeParse({ token: '', enabled: false })
        .success,
    ).toBe(false);
  });

  it('requires enabled explicitly, with no truthy coercion', () => {
    // A defaulted or coerced flag would let a malformed client silently
    // switch a device off.
    expect(
      SetPushTokenEnabledSchema.safeParse({ token: DEVICE_ID }).success,
    ).toBe(false);
    expect(
      SetPushTokenEnabledSchema.safeParse({ token: DEVICE_ID, enabled: 'yes' })
        .success,
    ).toBe(false);
    expect(
      SetPushTokenEnabledSchema.safeParse({ token: DEVICE_ID, enabled: 0 })
        .success,
    ).toBe(false);
  });

  it('bounds the token length like the other token schemas', () => {
    const tooLong = 'a'.repeat(4097);
    expect(
      SetPushTokenEnabledSchema.safeParse({ token: tooLong, enabled: true })
        .success,
    ).toBe(false);
  });
});

describe('RegisterPushTokenSchema', () => {
  it('requires a known platform', () => {
    expect(
      RegisterPushTokenSchema.parse({ token: DEVICE_ID, platform: 'web' }),
    ).toEqual({ token: DEVICE_ID, platform: 'web' });
    expect(
      RegisterPushTokenSchema.safeParse({
        token: DEVICE_ID,
        platform: 'symbian',
      }).success,
    ).toBe(false);
  });
});

describe('DeletePushTokenSchema', () => {
  it('takes the token alone', () => {
    expect(DeletePushTokenSchema.parse({ token: DEVICE_ID })).toEqual({
      token: DEVICE_ID,
    });
  });
});
