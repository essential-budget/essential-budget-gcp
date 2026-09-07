/**
 * A file's bytes as a data URL, and the data URL split into its parts
 * (support modal A2, Amendment A1 #6: the receipt picker and the support
 * screenshot picker read a chosen file the same way).
 */
export function readFileAsDataUrl(file: Blob): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error('File read failed'));
    reader.readAsDataURL(file);
  });
}

export interface DataUrlParts {
  base64: string;
  /** The URL's own media type; `fallbackMimeType` when it names none. */
  mimeType: string;
}

/** `data:image/png;base64,....` -> `{ mimeType: 'image/png', base64: '....' }`. */
export function splitDataUrl(
  dataUrl: string,
  fallbackMimeType = 'application/octet-stream',
): DataUrlParts {
  const [prefix, base64 = ''] = dataUrl.split(',');
  const mimeType = prefix.match(/^data:([^;,]+)/)?.[1] ?? fallbackMimeType;
  return { base64, mimeType };
}
