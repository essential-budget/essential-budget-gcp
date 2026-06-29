/**
 * US ZIP lookup sync for Community Prices.
 *
 * Source of record: GeoNames' free US postal-code dump (no account or API key).
 * Licensed CC BY 4.0; the user-facing attribution lives on the mobile About
 * page. Direct CSV/XLSX/JSON URLs can be supplied with ZIP_CODE_DATASET_URL for
 * mirrors or manual backfills.
 */

import { createHash } from 'crypto';
import JSZip from 'jszip';
import { sql as defaultSql } from '../db/config';
import type postgres from 'postgres';

type SqlClient = postgres.Sql | postgres.TransactionSql;
type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

export const ZIP_CODE_DATASET_KEY = 'geonames-us-postal';
export const DEFAULT_US_ZIP_CODE_DATASET_URL =
  'https://download.geonames.org/export/zip/US.zip';

const CHUNK_SIZE = 1000;

const STATE_FIPS_TO_USPS: Record<string, string> = {
  '01': 'AL',
  '02': 'AK',
  '04': 'AZ',
  '05': 'AR',
  '06': 'CA',
  '08': 'CO',
  '09': 'CT',
  '10': 'DE',
  '11': 'DC',
  '12': 'FL',
  '13': 'GA',
  '15': 'HI',
  '16': 'ID',
  '17': 'IL',
  '18': 'IN',
  '19': 'IA',
  '20': 'KS',
  '21': 'KY',
  '22': 'LA',
  '23': 'ME',
  '24': 'MD',
  '25': 'MA',
  '26': 'MI',
  '27': 'MN',
  '28': 'MS',
  '29': 'MO',
  '30': 'MT',
  '31': 'NE',
  '32': 'NV',
  '33': 'NH',
  '34': 'NJ',
  '35': 'NM',
  '36': 'NY',
  '37': 'NC',
  '38': 'ND',
  '39': 'OH',
  '40': 'OK',
  '41': 'OR',
  '42': 'PA',
  '44': 'RI',
  '45': 'SC',
  '46': 'SD',
  '47': 'TN',
  '48': 'TX',
  '49': 'UT',
  '50': 'VT',
  '51': 'VA',
  '53': 'WA',
  '54': 'WV',
  '55': 'WI',
  '56': 'WY',
  '60': 'AS',
  '66': 'GU',
  '69': 'MP',
  '72': 'PR',
  '78': 'VI',
};

const USPS_STATES = new Set(Object.values(STATE_FIPS_TO_USPS));

export interface ParsedZipCodeRow {
  postalCode: string;
  preferredCity: string | null;
  preferredState: string;
  ratio: number;
}

export interface ParsedZipCodeDataset {
  rows: ParsedZipCodeRow[];
  sourceVersion: string | null;
}

interface RemoteMetadata {
  etag: string | null;
  lastModified: string | null;
  notModified: boolean;
  status: number;
}

interface ZipSyncStateRow {
  source_url: string;
  source_etag: string | null;
  source_last_modified: string | null;
  source_version: string | null;
  source_content_hash: string | null;
  rows_imported: number;
}

export interface ZipCodeSyncResult {
  checked: boolean;
  skipped: boolean;
  imported: boolean;
  sourceUrl: string | null;
  sourceVersion: string | null;
  reason?: string;
  rowsParsed: number;
  rowsImported: number;
  etag: string | null;
  lastModified: string | null;
  contentHash: string | null;
  [key: string]: unknown;
}

export interface ZipCodeSyncJobDeps {
  sql: postgres.Sql;
  now: () => Date;
  fetch: FetchLike;
  sourceUrl?: string;
}

function defaultDeps(): ZipCodeSyncJobDeps {
  return {
    sql: defaultSql,
    now: () => new Date(),
    fetch: globalThis.fetch.bind(globalThis),
  };
}

