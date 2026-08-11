import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import sharp from 'sharp';

export interface SyntheticDocumentRenderInput {
  format: 'image' | 'native_pdf';
  printedPages: string[][];
}

export type RenderedSyntheticDocument =
  | { kind: 'pdf'; pdfBase64: string }
  | {
      kind: 'image';
      imageBase64: string;
      additionalImagesBase64: string[];
    };

const PAGE_WIDTH = 1200;
const PAGE_PADDING = 64;
const FONT_SIZE = 28;
const LINE_HEIGHT = 42;
const MAX_LINE_CHARACTERS = 68;

function escapeSyntheticSvgText(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function wrapSyntheticDocumentLine(value: string): string[] {
  if (value.length <= MAX_LINE_CHARACTERS) return [value];
  const words = value.split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= MAX_LINE_CHARACTERS) {
      current = candidate;
      continue;
    }
    if (current) lines.push(current);
    current = word;
  }
  if (current) lines.push(current);
  return lines;
}

function renderSyntheticSvg(lines: string[]): Buffer {
  const wrapped = lines.flatMap(wrapSyntheticDocumentLine);
  const height = Math.max(720, PAGE_PADDING * 2 + wrapped.length * LINE_HEIGHT);
  const text = wrapped
    .map(
      (line, index) =>
        `<text x="${PAGE_PADDING}" y="${PAGE_PADDING + FONT_SIZE + index * LINE_HEIGHT}">${escapeSyntheticSvgText(line)}</text>`,
    )
    .join('');
  return Buffer.from(
    `<svg width="${PAGE_WIDTH}" height="${height}" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="#fffef8"/><g fill="#171717" font-family="Courier New, monospace" font-size="${FONT_SIZE}">${text}</g></svg>`,
  );
}

async function renderSyntheticPageJpeg(lines: string[]): Promise<Buffer> {
  return sharp(renderSyntheticSvg(lines))
    .jpeg({ quality: 92, chromaSubsampling: '4:4:4' })
    .toBuffer();
}

function toPdfSafeText(value: string): string {
  return value.replace(/[^\x20-\x7E]/g, '?');
}

async function createNativeSyntheticPdf(pages: string[][]): Promise<Buffer> {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Courier);
  for (const lines of pages) {
    const page = document.addPage([612, 792]);
    const wrapped = lines.flatMap(wrapSyntheticDocumentLine);
    for (const [index, line] of wrapped.entries()) {
      page.drawText(toPdfSafeText(line), {
        x: 42,
        y: 750 - index * 18,
        size: 11,
        font,
        color: rgb(0.08, 0.08, 0.08),
      });
    }
  }
  return Buffer.from(await document.save({ useObjectStreams: false }));
}

function assertSyntheticPages(printedPages: string[][]): void {
  if (printedPages.length === 0) {
    throw new Error('A synthetic document must contain at least one page.');
  }
}

/**
 * The image form on its own, because the rendered kind is decided entirely by
 * the requested format. A caller that only ever renders an image would
 * otherwise have to branch on a `kind` its own call can never produce, and a
 * branch that cannot happen is a branch no test can cover.
 */
export async function renderSyntheticImage(
  printedPages: string[][],
): Promise<Extract<RenderedSyntheticDocument, { kind: 'image' }>> {
  assertSyntheticPages(printedPages);
  const pages = await Promise.all(printedPages.map(renderSyntheticPageJpeg));
  return {
    kind: 'image',
    imageBase64: pages[0]!.toString('base64'),
    additionalImagesBase64: pages
      .slice(1)
      .map((page) => page.toString('base64')),
  };
}

export async function renderSyntheticDocument(
  input: SyntheticDocumentRenderInput,
): Promise<RenderedSyntheticDocument> {
  assertSyntheticPages(input.printedPages);
  if (input.format === 'native_pdf') {
    const pdf = await createNativeSyntheticPdf(input.printedPages);
    return { kind: 'pdf', pdfBase64: pdf.toString('base64') };
  }
  return renderSyntheticImage(input.printedPages);
}
