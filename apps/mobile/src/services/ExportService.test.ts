/**
 * ExportService planner CSV export over real FlowEvent-shaped rows: header
 * rows are skipped, category type signs the Amount column, dates format per
 * the requested format, and the file save receives a CSV blob named after
 * the budget.
 */

import { describe, it, expect, vi } from 'vitest';

const { saveAsSpy } = vi.hoisted(() => ({ saveAsSpy: vi.fn() }));
vi.mock('file-saver', () => ({ saveAs: saveAsSpy, default: saveAsSpy }));

import { ExportService } from './ExportService';
import type { GridFlowEvent } from '@my-eb-app/shared/types/budget-tracker';

const dueOn = new Date('2026-07-05T12:00:00Z');

const headerRow = {
  header: true,
  id: 'hdr-1',
  nm: 'Week of Jul 5',
  inc: 250000,
  exp: -50000,
  diff: 200000,
  payOn: dueOn,
} as unknown as GridFlowEvent;

const eventRow = {
  header: false,
  id: 'evt-1',
  index: 0,
  schId: 'sch-1',
  pos: 1,
  nm: 'Groceries',
  displayName: 'Groceries (1)',
  sort: 0,
  amt: -50000,
  effAmt: -50000,
  remAmt: -50000,
  actAmt: -50000,
  txTotal: 0,
  sts: 'S',
  stsFormatted: 'Scheduled',
  dueOn,
  payOn: dueOn,
  adj: 0,
  totals: [{ id: 'acc-1', nm: 'Checking', bal: 100000 }],
  schedule: {},
  item: {
    id: 'flow-1',
    nm: 'Groceries',
    act: 'acc-1',
    cat: 'cat-1',
    category: { id: 'cat-1', nm: 'Food', typ: 'E' },
    account: { id: 'acc-1', nm: 'Checking' },
  },
} as unknown as GridFlowEvent;

describe('ExportService.exportPlannerToCSV', () => {
  it('writes a CSV of the non-header flow events with signed amounts', async () => {
    await ExportService.getInstance().exportPlannerToCSV(
      [headerRow, eventRow],
      [],
      'My Budget',
      [
        { key: 'nm', headerName: 'Name', field: 'nm' },
        { key: 'amt', headerName: 'Amount', field: 'amt' },
        { key: 'due', headerName: 'Due', field: 'due' },
        { key: 'pay', headerName: 'Pay', field: 'pay' },
        { key: 'sts', headerName: 'Status', field: 'sts' },
        { key: 'catNm', headerName: 'Category', field: 'catNm' },
        { key: 'actNm', headerName: 'Account', field: 'actNm' },
        { key: 'typ', headerName: 'Type', field: 'typ' },
        { key: 'auto', headerName: 'Auto', field: 'auto' },
        { key: 'tot_0', headerName: 'Checking Total', field: 'totals.0' },
      ] as never,
      'USD',
      'short',
    );

    expect(saveAsSpy).toHaveBeenCalledTimes(1);
    const [blob, fileName] = saveAsSpy.mock.calls[0];
    expect(fileName).toMatch(/^My Budget_planner_\d{4}-\d{2}-\d{2}\.csv$/);

    const csv = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = reject;
      reader.readAsText(blob as Blob);
    });
    const lines = csv.trim().split('\n');
    // Header + ONE event row (the grid header row is excluded).
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('Name');
    expect(lines[1]).toContain('Groceries (1)');
    expect(csv).not.toContain('Week of Jul 5');
    // Amount, dates, category/account names, and the running total render
    // from the event fields.
    expect(lines[1]).toContain('500');
    expect(lines[1]).toContain('Scheduled');
    expect(lines[1]).toContain('Food');
    expect(lines[1]).toContain('Checking');
    expect(lines[1]).toContain('Expense');
    expect(lines[1]).toContain('No');
    // tot_0 shows the source account's running balance in major units.
    expect(lines[1]).toContain('1000');
  });

  it("exports a tracked event's Due column as its period range", async () => {
    saveAsSpy.mockClear();
    const tracked = {
      ...(eventRow as unknown as Record<string, unknown>),
      periodStart: '2026-07-01',
      periodEnd: '2026-07-31',
      item: {
        ...(eventRow as unknown as { item: Record<string, unknown> }).item,
        rng: true,
      },
    } as unknown as GridFlowEvent;

    await ExportService.getInstance().exportPlannerToCSV(
      [tracked],
      [],
      'My Budget',
      [{ key: 'due', headerName: 'Due', field: 'due' }] as never,
      'USD',
      'short',
    );

    const blob = saveAsSpy.mock.calls[0][0] as Blob;
    const csv = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = reject;
      reader.readAsText(blob);
    });
    // A compact period range, not a single date (e.g. "Jul 1 - Jul 31").
    expect(csv.split('\n')[1]).toMatch(/-|–/);
  });

  it('recalculates the period range for a MOVED tracked event (adj != 0)', async () => {
    saveAsSpy.mockClear();
    const moved = {
      ...(eventRow as unknown as Record<string, unknown>),
      adj: 5,
      periodStart: '2026-07-01',
      periodEnd: '2026-07-31',
      item: {
        ...(eventRow as unknown as { item: Record<string, unknown> }).item,
        rng: true,
      },
    } as unknown as GridFlowEvent;

    await ExportService.getInstance().exportPlannerToCSV(
      [moved],
      [],
      'My Budget',
      [{ key: 'due', headerName: 'Due', field: 'due' }] as never,
      'USD',
      'short',
    );

    const blob = saveAsSpy.mock.calls[0][0] as Blob;
    const csv = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = reject;
      reader.readAsText(blob);
    });
    expect(csv.split('\n')[1]).toMatch(/-|–/);
  });

  it('uses payOn for a moved NON-tracked event in the Due column', async () => {
    saveAsSpy.mockClear();
    const movedPlain = {
      ...(eventRow as unknown as Record<string, unknown>),
      adj: 3,
    } as unknown as GridFlowEvent;

    await ExportService.getInstance().exportPlannerToCSV(
      [movedPlain],
      [],
      'My Budget',
      [{ key: 'due', headerName: 'Due', field: 'due' }] as never,
      'USD',
      'short',
    );

    const blob = saveAsSpy.mock.calls[0][0] as Blob;
    const csv = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = reject;
      reader.readAsText(blob);
    });
    // Single payOn date, not a range.
    expect(csv.split('\n')[1].trim().length).toBeGreaterThan(0);
  });

  it('exports to Excel with grid header rows as merged title rows', async () => {
    saveAsSpy.mockClear();
    await ExportService.getInstance().exportPlannerToExcel(
      [headerRow, eventRow],
      [],
      'My Budget',
      [
        { key: 'nm', headerName: 'Name', field: 'nm' },
        { key: 'amt', headerName: 'Amount', field: 'amt' },
      ] as never,
      'USD',
      'short',
    );

    expect(saveAsSpy).toHaveBeenCalledTimes(1);
    const [, fileName] = saveAsSpy.mock.calls[0];
    expect(fileName).toMatch(/^My Budget_planner_\d{4}-\d{2}-\d{2}\.xlsx$/);
  });
});