function configuredSourceUrl(): string {
  return (
    process.env.ZIP_CODE_DATASET_URL?.trim() || DEFAULT_US_ZIP_CODE_DATASET_URL
  );
}

function getHeader(response: Response, name: string): string | null {
  return response.headers.get(name) || null;
}

function remoteMetadata(response: Response): RemoteMetadata {
  return {
    etag: getHeader(response, 'etag'),
    lastModified: getHeader(response, 'last-modified'),
    notModified: response.status === 304,
    status: response.status,
  };
}

function requestHeaders(options: {
  sourceUrl: string;
  prior: ZipSyncStateRow | null;
}): Record<string, string> {
  const headers: Record<string, string> = {
    Accept:
      'application/json, text/csv, application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;q=0.9, */*;q=0.8',
    'User-Agent': 'my-eb-app-community-prices/1.0',
  };

  if (options.prior?.source_url === options.sourceUrl) {
    if (options.prior.source_etag) {
      headers['If-None-Match'] = options.prior.source_etag;
    }
    if (options.prior.source_last_modified) {
      headers['If-Modified-Since'] = options.prior.source_last_modified;
    }
  }

  return headers;
}

function headMatchesPrior(
  prior: ZipSyncStateRow | null,
  sourceUrl: string,
  metadata: RemoteMetadata,
): boolean {
  if (!prior || prior.source_url !== sourceUrl) return false;
  if (metadata.etag && prior.source_etag) {
    return metadata.etag === prior.source_etag;
  }
  if (metadata.lastModified && prior.source_last_modified) {
    return metadata.lastModified === prior.source_last_modified;
  }
  return false;
}

async function fetchHeadMetadata(
  fetchFn: FetchLike,
  sourceUrl: string,
  headers: Record<string, string>,
): Promise<RemoteMetadata | null> {
  try {
    const response = await fetchFn(sourceUrl, { method: 'HEAD', headers });
    if ([405, 501].includes(response.status)) return null;
    if (!response.ok && response.status !== 304) return null;
    return remoteMetadata(response);
  } catch {
    return null;
  }
}

async function getSyncState(sql: SqlClient): Promise<ZipSyncStateRow | null> {
  // row-security-ignore: Cron job - reads static dataset sync metadata.
  const [row] = await sql<ZipSyncStateRow[]>`
    SELECT source_url, source_etag, source_last_modified, source_version,
           source_content_hash, rows_imported
    FROM zip_code_dataset_sync
    WHERE dataset_key = ${ZIP_CODE_DATASET_KEY}
  `;
  return row ?? null;
}

async function recordSyncStatus(
  sql: SqlClient,
  params: {
    sourceUrl: string;
    status: 'skipped' | 'imported' | 'failed';
    etag: string | null;
    lastModified: string | null;
    sourceVersion: string | null;
    contentHash: string | null;
    rowsImported: number;
    error?: string | null;
  },
): Promise<void> {
  const imported = params.status === 'imported';
  const replaceMetadata = imported;
  // row-security-ignore: Cron job - writes static dataset sync metadata.
  await sql`
    INSERT INTO zip_code_dataset_sync
      (dataset_key, source_url, source_etag, source_last_modified,
       source_version, source_content_hash, last_checked_at, last_imported_at,
       rows_imported, last_status, last_error, updated_at)
    VALUES (
      ${ZIP_CODE_DATASET_KEY},
      ${params.sourceUrl},
      ${params.etag},
      ${params.lastModified},
      ${params.sourceVersion},
      ${params.contentHash},
      now(),
      CASE WHEN ${imported} THEN now() ELSE NULL END,
      ${params.rowsImported},
      ${params.status},
      ${params.error ?? null},
      now()
    )
    ON CONFLICT (dataset_key) DO UPDATE SET
      source_url = EXCLUDED.source_url,
      source_etag = CASE
        WHEN ${replaceMetadata} THEN EXCLUDED.source_etag
        ELSE COALESCE(EXCLUDED.source_etag, zip_code_dataset_sync.source_etag)
      END,
      source_last_modified = CASE
        WHEN ${replaceMetadata} THEN EXCLUDED.source_last_modified
        ELSE COALESCE(
          EXCLUDED.source_last_modified,
          zip_code_dataset_sync.source_last_modified
        )
      END,
      source_version = CASE
        WHEN ${replaceMetadata} THEN EXCLUDED.source_version
        ELSE COALESCE(
          EXCLUDED.source_version,
          zip_code_dataset_sync.source_version
        )
      END,
      source_content_hash = CASE
        WHEN ${replaceMetadata} THEN EXCLUDED.source_content_hash
        ELSE COALESCE(
          EXCLUDED.source_content_hash,
          zip_code_dataset_sync.source_content_hash
        )
      END,
      last_checked_at = now(),
      last_imported_at = CASE
        WHEN ${imported} THEN now()
        ELSE zip_code_dataset_sync.last_imported_at
      END,
      rows_imported = CASE
        WHEN ${imported} THEN EXCLUDED.rows_imported
        ELSE zip_code_dataset_sync.rows_imported
      END,
      last_status = EXCLUDED.last_status,
      last_error = EXCLUDED.last_error,
      updated_at = now()
  `;
}

