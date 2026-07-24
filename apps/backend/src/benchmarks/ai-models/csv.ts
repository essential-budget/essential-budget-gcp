export type CsvPrimitive = string | number | boolean | null;

export function encodeCsvPrimitive(value: CsvPrimitive): string {
  if (value === null) return '';
  const encoded = String(value);
  if (!/[",\r\n]/.test(encoded)) return encoded;
  return `"${encoded.replaceAll('"', '""')}"`;
}

export function serializeCsvRows(
  headers: readonly string[],
  rows: readonly Record<string, CsvPrimitive>[],
): string {
  const lines = [headers.map(encodeCsvPrimitive).join(',')];
  for (const row of rows) {
    lines.push(
      headers
        .map((header) => encodeCsvPrimitive(row[header] ?? null))
        .join(','),
    );
  }
  return `${lines.join('\r\n')}\r\n`;
}
