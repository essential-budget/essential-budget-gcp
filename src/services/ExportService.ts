import ExcelJS from 'exceljs';
import { format } from 'date-fns';
import { saveFile } from '../utils/fileSaver';
import type { Account, ItemEvent } from '../features/budget-tracker/types';

export interface PlannerGridData {
  rows: PlannerRow[];
  accounts: Account[];
  totalBalance: number;
}

export interface PlannerRow {
  date: Date;
  dayOfWeek: string;
  description: string;
  type: 'Income' | 'Expense' | 'Transfer';
  category: string;
  amount: number;
  accountBalances: Record<string, number>;
  totalBalance: number;
}

export interface ColumnVisibility {
  date: boolean;
  dayOfWeek: boolean;
  description: boolean;
  type: boolean;
  category: boolean;
  amount: boolean;
  accounts: Record<string, boolean>;
  totalBalance: boolean;
}

export class ExportService {
  async exportPlannerToExcel(
    plannerData: PlannerGridData,
    budgetName: string,
    visibleColumns: ColumnVisibility
  ): Promise<void> {
    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet('Planner');
    
    const columns = this.buildExcelColumns(plannerData, visibleColumns);
    worksheet.columns = columns;
    
    const headerRow = worksheet.getRow(1);
    headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    headerRow.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF4472C4' }
    };
    headerRow.alignment = { vertical: 'middle', horizontal: 'center' };
    headerRow.height = 25;
    