async function replaceZipCodes(
  sql: postgres.Sql,
  params: {
    rows: ParsedZipCodeRow[];
    sourceUrl: string;
    etag: string | null;
    lastModified: string | null;
    sourceVersion: string | null;
    contentHash: string;
  },
): Promise<number> {
  return sql.begin(async (tx) => {
    // row-security-ignore: Cron job - serializes full replacement of a static lookup table.
    await tx`SELECT pg_advisory_xact_lock(hashtextextended('us_zip_codes_sync', 0))`;
    // row-security-ignore: Cron job - replaces static ZIP lookup data atomically.
    await tx`DELETE FROM us_zip_codes`;

    for (let i = 0; i < params.rows.length; i += CHUNK_SIZE) {
      const chunk = params.rows.slice(i, i + CHUNK_SIZE).map((row) => ({
        postal_code: row.postalCode,
        preferred_city: row.preferredCity,
        preferred_state: row.preferredState,
        source_dataset: ZIP_CODE_DATASET_KEY,
        source_version: params.sourceVersion,
        source_last_modified: params.lastModified,
        source_etag: params.etag,
      }));

      // row-security-ignore: Cron job - inserts static ZIP lookup data.
      await tx`
        INSERT INTO us_zip_codes ${tx(
          chunk,
          'postal_code',
          'preferred_city',
          'preferred_state',
          'source_dataset',
          'source_version',
          'source_last_modified',
          'source_etag',
        )}
        ON CONFLICT (postal_code) DO UPDATE SET
          preferred_city = EXCLUDED.preferred_city,
          preferred_state = EXCLUDED.preferred_state,
          source_dataset = EXCLUDED.source_dataset,
          source_version = EXCLUDED.source_version,
          source_last_modified = EXCLUDED.source_last_modified,
          source_etag = EXCLUDED.source_etag,
          updated_at = now()
      `;
    }

    await recordSyncStatus(tx, {
      sourceUrl: params.sourceUrl,
      status: 'imported',
      etag: params.etag,
      lastModified: params.lastModified,
      sourceVersion: params.sourceVersion,
      contentHash: params.contentHash,
      rowsImported: params.rows.length,
    });

    return params.rows.length;
  });
}

function toBuffer(input: ArrayBuffer | Uint8Array | Buffer): Buffer {
  if (Buffer.isBuffer(input)) return input;
  if (input instanceof ArrayBuffer) return Buffer.from(input);
  return Buffer.from(input.buffer, input.byteOffset, input.byteLength);
}

