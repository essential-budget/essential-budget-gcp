import { NumberUtils } from '@my-eb-app/shared';
import {
  consultantTypeLabel,
  type ConsultantEquity,
} from '@my-eb-app/admin-shared';
import { CONSULTANT_STRINGS } from '@/app/(app)/consultants/strings';

const USD = 'USD';

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/** The operator's current calendar month as `YYYY-MM-DD` bounds. */
export function calendarMonthRange(now: Date = new Date()): {
  from: string;
  to: string;
} {
  const year = now.getFullYear();
  const month = now.getMonth();
  const from = `${year}-${pad(month + 1)}-01`;
  const last = new Date(year, month + 1, 0).getDate();
  return { from, to: `${year}-${pad(month + 1)}-${pad(last)}` };
}

function csvField(value: string): string {
  if (/[",\n\r]/.test(value)) return `"${value.replaceAll('"', '""')}"`;
  return value;
}

function dollars(cents: number): string {
  return NumberUtils.currencyToMajorUnits(cents, USD).toFixed(2);
}

function contractEnd(endsOn: string | null): string {
  return endsOn ?? CONSULTANT_STRINGS.list.open;
}

function slug(name: string): string {
  const trimmed = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return trimmed.length > 0 ? trimmed : 'consultant';
}

export function statementFilename(
  equity: ConsultantEquity,
  extension: 'csv' | 'html',
): string {
  return `${slug(equity.consultantName)}-${equity.consultantType.replaceAll('_', '-')}-equity-${equity.rangeFrom}-${equity.rangeTo}.${extension}`;
}

/** Consultant-facing CSV: no cost internals, no subscriber emails. */
export function statementCsv(equity: ConsultantEquity): string {
  const header = [
    'Consultant',
    'Type',
    'Contract start',
    'Contract end',
    'Equity percent',
    'Report from',
    'Report to',
    'Subscriptions in book',
    'Profit USD',
    'Amount owed USD',
  ];
  const row = [
    equity.consultantName,
    consultantTypeLabel(equity.consultantType),
    equity.contractStartsOn,
    contractEnd(equity.contractEndsOn),
    String(equity.equityPercent),
    equity.rangeFrom,
    equity.rangeTo,
    String(equity.bookSubscriptions),
    dollars(equity.profitCents),
    dollars(equity.equityOwedCents),
  ];
  return `${header.map(csvField).join(',')}\n${row.map(csvField).join(',')}\n`;
}

/** Printable HTML the operator can attach to an email. */
export function statementHtml(equity: ConsultantEquity): string {
  const owed = NumberUtils.formatCurrency(equity.equityOwedCents, USD);
  const profit = NumberUtils.formatCurrency(equity.profitCents, USD);
  const rows: Array<[string, string]> = [
    [
      CONSULTANT_STRINGS.statement.type,
      consultantTypeLabel(equity.consultantType),
    ],
    [
      CONSULTANT_STRINGS.statement.contract,
      `${equity.contractStartsOn} – ${contractEnd(equity.contractEndsOn)}`,
    ],
    [CONSULTANT_STRINGS.statement.percent, `${equity.equityPercent}%`],
    [
      CONSULTANT_STRINGS.statement.period,
      `${equity.rangeFrom} – ${equity.rangeTo}`,
    ],
    [CONSULTANT_STRINGS.statement.book, String(equity.bookSubscriptions)],
    [CONSULTANT_STRINGS.statement.profit, profit],
    [CONSULTANT_STRINGS.statement.owed, owed],
  ];
  const body = rows
    .map(
      ([label, value]) =>
        `<tr><th scope="row">${escapeHtml(label)}</th><td>${escapeHtml(value)}</td></tr>`,
    )
    .join('');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<title>${escapeHtml(CONSULTANT_STRINGS.statement.htmlTitle)}</title>
</head>
<body>
<h1>${escapeHtml(CONSULTANT_STRINGS.statement.htmlTitle)}</h1>
<p>${escapeHtml(CONSULTANT_STRINGS.statement.htmlLead)}</p>
<p><strong>${escapeHtml(equity.consultantName)}</strong></p>
<table>${body}</table>
</body>
</html>
`;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function downloadTextFile(
  filename: string,
  contents: string,
  mime: string,
): void {
  const blob = new Blob([contents], { type: mime });
  const href = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = href;
  link.download = filename;
  link.rel = 'noopener';
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(href);
}