    plannerData.rows.forEach((row, index) => {
      const rowData = this.buildRowData(row, visibleColumns, plannerData.accounts);
      const excelRow = worksheet.addRow(rowData);
      
      this.formatDataRow(excelRow, row, visibleColumns, columns);
      
      if (index % 2 === 0) {
        excelRow.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: 'FFF2F2F2' }
        };
      }
    });
    
    this.applyColumnFormatting(worksheet, columns);
    
    worksheet.views = [{
      state: 'frozen',
      xSplit: visibleColumns.date ? 1 : 0,
      ySplit: 1
    }];
    
    worksheet.columns.forEach(column => {
      let maxLength = 0;
      column.eachCell!({ includeEmpty: true }, (cell) => {
        const columnLength = cell.value ? cell.value.toString().length : 10;
        if (columnLength > maxLength) {
          maxLength = columnLength;
        }
      });
      column.width = Math.min(maxLength + 2, 50);
    });
    
    const buffer = await workbook.xlsx.writeBuffer();
    const fileName = `${budgetName}_planner_${format(new Date(), 'yyyy-MM-dd')}.xlsx`;
    
    await saveFile(buffer, fileName, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  }
  
  async exportPlannerToCSV(
    plannerData: PlannerGridData,
    budgetName: string,
    visibleColumns: ColumnVisibility
  ): Promise<void> {
    const csv = this.generateCSV(plannerData, visibleColumns);
    const fileName = `${budgetName}_planner_${format(new Date(), 'yyyy-MM-dd')}.csv`;
    
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    await saveFile(blob, fileName, 'text/csv');
  }
  
  private buildExcelColumns(data: PlannerGridData, visibility: ColumnVisibility): Partial<ExcelJS.Column>[] {
    const columns: Partial<ExcelJS.Column>[] = [];
    
    if (visibility.date) {
      columns.push({ header: 'Date', key: 'date', width: 12 });
    }
    if (visibility.dayOfWeek) {
      columns.push({ header: 'Day', key: 'dayOfWeek', width: 10 });
    }
    if (visibility.description) {
      columns.push({ header: 'Description', key: 'description', width: 30 });
    }
    if (visibility.type) {
      columns.push({ header: 'Type', key: 'type', width: 10 });
    }
    if (visibility.category) {
      columns.push({ header: 'Category', key: 'category', width: 15 });
    }
    if (visibility.amount) {
      columns.push({ header: 'Amount', key: 'amount', width: 12 });
    }
    
    data.accounts.forEach(account => {
      if (visibility.accounts[account.id]) {
        columns.push({ 
          header: account.nm, 
          key: `account_${account.id}`, 
          width: 15 
        });
      }
    });
    
    if (visibility.totalBalance) {
      columns.push({ header: 'Total Balance', key: 'totalBalance', width: 15 });
    }
    
    return columns;
  }
  
  private buildRowData(row: PlannerRow, visibility: ColumnVisibility, accounts: Account[]): any {
    const data: any = {};
    
    if (visibility.date) data.date = row.date;
    if (visibility.dayOfWeek) data.dayOfWeek = row.dayOfWeek;
    if (visibility.description) data.description = row.description;
    if (visibility.type) data.type = row.type;
    if (visibility.category) data.category = row.category;
    if (visibility.amount) data.amount = row.amount;
    
    accounts.forEach(account => {
      if (visibility.accounts[account.id]) {
        data[`account_${account.id}`] = row.accountBalances[account.id];
      }
    });
    
    if (visibility.totalBalance) data.totalBalance = row.totalBalance;
    
    return data;
  }
  
  private formatDataRow(
    row: ExcelJS.Row,
    data: PlannerRow,
    visibility: ColumnVisibility,
    columns: Partial<ExcelJS.Column>[]
  ): void {
    let colIndex = 1;
    
    if (visibility.date) {
      row.getCell(colIndex).numFmt = 'yyyy-mm-dd';
      colIndex++;
    }
    
    if (visibility.dayOfWeek) colIndex++;
    if (visibility.description) colIndex++;
    if (visibility.type) colIndex++;
    if (visibility.category) colIndex++;
    
    if (visibility.amount) {
      const amountCell = row.getCell(colIndex);
      amountCell.numFmt = '$#,##0.00';
      if (data.amount < 0) {
        amountCell.font = { color: { argb: 'FFFF0000' } };
      }
      colIndex++;
    }
    
    Object.keys(visibility.accounts).forEach(accountId => {
      if (visibility.accounts[accountId]) {
        const balanceCell = row.getCell(colIndex);
        if (data.accountBalances[accountId] !== undefined) {
          balanceCell.numFmt = '$#,##0.00';
          if (data.accountBalances[accountId] < 0) {
            balanceCell.font = { color: { argb: 'FFFF0000' } };
          }
        }
        colIndex++;
      }
    });
    
    if (visibility.totalBalance) {
      const totalCell = row.getCell(colIndex);
      totalCell.numFmt = '$#,##0.00';
      if (data.totalBalance < 0) {
        totalCell.font = { color: { argb: 'FFFF0000' } };
      }
    }
    
    row.eachCell((cell) => {
      cell.border = {
        top: { style: 'thin' },
        left: { style: 'thin' },
        bottom: { style: 'thin' },
        right: { style: 'thin' }
      };
    });
  }
  
  private applyColumnFormatting(worksheet: ExcelJS.Worksheet, columns: Partial<ExcelJS.Column>[]): void {
    columns.forEach((column, index) => {
      if (column.key === 'date') {
        worksheet.getColumn(index + 1).numFmt = 'yyyy-mm-dd';
      } else if (column.key === 'amount' || column.key === 'totalBalance' || column.key?.startsWith('account_')) {
        worksheet.getColumn(index + 1).numFmt = '$#,##0.00';
      }
    });
  }
  
  private generateCSV(data: PlannerGridData, visibility: ColumnVisibility): string {
    const rows: string[] = [];
    
    const headers: string[] = [];
    if (visibility.date) headers.push('Date');
    if (visibility.dayOfWeek) headers.push('Day');
    if (visibility.description) headers.push('Description');
    if (visibility.type) headers.push('Type');
    if (visibility.category) headers.push('Category');
    if (visibility.amount) headers.push('Amount');
    
    data.accounts.forEach(account => {
      if (visibility.accounts[account.id]) {
        headers.push(account.nm);
      }
    });
    
    if (visibility.totalBalance) headers.push('Total Balance');
    
    rows.push(headers.join(','));
    
    data.rows.forEach(row => {
      const values: string[] = [];
      
      if (visibility.date) {
        values.push(format(row.date, 'yyyy-MM-dd'));
      }
      if (visibility.dayOfWeek) {
        values.push(row.dayOfWeek);
      }
      if (visibility.description) {
        values.push(this.escapeCSV(row.description));
      }
      if (visibility.type) {
        values.push(row.type);
      }
      if (visibility.category) {
        values.push(this.escapeCSV(row.category));
      }
      if (visibility.amount) {
        values.push(row.amount.toFixed(2));
      }
      
      data.accounts.forEach(account => {
        if (visibility.accounts[account.id]) {
          const balance = row.accountBalances[account.id];
          values.push(balance !== undefined ? balance.toFixed(2) : '');
        }
      });
      
      if (visibility.totalBalance) {
        values.push(row.totalBalance.toFixed(2));
      }
      
      rows.push(values.join(','));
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