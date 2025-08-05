import ExcelJS from 'exceljs';
import { saveAs } from 'file-saver';
import { format } from 'date-fns';
import {
  GridItemEvent,
  ItemEvent,
  ItemEventHeader,
  Account,
} from '@/features/budget-tracker/types';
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
    } catch (err) {
      console.log(
        'Native file save cancelled or failed, falling back to download',
      );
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
    accounts: Account[],
    budgetName: string,
    activeColumns: DataGridColumn[],
    currency: string = 'USD',
  ): Promise<void> {
    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet(budgetName);

    // Build columns based on active columns
    const columns = this.buildExcelColumnsFromEvents(activeColumns, accounts);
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
    headerRow.eachCell((cell) => {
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
    let dataRowIndex = 0;

    itemEvents.forEach((event) => {
      if (isItemEventHeader(event)) {
        const headerEvent = event as ItemEventHeader;

        // Add header row with title
        const headerRow = worksheet.addRow({
          nm: headerEvent.nm,
        });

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

        headerRow.eachCell((cell) => {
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
        const subHeaderRow = worksheet.addRow({
          nm: `Income: ${NumberUtils.formatCurrency(headerEvent.inc, currency)} | Expenses: ${NumberUtils.formatCurrency(headerEvent.exp, currency)} | Difference: ${NumberUtils.formatCurrency(headerEvent.diff, currency)}`,
        });

        // Style subheader row
        subHeaderRow.font = { bold: true, color: { argb: 'FF000000' } }; // Black text
        subHeaderRow.alignment = { horizontal: 'left', vertical: 'middle' };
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

        subHeaderRow.eachCell((cell) => {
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
          accounts,
          currency,
        );
        const excelRow = worksheet.addRow(rowData);

        // Alternate row coloring - only apply to cells with data
        // if (dataRowIndex % 2 === 0) {
        //   excelRow.eachCell({ includeEmpty: false }, (cell) => {
        //     cell.fill = {
        //       type: 'pattern',
        //       pattern: 'solid',
        //       fgColor: { argb: 'FFF2F2F2' },
        //     };
        //   });
        // }
        dataRowIndex++;
      }
    });

    // Auto-fit columns based on content
    worksheet.columns.forEach((column, colIndex) => {
      let maxLength = 0;

      // Check header length
      if (column.header) {
        const headerStr = Array.isArray(column.header)
          ? column.header[0]
          : column.header;
        maxLength = headerStr ? headerStr.toString().length : 0;
      }

      // Check all cells in the column, starting from row 2 (after headers)
      worksheet.eachRow((row, rowNumber) => {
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
        // Date columns
        column.width = 12;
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
    worksheet.eachRow((row, rowNumber) => {
      // Skip the first row (column headers) and any header rows
      const metadata = rowMetadata.get(rowNumber);
      if (rowNumber === 1 || metadata?.isHeader) {
        return;
      }

      let hasWrappedText = false;
      row.eachCell((cell) => {
        if (cell.alignment?.wrapText) {
          hasWrappedText = true;
        }
      });

      if (hasWrappedText && row.getCell(1).value) {
        const text = row.getCell(1).value?.toString() || '';
        const totalWidth = worksheet.columns.reduce(
          (sum, col) => sum + (col.width || 15),
          0,
        );
        const charsPerLine = totalWidth * 7;
        const lines = Math.ceil(text.length / charsPerLine);
        row.height = Math.max(15 * lines, 20);
      }
    });

    const buffer = await workbook.xlsx.writeBuffer();
    const fileName = `${budgetName}_planner_${format(new Date(), 'yyyy-MM-dd')}.xlsx`;

    await saveFile(
      buffer,
      fileName,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
  }

  async exportPlannerToCSV(
    itemEvents: GridItemEvent[],
    accounts: Account[],
    budgetName: string,
    activeColumns: DataGridColumn[],
    currency: string = 'USD',
  ): Promise<void> {
    const csv = this.generateCSVFromEvents(
      itemEvents,
      accounts,
      activeColumns,
      currency,
    );
    const fileName = `${budgetName}_planner_${format(new Date(), 'yyyy-MM-dd')}.csv`;

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    await saveFile(blob, fileName, 'text/csv');
  }

  private buildExcelColumnsFromEvents(
    activeColumns: DataGridColumn[],
    accounts: Account[],
  ): Partial<ExcelJS.Column>[] {
    const columns: Partial<ExcelJS.Column>[] = [];

    activeColumns.forEach((col) => {
      let header = col.headerName || col.key;
      let key = col.key;

      // For tot columns, extract the account name from the field
      if (col.key === 'tot' && col.field) {
        const parts = col.field.split('.');
        if (parts.length > 1) {
          const index = parseInt(parts[1]);
          if (index < accounts.length) {
            header = accounts[index].nm;
            key = `tot_${index}`;
          } else {
            header = 'Total';
            key = 'tot_total';
          }
        }
      }

      columns.push({
        header: header,
        key: key,
      });
    });

    return columns;
  }

  private buildRowDataFromEvent(
    itemEvent: ItemEvent,
    activeColumns: DataGridColumn[],
    accounts: Account[],
    currency: string,
  ): any {
    const data: any = {};

    activeColumns.forEach((col) => {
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
          data[col.key] = itemEvent.item.category.typ === 'I' ? 'Income' : 'Expense';
          break;
        case 'sts':
          data[col.key] = itemEvent.stsFormatted || '';
          break;
        case 'due':
          data[col.key] = itemEvent.dueOn
            ? format(itemEvent.dueOn.toDate(), 'MM/dd/yyyy')
            : '';
          break;
        case 'pay':
          data[col.key] = format(itemEvent.payOn.toDate(), 'MM/dd/yyyy');
          break;
        case 'auto':
          data[col.key] = itemEvent.item.auto ? 'Yes' : 'No';
          break;
        case 'amt':
          data[col.key] = NumberUtils.currencyToMajorUnits(
            itemEvent.amt,
            currency,
          );
          break;
        case 'tot':
          // Handle total columns
          if (col.field) {
            const parts = col.field.split('.');
            if (parts.length > 1) {
              const index = parseInt(parts[1]);
              if (index < itemEvent.totals.length) {
                const key =
                  index < accounts.length ? `tot_${index}` : 'tot_total';
                data[key] = NumberUtils.currencyToMajorUnits(
                  itemEvent.totals[index].bal,
                  currency,
                );
              }
            }
          }
          break;
      }
    });

    return data;
  }

  private generateCSVFromEvents(
    itemEvents: GridItemEvent[],
    accounts: Account[],
    activeColumns: DataGridColumn[],
    currency: string,
  ): string {
    const rows: string[] = [];

    // Build headers
    const headers = activeColumns.map((col) => {
      if (col.key === 'tot' && col.field) {
        const parts = col.field.split('.');
        if (parts.length > 1) {
          const index = parseInt(parts[1]);
          if (index < accounts.length) {
            return this.escapeCSV(accounts[index].nm);
          } else {
            return 'Total';
          }
        }
      }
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
          accounts,
          currency,
        );

        const values = activeColumns.map((col) => {
          let value = '';

          if (col.key === 'tot' && col.field) {
            const parts = col.field.split('.');
            if (parts.length > 1) {
              const index = parseInt(parts[1]);
              const key =
                index < accounts.length ? `tot_${index}` : 'tot_total';
              value = rowData[key] || '';
            }
          } else {
            value = rowData[col.key] || '';
          }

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
