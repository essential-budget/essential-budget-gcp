import { describe, expect, test } from 'bun:test';
import { parseEmailList, parsePremiumCliArgs } from '../premium-admin';

describe('parseEmailList', () => {
  test('splits, trims, and drops empty entries', () => {
    expect(parseEmailList(' a@x.com , b@y.com ,, ')).toEqual({
      emails: ['a@x.com', 'b@y.com'],
      invalid: [],
    });
  });

  test('dedupes case-insensitively, first occurrence wins', () => {
    expect(parseEmailList('A@x.com,a@X.COM,b@y.com')).toEqual({
      emails: ['A@x.com', 'b@y.com'],
      invalid: [],
    });
  });

  test('collects invalid entries separately', () => {
    expect(parseEmailList('a@x.com,not-an-email,b@')).toEqual({
      emails: ['a@x.com'],
      invalid: ['not-an-email', 'b@'],
    });
  });

  test('empty input yields nothing', () => {
    expect(parseEmailList('')).toEqual({ emails: [], invalid: [] });
  });
});

describe('parsePremiumCliArgs', () => {
  test('grant: parses emails, reason, granted-by, execute', () => {
    const { request, errors } = parsePremiumCliArgs([
      'grant',
      '--emails',
      'a@x.com,b@y.com',
      '--reason',
      'Beta testers',
      '--granted-by',
      'admin@eb.app',
      '--execute',
    ]);
    expect(errors).toEqual([]);
    expect(request).toEqual({
      command: 'grant',
      emails: ['a@x.com', 'b@y.com'],
      reason: 'Beta testers',
      grantedBy: 'admin@eb.app',
      execute: true,
    });
  });

  test('grant: defaults to dry-run and granted-by from env user', () => {
    const { request } = parsePremiumCliArgs(
      ['grant', '--emails', 'a@x.com', '--reason', 'Testing'],
      'jane',
    );
    expect(request).toMatchObject({ execute: false, grantedBy: 'jane' });
  });

  test('grant: falls back to admin-script when no env user', () => {
    const { request } = parsePremiumCliArgs([
      'grant',
      '--emails',
      'a@x.com',
      '--reason',
      'r',
    ]);
    expect(request).toMatchObject({ grantedBy: 'admin-script' });
  });

  test('grant: missing reason and emails are both reported', () => {
    const { request, errors } = parsePremiumCliArgs(['grant']);
    expect(request).toBeNull();
    expect(errors).toContain(
      '--emails is required (comma-separated for multiple users)',
    );
    expect(errors).toContain('--reason is required');
  });

  test('grant: invalid email in the list fails parsing', () => {
    const { request, errors } = parsePremiumCliArgs([
      'grant',
      '--emails',
      'a@x.com,nope',
      '--reason',
      'r',
    ]);
    expect(request).toBeNull();
    expect(errors).toEqual(['not a valid email address: nope']);
  });

  test('revoke: single email only', () => {
    const ok = parsePremiumCliArgs([
      'revoke',
      '--email',
      'a@x.com',
      '--execute',
    ]);
    expect(ok.request).toEqual({
      command: 'revoke',
      email: 'a@x.com',
      execute: true,
    });

    const list = parsePremiumCliArgs(['revoke', '--email', 'a@x.com,b@y.com']);
    expect(list.request).toBeNull();
    expect(list.errors).toEqual([
      'revoke takes a single --email (no comma-separated lists)',
    ]);
  });

  test('revoke: missing or invalid email is rejected', () => {
    expect(parsePremiumCliArgs(['revoke']).errors).toEqual([
      '--email is required',
    ]);
    expect(parsePremiumCliArgs(['revoke', '--email', 'nope']).errors).toEqual([
      'not a valid email address: nope',
    ]);
  });

  test('list: takes no flags', () => {
    expect(parsePremiumCliArgs(['list'])).toEqual({
      request: { command: 'list' },
      errors: [],
    });
  });

  test('unknown or missing command is rejected', () => {
    expect(parsePremiumCliArgs(['frob']).errors).toEqual([
      'unknown command: frob (expected grant, revoke, or list)',
    ]);
    expect(parsePremiumCliArgs([]).errors).toEqual([
      'a command is required: grant, revoke, or list',
    ]);
  });
});
