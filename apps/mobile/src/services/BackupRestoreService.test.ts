/**
 * BackupRestoreService wire format (Item -> Flow rename, slice 5.1 / L7):
 * validation accepts BOTH the legacy `items`-keyed and new `flows`-keyed
 * backup files (reporting `flowCount` off the canonical key), the restore
 * error shape carries `flowCount`, and the AI-restore path posts the
 * canonical `flows`-keyed payload to /api/backup/budget.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BackupRestoreService } from './BackupRestoreService';

const { mockFetchWithAuth } = vi.hoisted(() => ({
  mockFetchWithAuth: vi.fn(),
}));

vi.mock('@/services/api/fetchWithAuth', () => ({
  fetchWithAuth: mockFetchWithAuth,
}));

vi.mock('../utils/fileSaver', () => ({
  saveFile: vi.fn(async () => undefined),
}));

const backupFile = (flowsKey: 'items' | 'flows') => ({
  backupDate: '2026-07-01',
  backupType: 'complete' as const,
  budget: { nm: 'My Budget', cur: 'USD' },
  accounts: [
    { nm: 'Checking', des: '', bal: 100000, icn: 'Wallet', typ: 'checking' },
  ],
  categories: [{ typ: 'I', nm: 'Salary', icn: 'Cash' }],
  [flowsKey]: [
    {
      nm: 'Paycheck',
      act: 'Checking',
      cat: 'Salary',
      sch: [
        {
          amt: 250000,
          rep: true,
          weekly: false,
          dts: [1, 15],
          beg: '2026-01-01',
        },
      ],
    },
  ],
});

const okResponse = (body: unknown) =>
  ({
    ok: true,
    headers: { get: () => 'application/json' },
    json: async () => body,
  }) as unknown as Response;

beforeEach(() => {
  mockFetchWithAuth.mockReset();
});

describe('createBackup (D-001 fix: selection wired, balances never leave)', () => {
  it('posts the flow selection to the export endpoint', async () => {
    const service = new BackupRestoreService();
    mockFetchWithAuth.mockResolvedValueOnce(
      okResponse({
        ...backupFile('flows'),
        backupType: 'partial',
        accounts: [{ nm: 'Checking', des: '', icn: 'Wallet', typ: 'checking' }],
      }),
    );

    await service.createBackup({
      budgetId: 'b1',
      selectedItemIds: ['f1', 'f2'],
    });

    const [url, init] = mockFetchWithAuth.mock.calls[0] as [
      string,
      { method: string; body?: string },
    ];
    expect(url).toContain('/api/backup/budget/b1/export');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body ?? '{}')).toEqual({ flowIds: ['f1', 'f2'] });
  });

  it('posts an empty body for a complete backup and names the file backup', async () => {
    const service = new BackupRestoreService();
    mockFetchWithAuth.mockResolvedValueOnce(okResponse(backupFile('flows')));

    await service.createBackup({ budgetId: 'b1' });

    const [, init] = mockFetchWithAuth.mock.calls[0] as [
      string,
      { body?: string },
    ];
    expect(JSON.parse(init.body ?? 'null')).toEqual({});
    const { saveFile } = await import('../utils/fileSaver');
    const fileName = (saveFile as ReturnType<typeof vi.fn>).mock.calls.at(
      -1,
    )?.[1] as string;
    expect(fileName).toContain('_backup_');
  });

  it('names a partial export with the partial suffix', async () => {
    const service = new BackupRestoreService();
    mockFetchWithAuth.mockResolvedValueOnce(
      okResponse({ ...backupFile('flows'), backupType: 'partial' }),
    );

    await service.createBackup({ budgetId: 'b1', selectedItemIds: ['f1'] });

    const { saveFile } = await import('../utils/fileSaver');
    const fileName = (saveFile as ReturnType<typeof vi.fn>).mock.calls.at(
      -1,
    )?.[1] as string;
    expect(fileName).toContain('_partial_');
  });
});

describe('validateBackupData (both formats, L7)', () => {
  it('accepts a legacy items-keyed file and counts its flows', async () => {
    const service = new BackupRestoreService();
    const result = await service.validateBackupData(
      backupFile('items') as never,
    );
    expect(result.valid).toBe(true);
    expect(result.flowCount).toBe(1);
  });

  it('accepts a new flows-keyed file identically', async () => {
    const service = new BackupRestoreService();
    const result = await service.validateBackupData(
      backupFile('flows') as never,
    );
    expect(result.valid).toBe(true);
    expect(result.flowCount).toBe(1);
  });

  it('reports validation errors with a zero flowCount', async () => {
    const service = new BackupRestoreService();
    const result = await service.validateBackupData({
      ...backupFile('flows'),
      accounts: [],
    } as never);
    expect(result.valid).toBe(false);
    expect(result.flowCount).toBe(0);
    expect(result.errors?.length).toBeGreaterThan(0);
  });
});

describe('validateBackupFile', () => {
  it('rejects a non-JSON file with the zero-count shape', async () => {
    const service = new BackupRestoreService();
    const file = { text: async () => 'not json{' } as unknown as File;
    const result = await service.validateBackupFile(file);
    expect(result.valid).toBe(false);
    expect(result.flowCount).toBe(0);
    expect(result.errors?.[0]).toContain('Invalid JSON format');
  });
});

describe('restoreFromBackupData', () => {
  it('posts to /api/backup/budget and returns the server result', async () => {
    mockFetchWithAuth.mockResolvedValue(
      okResponse({
        success: true,
        budgetId: 'b-1',
        flowCount: 1,
        accountCount: 1,
        categoryCount: 1,
      }),
    );
    const service = new BackupRestoreService();
    const result = await service.restoreFromBackupData(
      backupFile('flows') as never,
      {
        targetType: 'new',
        newBudgetName: 'Restored',
        scheduleStartDate: new Date(),
      },
    );
    expect(result.success).toBe(true);
    expect(result.flowCount).toBe(1);
  });

  it('maps a failure to the flowCount-zero error shape with validation errors', async () => {
    mockFetchWithAuth.mockResolvedValue({
      ok: false,
      headers: { get: () => 'application/json' },
      json: async () => ({
        error: 'Backup validation failed',
        validationErrors: ['flows: Required'],
      }),
    } as unknown as Response);
    const service = new BackupRestoreService();
    const result = await service.restoreFromBackupData(
      backupFile('flows') as never,
      {
        targetType: 'new',
        newBudgetName: 'Restored',
        scheduleStartDate: new Date(),
      },
    );
    expect(result).toMatchObject({
      success: false,
      budgetId: '',
      flowCount: 0,
      errors: ['flows: Required'],
    });
  });
});

describe('restoreAIGeneratedBudget', () => {
  it('builds the canonical flows-keyed payload and selects the new budget', async () => {
    mockFetchWithAuth.mockResolvedValue(
      okResponse({
        success: true,
        budgetId: 'b-2',
        flowCount: 1,
        accountCount: 1,
        categoryCount: 1,
      }),
    );
    const budgetTrackerService = {
      getBudgets: vi.fn(async () => []),
      loadBudgets: vi.fn(async () => undefined),
      selectBudget: vi.fn(async () => undefined),
    };
    const service = new BackupRestoreService();
    const result = await service.restoreAIGeneratedBudget(
      backupFile('flows') as never,
      budgetTrackerService,
      false,
    );

    expect(result.success).toBe(true);
    expect(budgetTrackerService.selectBudget).toHaveBeenCalledWith('b-2');

    const sent = JSON.parse(
      (mockFetchWithAuth.mock.calls[0]![1] as { body: string }).body,
    ) as { data: Record<string, unknown> };
    expect(Array.isArray(sent.data.flows)).toBe(true);
    expect(sent.data).not.toHaveProperty('items');
  });
});
