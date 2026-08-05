/**
 * The restore dialog's file gate.
 *
 * Two defects this pins. Drag-and-drop accepted `.json` only, while Download
 * Theme hands the user a ZIP, so dropping the app's own backup was refused
 * with no hint that the browse button would have taken it. And the 20 KB cap
 * lived inside the browse handler alone, so a dropped file of any size went
 * straight through. Both paths now run the same gate.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const { mockPresentWarning, mockValidateBackupFile } = vi.hoisted(() => ({
  mockPresentWarning: vi.fn(),
  mockValidateBackupFile: vi.fn(),
}));

vi.mock('@/core/hooks/useAppToast', () => ({
  useAppToast: () => ({
    present: vi.fn(),
    presentWarning: mockPresentWarning,
  }),
}));
vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({ request: vi.fn() }),
}));
vi.mock('@/services/ThemeBackupRestoreService', () => ({
  ThemeBackupRestoreService: class {
    validateBackupFile = mockValidateBackupFile;
  },
}));
vi.mock('@/services/api/entities/ThemeApiService', () => ({
  ThemeApiService: { getInstance: () => ({ create: vi.fn() }) },
}));
vi.mock('@/utils/fileSaver', () => ({ setToastHandler: vi.fn() }));
vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));
vi.mock('@ionic/react', () => {
  const passthrough =
    (tag: string) =>
    ({ children, ...props }: Record<string, unknown>) =>
      React.createElement(tag, props as never, children as never);
  return {
    IonButton: passthrough('button'),
    IonList: passthrough('div'),
    IonItem: passthrough('div'),
    IonLabel: passthrough('div'),
    IonInput: passthrough('input'),
    IonItemDivider: passthrough('div'),
    IonSpinner: passthrough('div'),
    IonNote: passthrough('div'),
    IonContent: passthrough('div'),
  };
});
vi.mock('@/core/components/Icon', () => ({ Icon: () => null }));

import { ThemeRestoreModal } from '../ThemeRestoreModal';

function makeFile(name: string, type: string, size: number): File {
  const file = new File(['x'], name, { type });
  Object.defineProperty(file, 'size', { value: size });
  return file;
}

function drop(file: File): void {
  const zone = screen.getByText('Drop your theme backup here').closest('div')!;
  fireEvent.drop(zone, { dataTransfer: { files: [file] } });
}

function renderModal() {
  render(<ThemeRestoreModal isOpen onDismiss={vi.fn()} existingThemes={[]} />);
}

describe('ThemeRestoreModal file gate', () => {
  beforeEach(() => {
    mockPresentWarning.mockReset();
    mockValidateBackupFile.mockReset();
    mockValidateBackupFile.mockResolvedValue({
      valid: true,
      theme: { nm: 'Evening Ledger', ai: false },
    });
  });

  it('accepts a dropped .zip, which is what Download Theme produces', async () => {
    renderModal();

    drop(
      makeFile('Evening_Ledger_theme_2026-07-28.zip', 'application/zip', 900),
    );

    await waitFor(() => expect(mockValidateBackupFile).toHaveBeenCalled());
    expect(mockPresentWarning).not.toHaveBeenCalled();
  });

  it('still accepts a dropped .json backup', async () => {
    renderModal();

    drop(makeFile('theme.json', 'application/json', 900));

    await waitFor(() => expect(mockValidateBackupFile).toHaveBeenCalled());
    expect(mockPresentWarning).not.toHaveBeenCalled();
  });

  it('rejects a dropped file over 20 KB instead of processing it', async () => {
    renderModal();

    drop(makeFile('huge.zip', 'application/zip', 20 * 1024 + 1));

    await waitFor(() =>
      expect(mockPresentWarning).toHaveBeenCalledWith(
        'File is too large. Maximum size is 20KB.',
      ),
    );
    expect(mockValidateBackupFile).not.toHaveBeenCalled();
  });

  it('accepts a file exactly at the 20 KB cap', async () => {
    renderModal();

    drop(makeFile('exact.zip', 'application/zip', 20 * 1024));

    await waitFor(() => expect(mockValidateBackupFile).toHaveBeenCalled());
    expect(mockPresentWarning).not.toHaveBeenCalled();
  });

  it('rejects a dropped file that is neither .json nor .zip', async () => {
    renderModal();

    drop(makeFile('notes.txt', 'text/plain', 100));

    await waitFor(() =>
      expect(mockPresentWarning).toHaveBeenCalledWith(
        'Please choose a .json or .zip theme backup file',
      ),
    );
    expect(mockValidateBackupFile).not.toHaveBeenCalled();
  });

  it('matches the extension case-insensitively', async () => {
    renderModal();

    drop(makeFile('BACKUP.ZIP', '', 900));

    await waitFor(() => expect(mockValidateBackupFile).toHaveBeenCalled());
    expect(mockPresentWarning).not.toHaveBeenCalled();
  });
});
