/**
 * useReceiptCapture.pickFiles: the receipt file picker goes through the shared
 * `openFilePicker` (support modal A2, Amendment A1 #6) with the receipt accept
 * list (images plus the PDF an emailed receipt is) and multi-select, then
 * prepares whatever came back. Pins the accept list so a change to the shared
 * picker cannot silently drop the PDF, and the cancel path (nothing chosen,
 * nothing prepared).
 */
import React from 'react';
import { it, expect, vi, beforeEach } from 'vitest';
import {
  render,
  screen,
  act,
  fireEvent,
  waitFor,
} from '@testing-library/react';

const { mockOpenFilePicker } = vi.hoisted(() => ({
  mockOpenFilePicker: vi.fn(),
}));

vi.mock('@/core/utils/openFilePicker', () => ({
  openFilePicker: mockOpenFilePicker,
}));
vi.mock('../components/ReceiptCameraProvider', () => ({
  useReceiptCamera: () => null,
}));
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => false },
}));
vi.mock('@capacitor/camera', () => ({
  Camera: { getPhoto: vi.fn(), pickImages: vi.fn() },
  CameraResultType: { Base64: 'base64' },
  CameraSource: { Camera: 'camera' },
}));

import { RECEIPT_FILE_ACCEPT, useReceiptCapture } from './useReceiptCapture';

let picked: unknown[] | undefined;

function Consumer() {
  const { pickFiles } = useReceiptCapture();
  return (
    <button
      data-testid="pick"
      onClick={() => {
        void pickFiles().then((prepared) => {
          picked = prepared;
        });
      }}
    >
      pick
    </button>
  );
}

beforeEach(() => {
  picked = undefined;
  mockOpenFilePicker.mockReset();
});

it('opens the shared picker with the receipt accept list and multi-select', async () => {
  mockOpenFilePicker.mockResolvedValue([]);
  render(<Consumer />);
  await act(async () => {
    fireEvent.click(screen.getByTestId('pick'));
  });
  expect(mockOpenFilePicker).toHaveBeenCalledTimes(1);
  expect(mockOpenFilePicker).toHaveBeenCalledWith({
    accept: RECEIPT_FILE_ACCEPT,
    multiple: true,
  });
  expect(RECEIPT_FILE_ACCEPT).toBe(
    'image/jpeg,image/png,image/webp,image/heic,application/pdf',
  );
});

it('prepares nothing when the picker is cancelled', async () => {
  mockOpenFilePicker.mockResolvedValue([]);
  render(<Consumer />);
  await act(async () => {
    fireEvent.click(screen.getByTestId('pick'));
  });
  expect(picked).toEqual([]);
});

it('prepares each chosen image as its own receipt (a small image passes through un-encoded)', async () => {
  const small = new File(['abc'], 'a.png', { type: 'image/png' });
  mockOpenFilePicker.mockResolvedValue([small]);
  render(<Consumer />);
  await act(async () => {
    fireEvent.click(screen.getByTestId('pick'));
  });
  // The file is read through a FileReader, which settles on a later task.
  await waitFor(() => expect(picked).toBeDefined());
  expect(picked).toEqual([
    { images: [{ base64: btoa('abc'), mimeType: 'image/png' }], src: 'file' },
  ]);
});
