import { describe, expect, it } from 'bun:test';
import {
  normalizeReceiptShareAreaForStorage,
  normalizeUsZip,
} from '../zip-code-lookup.service';

describe('zip-code lookup service', () => {
  it('normalizes 5 digit and ZIP+4 values', () => {
    expect(normalizeUsZip('95814')).toBe('95814');
    expect(normalizeUsZip('95814-1234')).toBe('95814');
    expect(normalizeUsZip('958141234')).toBe('95814');
    expect(normalizeUsZip('9581')).toBeNull();
  });

  it('stores only the normalized ZIP for a ZIP-based receipt share area', () => {
    const area = normalizeReceiptShareAreaForStorage({
      country: null,
      state: null,
      city: null,
      postal: '95814-1234',
    });

    expect(area).toEqual({
      country: 'US',
      state: null,
      city: null,
      postal: '95814',
    });
  });

  it('keeps the normalized ZIP without requiring the lookup table to be populated', () => {
    const area = normalizeReceiptShareAreaForStorage({
      country: null,
      state: null,
      city: null,
      postal: '83702',
    });

    expect(area).toEqual({
      country: 'US',
      state: null,
      city: null,
      postal: '83702',
    });
  });
});