function sha256(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function normalizeHeader(value: string): string {
  return stripBom(value)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function normalizeDatasetZip(value: unknown): string | null {
  const raw = String(value ?? '')
    .trim()
    .replace(/\.0$/, '');
  if (!raw) return null;

  const plus4 = raw.match(/^(\d{5})(?:-\d{4})?$/);
  if (plus4) return plus4[1];

  const digits = raw.match(/^\d{1,5}$/);
  return digits ? raw.padStart(5, '0') : null;
}

function normalizeState(value: unknown): string | null {
  const state = String(value ?? '')
    .trim()
    .toUpperCase();
  return USPS_STATES.has(state) ? state : null;
}

function stateFromCountyFips(value: unknown): string | null {
  const digits = String(value ?? '').match(/\d+/)?.[0];
  if (!digits || digits.length < 2) return null;
  return STATE_FIPS_TO_USPS[digits.slice(0, 2)] ?? null;
}

function cleanCity(value: unknown): string | null {
  const city = String(value ?? '').trim();
  return city || null;
}

function parseRatio(value: unknown): number {
  const raw = String(value ?? '')
    .trim()
    .replace(/%$/, '');
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : 0;
}

function findColumn(
  headers: string[],
  candidates: string[],
): number | undefined {
  const wanted = new Set(candidates);
  const index = headers.findIndex((h) => wanted.has(h));
  return index >= 0 ? index : undefined;
}

function parseTsvRows(text: string): string[][] {
  return stripBom(text)
    .split(/\r?\n/)
    .map((line) => line.split('\t'))
    .filter((row) => row.some((cell) => cell.trim()));
}

function parseGeonamesRows(rows: string[][]): ParsedZipCodeDataset | null {
  const byZip = new Map<string, ParsedZipCodeRow>();

  for (const row of rows) {
    const country = String(row[0] ?? '')
      .trim()
      .toUpperCase();
    const postalCode = normalizeDatasetZip(row[1]);
    const preferredCity = cleanCity(row[2]);
    const preferredState = normalizeState(row[4]);

    if (country !== 'US' || !postalCode || !preferredCity || !preferredState) {
      continue;
    }

    const candidate: ParsedZipCodeRow = {
      postalCode,
      preferredCity,
      preferredState,
      ratio: 0,
    };
    if (!byZip.has(postalCode)) {
      byZip.set(postalCode, candidate);
    }
  }

  if (byZip.size === 0) return null;

  return {
    rows: [...byZip.values()].sort((a, b) =>
      a.postalCode.localeCompare(b.postalCode),
    ),
    sourceVersion: null,
  };
}

function parseTabularZipRows(
  rows: string[][],
  sourceVersion: string | null = null,
): ParsedZipCodeDataset {
  const nonEmptyRows = rows.filter((row) =>
    row.some((cell) => String(cell ?? '').trim()),
  );

  let headerIndex = -1;
  let headers: string[] = [];
  for (let i = 0; i < Math.min(nonEmptyRows.length, 20); i++) {
    const candidate = nonEmptyRows[i].map(normalizeHeader);
    const zipColumn = findColumn(candidate, [
      'zip',
      'zipcode',
      'zip5',
      'uspszip',
      'zip_code',
      'zipcode5',
    ]);
    const stateColumn = findColumn(candidate, [
      'state',
      'zipstate',
      'preferredstate',
      'prefstate',
      'uspsprefstate',
      'uspszipstate',
      'uspszipprefstate',
    ]);
    const countyColumn = findColumn(candidate, [
      'county',
      'countyfips',
      'countyfp',
      'geoid',
      'geoid10',
      'countycode',
    ]);
    if (
      zipColumn !== undefined &&
      (stateColumn !== undefined || countyColumn !== undefined)
    ) {
      headerIndex = i;
      headers = candidate;
      break;
    }
  }

  if (headerIndex < 0) {
    throw new Error('ZIP dataset is missing ZIP and state/county columns');
  }

  const zipColumn = findColumn(headers, [
    'zip',
    'zipcode',
    'zip5',
    'uspszip',
    'zip_code',
    'zipcode5',
  ]);
  const stateColumn = findColumn(headers, [
    'state',
    'zipstate',
    'preferredstate',
    'prefstate',
    'uspsprefstate',
    'uspszipstate',
    'uspszipprefstate',
  ]);
  const countyColumn = findColumn(headers, [
    'county',
    'countyfips',
    'countyfp',
    'geoid',
    'geoid10',
    'countycode',
  ]);
  const cityColumn = findColumn(headers, [
    'city',
    'preferredcity',
    'prefcity',
    'uspsprefcity',
    'uspszipcity',
    'uspszipprefcity',
  ]);
  const ratioColumn = findColumn(headers, [
    'totratio',
    'resratio',
    'busratio',
    'othratio',
    'ratio',
  ]);

  if (zipColumn === undefined) {
    throw new Error('ZIP dataset is missing a ZIP column');
  }
  if (stateColumn === undefined && countyColumn === undefined) {
    throw new Error('ZIP dataset is missing a state or county FIPS column');
  }

  const byZip = new Map<string, ParsedZipCodeRow>();
  for (const row of nonEmptyRows.slice(headerIndex + 1)) {
    const postalCode = normalizeDatasetZip(row[zipColumn]);
    if (!postalCode) continue;

    const preferredState =
      stateColumn !== undefined
        ? normalizeState(row[stateColumn])
        : countyColumn !== undefined
          ? stateFromCountyFips(row[countyColumn])
          : null;
    if (!preferredState) continue;

    const ratio = ratioColumn !== undefined ? parseRatio(row[ratioColumn]) : 0;
    const candidate: ParsedZipCodeRow = {
      postalCode,
      preferredCity:
        cityColumn !== undefined ? cleanCity(row[cityColumn]) : null,
      preferredState,
      ratio,
    };
    const existing = byZip.get(postalCode);
    if (!existing || candidate.ratio > existing.ratio) {
      byZip.set(postalCode, candidate);
    }
  }

  return {
    rows: [...byZip.values()].sort((a, b) =>
      a.postalCode.localeCompare(b.postalCode),
    ),
    sourceVersion,
  };
}

export function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      if (row.some((value) => value.trim())) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  row.push(cell);
  if (row.some((value) => value.trim())) rows.push(row);
  return rows;
}

function parseJsonZipDataset(text: string): ParsedZipCodeDataset | null {
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    return null;
  }

  const root = payload as Record<string, unknown>;
  const data =
    root &&
    typeof root === 'object' &&
    root.data &&
    typeof root.data === 'object'
      ? (root.data as Record<string, unknown>)
      : root;
  const results = Array.isArray(data?.results)
    ? (data.results as Record<string, unknown>[])
    : Array.isArray(root?.results)
      ? (root.results as Record<string, unknown>[])
      : Array.isArray(payload)
        ? (payload as Record<string, unknown>[])
        : null;

  if (!results) {
    throw new Error('ZIP JSON dataset is missing a results array');
  }

  const year = data?.year ? String(data.year).trim() : '';
  const quarter = data?.quarter ? String(data.quarter).trim() : '';
  const sourceVersion = year && quarter ? `${year}Q${quarter}` : null;
  const headers = [...new Set(results.flatMap((row) => Object.keys(row)))];
  const rows = [
    headers,
    ...results.map((row) => headers.map((header) => String(row[header] ?? ''))),
  ];
  return parseTabularZipRows(rows, sourceVersion);
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) =>
      String.fromCodePoint(parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_, decimal: string) =>
      String.fromCodePoint(parseInt(decimal, 10)),
    )
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&');
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getXmlAttr(attrs: string, name: string): string | null {
  const match = attrs.match(
    new RegExp(`${escapeRegExp(name)}=(?:"([^"]*)"|'([^']*)')`),
  );
  return match?.[1] ?? match?.[2] ?? null;
}

