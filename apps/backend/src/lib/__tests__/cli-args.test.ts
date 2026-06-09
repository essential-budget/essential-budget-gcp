import { describe, expect, test } from 'bun:test';
import { parseArgs } from '../cli-args';

describe('parseArgs', () => {
  test('parses flag/value pairs', () => {
    expect(parseArgs(['--email', 'a@x.com', '--amount', '5'])).toEqual({
      email: 'a@x.com',
      amount: '5',
    });
  });

  test('treats a flag followed by another flag (or nothing) as boolean', () => {
    expect(parseArgs(['--execute', '--email', 'a@x.com'])).toEqual({
      execute: true,
      email: 'a@x.com',
    });
    expect(parseArgs(['--help'])).toEqual({ help: true });
  });

  test('ignores positional tokens', () => {
    expect(parseArgs(['grant', '--reason', 'r'])).toEqual({ reason: 'r' });
  });

  test('last occurrence of a repeated flag wins', () => {
    expect(parseArgs(['--email', 'a@x.com', '--email', 'b@y.com'])).toEqual({
      email: 'b@y.com',
    });
  });
});
