/**
 * readFileAsDataUrl / splitDataUrl (support modal A2, Amendment A1 #6).
 */
import { describe, expect, it } from 'vitest';
import { readFileAsDataUrl, splitDataUrl } from './readFileAsDataUrl';

describe('readFileAsDataUrl', () => {
  it('reads a file into a data URL carrying its type and base64 bytes', async () => {
    const file = new File(['hello'], 'hello.txt', { type: 'text/plain' });
    const url = await readFileAsDataUrl(file);
    expect(url).toBe(`data:text/plain;base64,${btoa('hello')}`);
  });

  it('rejects when the reader fails', async () => {
    const broken = {
      // A FileReader given a non-Blob throws synchronously inside readAsDataURL
      // in jsdom, which the promise turns into a rejection.
    } as unknown as Blob;
    await expect(readFileAsDataUrl(broken)).rejects.toThrow();
  });
});

describe('splitDataUrl', () => {
  it('splits the media type from the base64 payload', () => {
    expect(splitDataUrl('data:image/png;base64,AAAA')).toEqual({
      mimeType: 'image/png',
      base64: 'AAAA',
    });
  });

  it('falls back to the given type when the URL names none', () => {
    expect(splitDataUrl('data:;base64,AAAA', 'image/jpeg')).toEqual({
      mimeType: 'image/jpeg',
      base64: 'AAAA',
    });
    expect(splitDataUrl('garbage').mimeType).toBe('application/octet-stream');
    expect(splitDataUrl('garbage').base64).toBe('');
  });
});