function firstXmlMatch(xml: string | undefined, regex: RegExp): string | null {
  const match = xml?.match(regex);
  return match?.[1] ?? match?.[2] ?? null;
}

function extractTextNodes(xml: string): string {
  const parts = [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(
    (match) => decodeXmlEntities(match[1]),
  );
  if (parts.length > 0) return parts.join('');
  return decodeXmlEntities(xml.replace(/<[^>]+>/g, ''));
}

function parseSharedStrings(xml: string): string[] {
  return [...xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((match) =>
    extractTextNodes(match[1]),
  );
}

function excelColumnIndex(reference: string | null): number | null {
  const letters = reference?.match(/[A-Z]+/i)?.[0].toUpperCase();
  if (!letters) return null;
  let index = 0;
  for (const letter of letters) {
    index = index * 26 + (letter.charCodeAt(0) - 64);
  }
  return index - 1;
}

function cellValue(
  attrs: string,
  body: string,
  sharedStrings: string[],
): string {
  const type = getXmlAttr(attrs, 't');
  if (type === 'inlineStr') return extractTextNodes(body);

  const value = body.match(/<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/)?.[1] ?? '';
  if (type === 's') {
    const index = Number(value);
    return Number.isInteger(index) ? (sharedStrings[index] ?? '') : '';
  }
  return decodeXmlEntities(value);
}

function parseWorksheetRows(xml: string, sharedStrings: string[]): string[][] {
  return [...xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)].map((rowMatch) => {
    const row: string[] = [];
    for (const cellMatch of rowMatch[1].matchAll(
      /<c\b([^>]*)>([\s\S]*?)<\/c>/g,
    )) {
      const attrs = cellMatch[1];
      const colIndex = excelColumnIndex(getXmlAttr(attrs, 'r')) ?? row.length;
      row[colIndex] = cellValue(attrs, cellMatch[2], sharedStrings);
    }
    return row;
  });
}

async function parseXlsxArchive(zip: JSZip): Promise<ParsedZipCodeDataset> {
  const sharedStringsXml = await zip
    .file('xl/sharedStrings.xml')
    ?.async('text');
  const sharedStrings = sharedStringsXml
    ? parseSharedStrings(sharedStringsXml)
    : [];

  const workbookXml = await zip.file('xl/workbook.xml')?.async('text');
  const relsXml = await zip.file('xl/_rels/workbook.xml.rels')?.async('text');
  const firstSheetId = firstXmlMatch(
    workbookXml,
    /<sheet\b[^>]*\br:id=(?:"([^"]*)"|'([^']*)')/,
  );
  const firstSheetTarget =
    firstSheetId && relsXml
      ? firstXmlMatch(
          relsXml,
          new RegExp(
            `<Relationship\\b[^>]*Id=(?:"${escapeRegExp(firstSheetId)}"|'${escapeRegExp(firstSheetId)}')[^>]*Target=(?:"([^"]*)"|'([^']*)')`,
          ),
        )
      : null;
  const firstSheetPath = firstSheetTarget
    ? firstSheetTarget.startsWith('/')
      ? firstSheetTarget.slice(1)
      : `xl/${firstSheetTarget.replace(/^\.\//, '')}`
    : 'xl/worksheets/sheet1.xml';
  const worksheetFile =
    zip.file(firstSheetPath) ??
    Object.values(zip.files)
      .filter(
        (file) =>
          !file.dir && /^xl\/worksheets\/sheet\d+\.xml$/i.test(file.name),
      )
      .sort((a, b) => a.name.localeCompare(b.name))[0];

  if (!worksheetFile) {
    throw new Error('XLSX ZIP dataset is missing a worksheet');
  }

  const worksheetXml = await worksheetFile.async('text');
  return parseTabularZipRows(parseWorksheetRows(worksheetXml, sharedStrings));
}

