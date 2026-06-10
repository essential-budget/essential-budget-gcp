import { saveAs } from 'file-saver';
import { format } from 'date-fns';
import { DateUtils, DateFormatType, TimeUnit } from '@my-eb-app/shared';
import type { Cell, Row, Column } from 'exceljs';
import {
  GridItemEvent,
  ItemEvent,
  ItemEventHeader,
  Account,
  HistoryItem,
} from '@my-eb-app/shared/types/budget-tracker';
import { DataGridColumn } from '@/core/components/DataGrid';
import { NumberUtils } from '@/core/utils/NumberUtils';

// Type guard to check if an item is a header
const isItemEventHeader = (event: GridItemEvent): event is ItemEventHeader => {
  return 'header' in event && event.header === true;
};

async function saveFile(
  data: Blob | ArrayBuffer,
  fileName: string,
  mimeType: string,
): Promise<void> {
  if ('showSaveFilePicker' in window) {
    try {
      const handle = await (window as any).showSaveFilePicker({
        suggestedName: fileName,
        types: [
          {
            description: fileName.endsWith('.xlsx') ? 'Excel file' : 'CSV file',
            accept: {
              [mimeType]: [fileName.endsWith('.xlsx') ? '.xlsx' : '.csv'],
            },
          },
        ],
      });
      const writable = await handle.createWritable();
      await writable.write(data);
      await writable.close();
      return;
    } catch {
      // Native file save cancelled or failed, falling back to download
    }
  }

  const blob =
    data instanceof Blob ? data : new Blob([data], { type: mimeType });
  saveAs(blob, fileName);
}

export class ExportService {
  private static instance: ExportService;

  private constructor() {}

  public static getInstance(): ExportService {
    if (!ExportService.instance) {
      ExportService.instance = new ExportService();
    }
    return ExportService.instance;
  }

  async exportPlannerToExcel(
    itemEvents: GridItemEvent[],
    accounts: Account[], // Kept for API compatibility
    budgetName: string,
    activeColumns: DataGridColumn[],
    currency: string = 'USD',
    dateFormat: DateFormatType = 'short',
  ): Promise<void> {
    void accounts; // Accounts data is now extracted from activeColumns
    // Lazy load ExcelJS only when export is triggered
    // Import as namespace to handle UMD module in browser
    const ExcelJS = await import('exceljs');

    // Handle different module formats (ESM vs CommonJS/UMD)
    // In dev/Node: ExcelJS.default exists and has Workbook
    // In prod/browser with Vite: ExcelJS directly has Workbook
    const ExcelModule = (ExcelJS as any).default || ExcelJS;

    if (!ExcelModule || !ExcelModule.Workbook) {
      console.error('ExcelJS module structure:', {
        hasDefault: !!(ExcelJS as any).default,
        keys: Object.keys(ExcelJS),
        ExcelModule,
      });
      throw new Error(
        'Failed to load ExcelJS library - Workbook not found. Please try refreshing the page.',
      );
    }

    const workbook = new ExcelModule.Workbook();
    const worksheet = workbook.addWorksheet(budgetName);

    // Build columns based on active columns
    const columns = this.buildExcelColumnsFromEvents(activeColumns);
    worksheet.columns = columns;

    // Add header row with column names and styling
    const headerRow = worksheet.getRow(1);
    headerRow.values = columns.map((col) => {
      const header = col.header;
      return Array.isArray(header) ? header[0] || '' : header || '';
    });
    headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    headerRow.alignment = { horizontal: 'center', vertical: 'middle' };
    headerRow.height = 25;

    // Apply steel blue background to header row
    headerRow.eachCell((cell: Cell) => {
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FF4682B4' }, // Steel blue
      };
      cell.border = {
        top: { style: 'thin' },
        left: { style: 'thin' },
        bottom: { style: 'thin' },
        right: { style: 'thin' },
      };
    });

    // Track row metadata for each row we add
    const rowMetadata: Map<number, { isHeader: boolean }> = new Map();

