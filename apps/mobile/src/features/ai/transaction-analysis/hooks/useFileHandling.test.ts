/**
 * Regression cover for two defects found while fact-checking file-uploads.md:
 *
 * 1. Every pre-parse rejection was overwritten by one generic sentence, so a
 *    user with an empty export, an unrecognized separator, or a summary
 *    instead of a transaction list saw the same unhelpful message, and parser
 *    rejections never named the file at all.
 * 2. A file added by drag-and-drop skipped the caller's mode, so in Match
 *    Transactions it was pre-filled with the literal name "Account 1" where
 *    an account id belongs. The account picker rendered blank and the run
 *    matched nothing.
 */
import { describe, it, expect } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { useFileHandling } from './useFileHandling';

function csvFile(name: string, body: string): File {
  return new File([body], name, { type: 'text/csv' });
}

const GOOD_CSV = `Date,Description,Amount
2026-01-01,Coffee,-4.75
2026-01-02,Payday,2500.00`;

function dropEvent(files: File[]): React.DragEvent {
  return {
    preventDefault: () => {},
    stopPropagation: () => {},
    dataTransfer: { files },
  } as unknown as React.DragEvent;
}

describe('useFileHandling rejection messages', () => {
  it('names the file and the reason when it is empty', async () => {
    const { result } = renderHook(() => useFileHandling('Integrated', true));

    await act(async () => {
      await result.current.handleFileSelect([csvFile('statement.csv', '   ')]);
    });

    await waitFor(() =>
      expect(result.current.error).toBe('statement.csv appears to be empty'),
    );
  });

  it('names the file when no separator can be found', async () => {
    const { result } = renderHook(() => useFileHandling('Integrated', true));

    await act(async () => {
      await result.current.handleFileSelect([
        csvFile('export.csv', 'one line and no delimiters at all'),
      ]);
    });

    await waitFor(() => {
      expect(result.current.error).toContain('export.csv');
      expect(result.current.error).toContain('does not look like a delimited');
    });
  });

  it('names the file when it holds no dates or amounts', async () => {
    const { result } = renderHook(() => useFileHandling('Integrated', true));

    await act(async () => {
      await result.current.handleFileSelect([
        csvFile('summary.csv', 'Account,Type\nChecking,Primary'),
      ]);
    });

    await waitFor(() => {
      expect(result.current.error).toContain('summary.csv');
      expect(result.current.error).toContain('no dates or amounts found');
    });
  });

  it('names the file alongside a parser rejection', async () => {
    const { result } = renderHook(() => useFileHandling('Integrated', true));

    // Dates and numbers are present, so this clears the pre-check and is
    // rejected by the parser for having no usable description column.
    await act(async () => {
      await result.current.handleFileSelect([
        csvFile('odd.csv', '2026-01-01,10.00\n2026-01-02,20.00'),
      ]);
    });

    await waitFor(() => expect(result.current.error).toContain('odd.csv'));
  });

  it('keeps the file-type message for an unsupported extension', async () => {
    const { result } = renderHook(() => useFileHandling('Integrated', true));

    await act(async () => {
      await result.current.handleFileSelect([
        new File([GOOD_CSV], 'book.xlsx', { type: 'application/vnd.ms-excel' }),
      ]);
    });

    await waitFor(() =>
      expect(result.current.error).toBe(
        'book.xlsx is not a valid CSV, TSV, or TXT file',
      ),
    );
  });
});

describe('useFileHandling drag and drop', () => {
  it('assigns a dropped file to a real account in planner mode', async () => {
    const accounts = [
      { id: 'acct-1', nm: 'Checking' },
      { id: 'acct-2', nm: 'Savings' },
    ];
    const { result } = renderHook(() => useFileHandling('Integrated', true));

    await act(async () => {
      result.current.handleDrop(
        dropEvent([csvFile('drop.csv', GOOD_CSV)]),
        'planner',
        accounts,
      );
    });

    await waitFor(() =>
      expect(result.current.accountNames['drop.csv']).toBe('acct-1'),
    );
  });

  it('still names a new account when dropped during budget creation', async () => {
    const { result } = renderHook(() => useFileHandling('Integrated', true));

    await act(async () => {
      result.current.handleDrop(dropEvent([csvFile('drop.csv', GOOD_CSV)]));
    });

    await waitFor(() =>
      expect(result.current.accountNames['drop.csv']).toBe('Account 1'),
    );
  });
});