async function parseZipArchive(buffer: Buffer): Promise<ParsedZipCodeDataset> {
  const zip = await JSZip.loadAsync(buffer);
  if (zip.file('[Content_Types].xml') || zip.file('xl/workbook.xml')) {
    return parseXlsxArchive(zip);
  }

  // GeoNames (and similar) archives bundle docs alongside the data file
  // (e.g. readme.txt + US.txt). Drop documentation so it is never mistaken for
  // the dataset, then try the remaining candidates largest-first: the data file
  // dwarfs any stray text file, so this picks it regardless of name ordering.
  const candidates = Object.values(zip.files).filter(
    (file) =>
      !file.dir &&
      /\.(csv|txt)$/i.test(file.name) &&
      !/(^|\/)(readme|license|licence|notice)\b/i.test(file.name),
  );
  if (candidates.length === 0) {
    throw new Error('ZIP dataset archive is missing a CSV or XLSX workbook');
  }

  const decoded = await Promise.all(
    candidates.map(async (file) => ({
      name: file.name,
      text: await file.async('text'),
    })),
  );
  decoded.sort((a, b) => b.text.length - a.text.length);

  let lastError: unknown;
  for (const { text } of decoded) {
    const geonames = parseGeonamesRows(parseTsvRows(text));
    if (geonames) return geonames;
    try {
      return parseTabularZipRows(parseCsvRows(text));
    } catch (error) {
      lastError = error;
    }
  }
  throw (
    lastError ?? new Error('ZIP dataset archive had no usable CSV or TXT data')
  );
}