    // Process events and add rows
    itemEvents.forEach((event) => {
      if (isItemEventHeader(event)) {
        const headerEvent = event as ItemEventHeader;

        // Add header row with title
        // Use the first column's key to ensure the text appears
        const firstColumnKey =
          columns.length > 0 && columns[0].key ? columns[0].key : 'nm';
        const headerRowData: any = {};
        headerRowData[firstColumnKey] = headerEvent.nm;
        const headerRow = worksheet.addRow(headerRowData);

        // Style header row
        headerRow.font = { bold: true, color: { argb: 'FF000000' } }; // Black text
        headerRow.alignment = { horizontal: 'left', vertical: 'middle' };
        headerRow.height = 15; // Reduced height
        rowMetadata.set(headerRow.number, { isHeader: true });

        // Merge cells and add background
        const lastColIndex = worksheet.columns.length;
        if (lastColIndex > 1) {
          worksheet.mergeCells(
            headerRow.number,
            1,
            headerRow.number,
            lastColIndex,
          );
        }

        headerRow.eachCell((cell: Cell) => {
          cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: 'FFCCCCCC' }, // Grey background
          };
          cell.border = {
            top: { style: 'thin' },
            left: { style: 'thin' },
            bottom: undefined, // No bottom border
            right: { style: 'thin' },
          };
        });

        // Add subheader row with Income/Expenses/Difference
        const subHeaderRow = worksheet.addRow({});

        // Create rich text for the subheader with colored difference
        const incomeText = `Income: ${NumberUtils.formatCurrency(headerEvent.inc, currency)}`;
        const expenseText = ` | Expenses: ${NumberUtils.formatCurrency(headerEvent.exp, currency)}`;
        const differenceLabel = ` | Difference: `;
        const differenceValue = NumberUtils.formatCurrency(
          headerEvent.diff,
          currency,
        );

        // Build rich text array
        const richText: any[] = [
          {
            text: incomeText,
            font: { bold: true, color: { argb: 'FF000000' } },
          },
          {
            text: expenseText,
            font: { bold: true, color: { argb: 'FF000000' } },
          },
          {
            text: differenceLabel,
            font: { bold: true, color: { argb: 'FF000000' } },
          },
          {
            text: differenceValue,
            font: {
              bold: true,
              color: { argb: headerEvent.diff < 0 ? 'FFFF0000' : 'FF000000' }, // Red if negative, black otherwise
            },
          },
        ];

        // Set rich text in the first cell
        const firstCell = subHeaderRow.getCell(1);
        firstCell.value = { richText };
        firstCell.alignment = { horizontal: 'left', vertical: 'middle' };
        subHeaderRow.height = 15; // Reduced height
        rowMetadata.set(subHeaderRow.number, { isHeader: true });

        if (lastColIndex > 1) {
          worksheet.mergeCells(
            subHeaderRow.number,
            1,
            subHeaderRow.number,
            lastColIndex,
          );
        }

        subHeaderRow.eachCell((cell: Cell) => {
          cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: 'FFCCCCCC' }, // Grey background
          };
          cell.border = {
            top: undefined, // No top border
            left: { style: 'thin' },
            bottom: { style: 'thin' },
            right: { style: 'thin' },
          };
        });
      } else {
        // Add data row
        const itemEvent = event as ItemEvent;
        const rowData = this.buildRowDataFromEvent(
          itemEvent,
          activeColumns,
          currency,
          dateFormat,
        );
        const excelRow = worksheet.addRow(rowData);

        // Apply red color to negative numbers
        activeColumns.forEach((col, colIndex) => {
          // Check for amount column and total columns with negative values
          if (col.key === 'amt' || col.key.startsWith('tot_')) {
            const cell = excelRow.getCell(colIndex + 1);
            const value = rowData[col.key];
            if (typeof value === 'number' && value < 0) {
              cell.font = { color: { argb: 'FFFF0000' } }; // Red color for negative numbers
            }
          }
        });
      }
    });

    // Auto-fit columns based on content
    worksheet.columns.forEach((column: Partial<Column>, colIndex: number) => {
      let maxLength = 0;

      // Check header length
      if (column.header) {
        const headerStr = Array.isArray(column.header)
          ? column.header[0]
          : column.header;
        maxLength = headerStr ? headerStr.toString().length : 0;
      }

      // Check all cells in the column, starting from row 2 (after headers)
      worksheet.eachRow((row: Row, rowNumber: number) => {
        if (rowNumber > 1) {
          // Skip the header row
          const cell = row.getCell(colIndex + 1);
          if (cell.value !== null && cell.value !== undefined) {
            const cellValue = cell.value.toString();
            const cellLength = cellValue.length;

            if (cellLength > maxLength) {
              maxLength = cellLength;
            }
          }
        }
      });

      // Set column width based on content
      // Add small padding, with reasonable min/max
      if (column.key === 'nm') {
        // Name column typically needs more space
        column.width = Math.min(Math.max(15, maxLength + 2), 40);
      } else if (column.key === 'amt' || column.key?.startsWith('tot')) {
        // Currency columns
        column.width = Math.min(Math.max(12, maxLength + 1), 18);
      } else if (column.key === 'due' || column.key === 'pay') {
        // Date columns - needs more space for ranges
        column.width = Math.min(Math.max(12, maxLength + 2), 25);
      } else if (column.key === 'auto') {
        // Yes/No column
        column.width = 8;
      } else if (column.key === 'sts') {
        // Status column
        column.width = Math.min(Math.max(10, maxLength + 1), 15);
      } else {
        // Other columns
        column.width = Math.min(Math.max(10, maxLength + 1), 25);
      }
    });

    // Auto-fit row heights for wrapped text (skip column headers and section headers)
    worksheet.eachRow((row: Row, rowNumber: number) => {
      // Skip the first row (column headers) and any header rows
      const metadata = rowMetadata.get(rowNumber);
      if (rowNumber === 1 || metadata?.isHeader) {
        return;
      }

      let hasWrappedText = false;
      row.eachCell((cell: Cell) => {
        if (cell.alignment?.wrapText) {
          hasWrappedText = true;
        }
      });

      if (hasWrappedText && row.getCell(1).value) {
        const text = row.getCell(1).value?.toString() || '';
        const totalWidth = worksheet.columns.reduce(
          (sum: number, col: Partial<Column>) =>
            sum + ((col.width as number) || 15),
          0,
        );
        const charsPerLine = totalWidth * 7;
        const lines = Math.ceil(text.length / charsPerLine);
        row.height = Math.max(15 * lines, 20);
      }
    });

    if (!workbook || !workbook.xlsx || !workbook.xlsx.writeBuffer) {
      throw new Error('Workbook not properly initialized');
    }
    const buffer = await workbook.xlsx.writeBuffer();
    const fileName = `${budgetName}_planner_${format(DateUtils.toDateAtNoon(new Date()), 'yyyy-MM-dd')}.xlsx`;

    await saveFile(
      buffer,
      fileName,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
  }

  async exportPlannerToCSV(
    itemEvents: GridItemEvent[],
    accounts: Account[], // Kept for API compatibility
    budgetName: string,
    activeColumns: DataGridColumn[],
    currency: string = 'USD',
    dateFormat: DateFormatType = 'short',
  ): Promise<void> {
    void accounts; // Accounts data is now extracted from activeColumns
    const csv = this.generateCSVFromEvents(
      itemEvents,
      activeColumns,
      currency,
      dateFormat,
    );
    const fileName = `${budgetName}_planner_${format(DateUtils.toDateAtNoon(new Date()), 'yyyy-MM-dd')}.csv`;

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    await saveFile(blob, fileName, 'text/csv');
  }

  async exportHistoryToExcel(
    historyItems: HistoryItem[],
    budgetName: string,
    activeColumns: DataGridColumn[],
    currency: string = 'USD',
    dateFormat: DateFormatType = 'short',
  ): Promise<void> {
    const ExcelJS = await import('exceljs');
    const ExcelModule = (ExcelJS as any).default || ExcelJS;

    if (!ExcelModule || !ExcelModule.Workbook) {
      throw new Error(
        'Failed to load ExcelJS library - Workbook not found. Please try refreshing the page.',
      );
    }

    const workbook = new ExcelModule.Workbook();
    const worksheet = workbook.addWorksheet('History Log');

    // Build columns based on active columns
    const columns = this.buildHistoryExcelColumns(activeColumns);
    worksheet.columns = columns;

    // Add header row with column names and styling
    const headerRow = worksheet.getRow(1);
    headerRow.values = columns.map((col) => {
      const header = col.header;
      return Array.isArray(header) ? header[0] || '' : header || '';
    });
    headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    headerRow.alignment = { horizontal: 'center', vertical: 'middle' };
    headerRow.height = 25;

    // Apply steel blue background to header row
    headerRow.eachCell((cell: Cell) => {
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FF4682B4' }, // Steel blue
      };
      cell.border = {
        top: { style: 'thin' },
        left: { style: 'thin' },
        bottom: { style: 'thin' },
        right: { style: 'thin' },
      };
    });

    // Add data rows
    historyItems.forEach((item) => {
      const rowData = this.buildHistoryRowData(
        item,
        activeColumns,
        currency,
        dateFormat,
      );
      const excelRow = worksheet.addRow(rowData);

      // Apply red color to negative amounts
      activeColumns.forEach((col, colIndex) => {
        if (col.key === 'amt') {
          const cell = excelRow.getCell(colIndex + 1);
          const value = rowData[col.key];
          if (typeof value === 'number' && value < 0) {
            cell.font = { color: { argb: 'FFFF0000' } };
          }
        }
      });
    });

    // Auto-fit columns based on content
    worksheet.columns.forEach((column: Partial<Column>, colIndex: number) => {
      let maxLength = 0;

      if (column.header) {
        const headerStr = Array.isArray(column.header)
          ? column.header[0]
          : column.header;
        maxLength = headerStr ? headerStr.toString().length : 0;
      }

      worksheet.eachRow((row: Row, rowNumber: number) => {
        if (rowNumber > 1) {
          const cell = row.getCell(colIndex + 1);
          if (cell.value !== null && cell.value !== undefined) {
            const cellValue = cell.value.toString();
            if (cellValue.length > maxLength) {
              maxLength = cellValue.length;
            }
          }
        }
      });

      if (column.key === 'nm') {
        column.width = Math.min(Math.max(15, maxLength + 2), 40);
      } else if (column.key === 'amt') {
        column.width = Math.min(Math.max(12, maxLength + 1), 18);
      } else if (
        column.key === 'due' ||
        column.key === 'dt' ||
        column.key === 'pd'
      ) {
        column.width = Math.min(Math.max(12, maxLength + 2), 20);
      } else if (column.key === 'sts') {
        column.width = Math.min(Math.max(10, maxLength + 1), 15);
      } else {
        column.width = Math.min(Math.max(10, maxLength + 1), 25);
      }
    });

    const buffer = await workbook.xlsx.writeBuffer();
    const fileName = `${budgetName}_history_${format(DateUtils.toDateAtNoon(new Date()), 'yyyy-MM-dd')}.xlsx`;

    await saveFile(
      buffer,
      fileName,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
  }

  async exportHistoryToCSV(
    historyItems: HistoryItem[],
    budgetName: string,
    activeColumns: DataGridColumn[],
    currency: string = 'USD',
    dateFormat: DateFormatType = 'short',
  ): Promise<void> {
    const csv = this.generateHistoryCSV(
      historyItems,
      activeColumns,
      currency,
      dateFormat,
    );
    const fileName = `${budgetName}_history_${format(DateUtils.toDateAtNoon(new Date()), 'yyyy-MM-dd')}.csv`;

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    await saveFile(blob, fileName, 'text/csv');
  }

  private buildHistoryExcelColumns(
    activeColumns: DataGridColumn[],
  ): Partial<Column>[] {
    return activeColumns.map((col) => {
      const columnDef: Partial<Column> = {
        header: col.headerName || col.key,
        key: col.key,
      };

      // Force text format for date columns
      if (col.key === 'due' || col.key === 'dt' || col.key === 'pd') {
        columnDef.style = { numFmt: '@' };
      }

      return columnDef;
    });
  }

  private buildHistoryRowData(
    item: HistoryItem,
    activeColumns: DataGridColumn[],
    currency: string,
    dateFormat: DateFormatType,
  ): Record<string, string | number> {
    const data: Record<string, string | number> = {};

    activeColumns.forEach((col) => {
      switch (col.key) {
        case 'sts':
          data[col.key] =
            item.sts === 'R'
              ? 'Resolved'
              : item.sts === 'D'
                ? 'Deleted'
                : 'Unknown';
          break;
        case 'nm':
          data[col.key] = item.nm;
          break;
        case 'amt':
          data[col.key] = NumberUtils.currencyToMajorUnits(item.amt, currency);
          break;
        case 'due':
          data[col.key] = item.due
            ? DateUtils.formatDate(item.due, dateFormat)
            : '';
          break;
        case 'pd':
          data[col.key] = item.pd
            ? DateUtils.formatDate(item.pd, dateFormat)
            : '';
          break;
        case 'dt':
          data[col.key] = item.dt
            ? DateUtils.formatDate(item.dt, dateFormat)
            : '';
          break;
        case 'actNm':
          data[col.key] = item.actNm || '';
          break;
        case 'catNm':
          data[col.key] = item.catNm || '';
          break;
        case 'des':
          data[col.key] = item.des || '';
          break;
        default:
          // For any other columns, try to get the value from the item
          if (col.key in item) {
            const value = (item as Record<string, unknown>)[col.key];
            data[col.key] =
              value !== null && value !== undefined ? String(value) : '';
          }
          break;
      }
    });

    return data;
  }

  private generateHistoryCSV(
    historyItems: HistoryItem[],
    activeColumns: DataGridColumn[],
    currency: string,
    dateFormat: DateFormatType,
  ): string {
    const rows: string[] = [];

    // Build headers
    const headers = activeColumns.map((col) => {
      return this.escapeCSV(col.headerName || col.key);
    });
    rows.push(headers.join(','));

    // Add data rows
    historyItems.forEach((item) => {
      const rowData = this.buildHistoryRowData(
        item,
        activeColumns,
        currency,
        dateFormat,
      );

      const values = activeColumns.map((col) => {
        const value = rowData[col.key] ?? '';
        return typeof value === 'string'
          ? this.escapeCSV(value)
          : String(value);
      });

      rows.push(values.join(','));
    });

    return rows.join('\n');
  }

  private buildExcelColumnsFromEvents(
    activeColumns: DataGridColumn[],
  ): Partial<Column>[] {
    const columns: Partial<Column>[] = [];

    activeColumns.forEach((col) => {
      let header = col.headerName || col.key;
      let key = col.key;

      // For tot columns that start with tot_, extract account name from key
      if (col.key.startsWith('tot_')) {
        // Key format is like: tot_0_AccountName or tot_1_CheckingAccount
        const parts = col.key.split('_');
        if (parts.length >= 2) {
          // Use the headerName which contains the actual account name
          header = col.headerName || 'Total';
          key = col.key; // Keep the original key for mapping
        }
      }

      const columnDef: Partial<Column> = {
        header: header,
        key: key,
      };

      // Force text format for date columns to avoid Excel warnings about 2-digit years
      if (key === 'due' || key === 'pay') {
        columnDef.style = { numFmt: '@' };
      }

      columns.push(columnDef);
    });

    return columns;
  }

  private buildRowDataFromEvent(
    itemEvent: ItemEvent,
    activeColumns: DataGridColumn[],
    currency: string,
    dateFormat: DateFormatType,
  ): any {
    const data: any = {};

    activeColumns.forEach((col) => {
      // Handle running total columns
      if (col.key.startsWith('tot_')) {
        // Extract the field path to get the total index
        if (col.field) {
          const parts = col.field.split('.');
          if (parts.length > 1) {
            const index = parseInt(parts[1]);
            if (index < itemEvent.totals.length) {
              const totalEntry = itemEvent.totals[index];
              const isSourceAccount =
                totalEntry.nm === itemEvent.item?.account?.nm;
              const isTransferDestination =
                itemEvent.item?.category?.typ === 'T' &&
                itemEvent.item?.xfr === totalEntry.id;

              // Show running total if this is the source account OR the transfer destination
              if (isSourceAccount || isTransferDestination) {
                data[col.key] = NumberUtils.currencyToMajorUnits(
                  totalEntry.bal,
                  currency,
                );
              }
              // Otherwise leave the cell empty (don't set data[col.key])
            }
          }
        }
        return;
      }

      switch (col.key) {
        case 'nm':
          data[col.key] = itemEvent.displayName;
          break;
        case 'catNm':
          data[col.key] = itemEvent.item.category.nm;
          break;
        case 'actNm':
          data[col.key] = itemEvent.item.account?.nm || 'No Account';
          break;
        case 'typ':
          data[col.key] =
            itemEvent.item.category.typ === 'I'
              ? 'Income'
              : itemEvent.item.category.typ === 'T'
                ? 'Transfer'
                : 'Expense';
          break;
        case 'sts':
          data[col.key] = itemEvent.stsFormatted || '';
          break;
        case 'due': {
          const hasMoved =
            itemEvent?.adj !== 0 &&
            itemEvent?.adj !== undefined &&
            itemEvent?.adj !== null;

          if (
            itemEvent.item.trk &&
            itemEvent.periodStart &&
            itemEvent.periodEnd
          ) {
            if (hasMoved && itemEvent.payOn) {
              // Logic for moved tracking items (recalculate period)
              const originalPeriodStart = DateUtils.toDateAtNoon(
                itemEvent.periodStart,
              );
              const originalPeriodEnd = DateUtils.toDateAtNoon(
                itemEvent.periodEnd,
              );

              const periodLengthMs =
                originalPeriodEnd.getTime() - originalPeriodStart.getTime();
              const periodLengthDays = Math.round(
                periodLengthMs / (1000 * 60 * 60 * 24),
              );

              // Use payOn as the new start
              const normalizedPayOnDate = DateUtils.toDateAtNoon(
                itemEvent.payOn,
              );
              const newPeriodStart = normalizedPayOnDate;
              const newPeriodEnd = DateUtils.addTime(
                normalizedPayOnDate,
                periodLengthDays,
                TimeUnit.Day,
              );

              data[col.key] = DateUtils.formatCompactDateRange(
                newPeriodStart,
                newPeriodEnd,
                dateFormat,
              );
            } else {
              const start = DateUtils.toDateAtNoon(itemEvent.periodStart);
              const end = DateUtils.toDateAtNoon(itemEvent.periodEnd);
              data[col.key] = DateUtils.formatCompactDateRange(
                start,
                end,
                dateFormat,
              );
            }
          } else if (hasMoved) {
            // If moved and not a tracked period, use payOn
            data[col.key] = itemEvent.payOn
              ? DateUtils.formatDate(itemEvent.payOn, dateFormat)
              : '';
          } else {
            // Otherwise use dueOn
            data[col.key] = itemEvent.dueOn
              ? DateUtils.formatDate(itemEvent.dueOn, dateFormat)
              : '';
          }
          break;
        }
        case 'pay':
          data[col.key] = DateUtils.formatDate(itemEvent.payOn, dateFormat);
          break;
        case 'auto':
          data[col.key] = itemEvent.item.auto ? 'Yes' : 'No';
          break;
        case 'amt':
          data[col.key] = NumberUtils.currencyToMajorUnits(
            itemEvent.effAmt,
            currency,
          );
          break;
      }
    });

    return data;
  }

  private generateCSVFromEvents(
    itemEvents: GridItemEvent[],
    activeColumns: DataGridColumn[],
    currency: string,
    dateFormat: DateFormatType,
  ): string {
    const rows: string[] = [];

    // Build headers - use the headerName from columns which already has account names
    const headers = activeColumns.map((col) => {
      return this.escapeCSV(col.headerName || col.key);
    });
    rows.push(headers.join(','));

    // Add data rows
    itemEvents.forEach((event) => {
      if (!isItemEventHeader(event)) {
        const itemEvent = event as ItemEvent;
        const rowData = this.buildRowDataFromEvent(
          itemEvent,
          activeColumns,
          currency,
          dateFormat,
        );

        const values = activeColumns.map((col) => {
          const value = rowData[col.key] || '';
          return typeof value === 'string'
            ? this.escapeCSV(value)
            : String(value);
        });

        rows.push(values.join(','));
      }
    });

    return rows.join('\n');
  }

  private escapeCSV(value: string): string {
    if (value.includes(',') || value.includes('"') || value.includes('\n')) {
      return `"${value.replace(/"/g, '""')}"`;
    }
    return value;
  }
}

// Export interfaces that are no longer needed
export interface PlannerGridData {
  rows: PlannerRow[];
  accounts: Account[];
  totalBalance: number;
}

export interface PlannerRow {
  date: Date;
  displayName: string;
  category: string;
  accountName: string;
  status: string;
  dueDate: string;
  payDate: string;
  autoPay: boolean;
  amount: number;
  accountBalances: Record<string, number>;
  totalBalance: number;
}

export interface PlannerHeaderRow {
  id: string;
  nm: string;
  inc: number;
  exp: number;
  diff: number;
}

export interface ColumnVisibility {
  nm: boolean;
  catNm: boolean;
  actNm: boolean;
  sts: boolean;
  due: boolean;
  pay: boolean;
  auto: boolean;
  amt: boolean;
  tot: boolean;
  accounts: Record<string, boolean>;
}