export async function parseZipCodeDataset(
  input: ArrayBuffer | Uint8Array | Buffer,
  sourceUrl = '',
  contentType = '',
): Promise<ParsedZipCodeDataset> {
  const buffer = toBuffer(input);
  const text = stripBom(buffer.toString('utf8'));
  const trimmed = text.trimStart();
  const isJson =
    contentType.includes('json') ||
    /\.json(?:$|\?)/i.test(sourceUrl) ||
    trimmed.startsWith('{') ||
    trimmed.startsWith('[');

  if (isJson) {
    const parsed = parseJsonZipDataset(text);
    if (parsed) return parsed;
  }

  const isZipArchive = buffer[0] === 0x50 && buffer[1] === 0x4b;
  if (isZipArchive || /\.xlsx(?:$|\?)/i.test(sourceUrl)) {
    return parseZipArchive(buffer);
  }

  const geonames = parseGeonamesRows(parseTsvRows(text));
  if (geonames) return geonames;

  return parseTabularZipRows(parseCsvRows(text));
}

function result(params: Partial<ZipCodeSyncResult>): ZipCodeSyncResult {
  return {
    checked: false,
    skipped: false,
    imported: false,
    sourceUrl: null,
    sourceVersion: null,
    rowsParsed: 0,
    rowsImported: 0,
    etag: null,
    lastModified: null,
    contentHash: null,
    ...params,
  };
}

export async function runZipCodeSyncJob(
  deps: ZipCodeSyncJobDeps = defaultDeps(),
): Promise<ZipCodeSyncResult> {
  const sourceUrl =
    deps.sourceUrl !== undefined
      ? deps.sourceUrl.trim()
      : configuredSourceUrl();
  if (!sourceUrl) {
    return result({
      checked: true,
      skipped: true,
      reason: 'missing_source_url',
    });
  }

  const prior = await getSyncState(deps.sql);
  const headers = requestHeaders({ sourceUrl, prior });

  try {
    const head = await fetchHeadMetadata(deps.fetch, sourceUrl, headers);
    if (
      head?.notModified ||
      (head && headMatchesPrior(prior, sourceUrl, head))
    ) {
      await recordSyncStatus(deps.sql, {
        sourceUrl,
        status: 'skipped',
        etag: head.etag,
        lastModified: head.lastModified,
        sourceVersion: prior?.source_version ?? null,
        contentHash: prior?.source_content_hash ?? null,
        rowsImported: prior?.rows_imported ?? 0,
      });
      return result({
        checked: true,
        skipped: true,
        sourceUrl,
        sourceVersion: prior?.source_version ?? null,
        reason: 'not_modified',
        rowsImported: prior?.rows_imported ?? 0,
        etag: head.etag ?? prior?.source_etag ?? null,
        lastModified: head.lastModified ?? prior?.source_last_modified ?? null,
        contentHash: prior?.source_content_hash ?? null,
      });
    }

    const response = await deps.fetch(sourceUrl, { headers });
    if (response.status === 304) {
      const metadata = remoteMetadata(response);
      await recordSyncStatus(deps.sql, {
        sourceUrl,
        status: 'skipped',
        etag: metadata.etag,
        lastModified: metadata.lastModified,
        sourceVersion: prior?.source_version ?? null,
        contentHash: prior?.source_content_hash ?? null,
        rowsImported: prior?.rows_imported ?? 0,
      });
      return result({
        checked: true,
        skipped: true,
        sourceUrl,
        sourceVersion: prior?.source_version ?? null,
        reason: 'not_modified',
        rowsImported: prior?.rows_imported ?? 0,
        etag: metadata.etag ?? prior?.source_etag ?? null,
        lastModified:
          metadata.lastModified ?? prior?.source_last_modified ?? null,
        contentHash: prior?.source_content_hash ?? null,
      });
    }
    if (!response.ok) {
      throw new Error(
        `ZIP dataset fetch failed: ${response.status} ${response.statusText}`,
      );
    }

    const metadata = remoteMetadata(response);
    const buffer = Buffer.from(await response.arrayBuffer());
    const contentHash = sha256(buffer);
    const parsed = await parseZipCodeDataset(
      buffer,
      sourceUrl,
      getHeader(response, 'content-type') ?? '',
    );

    if (parsed.rows.length === 0) {
      throw new Error('ZIP dataset contained no usable rows');
    }

    const sourceVersion = parsed.sourceVersion ?? null;
    const etag = metadata.etag ?? head?.etag ?? null;
    const lastModified = metadata.lastModified ?? head?.lastModified ?? null;

    if (prior?.source_content_hash === contentHash) {
      await recordSyncStatus(deps.sql, {
        sourceUrl,
        status: 'skipped',
        etag,
        lastModified,
        sourceVersion,
        contentHash,
        rowsImported: prior.rows_imported,
      });
      return result({
        checked: true,
        skipped: true,
        sourceUrl,
        sourceVersion,
        reason: 'content_hash_unchanged',
        rowsParsed: parsed.rows.length,
        rowsImported: prior.rows_imported,
        etag,
        lastModified,
        contentHash,
      });
    }

    const rowsImported = await replaceZipCodes(deps.sql, {
      rows: parsed.rows,
      sourceUrl,
      etag,
      lastModified,
      sourceVersion,
      contentHash,
    });

    return result({
      checked: true,
      imported: true,
      sourceUrl,
      sourceVersion,
      rowsParsed: parsed.rows.length,
      rowsImported,
      etag,
      lastModified,
      contentHash,
    });
  } catch (error) {
    try {
      await recordSyncStatus(deps.sql, {
        sourceUrl,
        status: 'failed',
        etag: prior?.source_etag ?? null,
        lastModified: prior?.source_last_modified ?? null,
        sourceVersion: prior?.source_version ?? null,
        contentHash: prior?.source_content_hash ?? null,
        rowsImported: prior?.rows_imported ?? 0,
        error: error instanceof Error ? error.message : String(error),
      });
    } catch (recordError) {
      console.error('[zip-code-sync] failed to record sync failure', {
        error: recordError,
      });
    }
    throw error;
  }
}
