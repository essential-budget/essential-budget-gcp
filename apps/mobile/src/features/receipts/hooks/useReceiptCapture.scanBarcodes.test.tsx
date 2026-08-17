/**
 * useReceiptCapture.scanBarcodes: the one place that decides whether a barcode
 * scan session can run at all (barcode identity B.3, R9).
 *
 * There is no native scanner in this milestone, so the answer is the same
 * question `captureFromCamera` already asks: is the custom web camera there.
 * These tests pin BOTH directions, because the failure that matters is a Scan
 * action offered on a build where nothing can open, which reads to the user as
 * a broken button rather than an absent feature.
 */

import React from 'react';
import { it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act, fireEvent } from '@testing-library/react';

const { mockOpenScanSession, mockUseReceiptCamera, mockIsNativePlatform } =
  vi.hoisted(() => ({
    mockOpenScanSession: vi.fn(),
    mockUseReceiptCamera: vi.fn(),
    mockIsNativePlatform: vi.fn(),
  }));

vi.mock('../components/ReceiptCameraProvider', () => ({
  useReceiptCamera: mockUseReceiptCamera,
}));
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: mockIsNativePlatform },
}));
vi.mock('@capacitor/camera', () => ({
  Camera: { getPhoto: vi.fn(), pickImages: vi.fn() },
  CameraResultType: { Base64: 'base64' },
  CameraSource: { Camera: 'camera' },
}));

import { useReceiptCapture } from './useReceiptCapture';
import type { CapturedPackage } from '../components/ReceiptCameraModal';

const PACKAGE: CapturedPackage = {
  gtin: '00012345000065',
  format: 'ean_13',
  rawValue: '0012345000065',
  capture: {
    photoData: { base64: 'AAAA', mimeType: 'image/jpeg' },
    nm: 'Coke Zero',
  },
};

let scanned: CapturedPackage[] | undefined;

function Consumer() {
  const { scanBarcodes, canScan } = useReceiptCapture();
  return (
    <button
      data-testid="scan"
      data-can-scan={String(canScan)}
      onClick={() => {
        void scanBarcodes({
          budgetId: 'budget-1',
          expectedGtin: PACKAGE.gtin,
        }).then((packages) => {
          scanned = packages;
        });
      }}
    >
      scan
    </button>
  );
}

async function scan() {
  render(<Consumer />);
  await act(async () => {
    fireEvent.click(screen.getByTestId('scan'));
  });
}

beforeEach(() => {
  scanned = undefined;
  mockOpenScanSession.mockReset();
  mockIsNativePlatform.mockReset().mockReturnValue(false);
  mockUseReceiptCamera.mockReset().mockReturnValue({
    openCamera: vi.fn(),
    openSweep: vi.fn(),
    openScanSession: mockOpenScanSession,
  });
});

it('opens one scan session with the options and returns the packages it captured', async () => {
  mockOpenScanSession.mockResolvedValue([PACKAGE]);
  await scan();
  expect(screen.getByTestId('scan').getAttribute('data-can-scan')).toBe('true');
  // ONE session for the whole scan, not one call per package, and the options
  // (the budget, the expected barcode) pass through untouched.
  expect(mockOpenScanSession).toHaveBeenCalledTimes(1);
  expect(mockOpenScanSession).toHaveBeenCalledWith({
    budgetId: 'budget-1',
    expectedGtin: PACKAGE.gtin,
  });
  expect(scanned).toEqual([PACKAGE]);
});

it('turns a cancelled session into an empty list', async () => {
  mockOpenScanSession.mockResolvedValue(null);
  await scan();
  expect(scanned).toEqual([]);
});

it('cannot scan on native, and opens nothing there', async () => {
  mockIsNativePlatform.mockReturnValue(true);
  await scan();
  expect(screen.getByTestId('scan').getAttribute('data-can-scan')).toBe(
    'false',
  );
  expect(mockOpenScanSession).not.toHaveBeenCalled();
  expect(scanned).toEqual([]);
});

it('cannot scan without the camera provider', async () => {
  mockUseReceiptCamera.mockReturnValue(null);
  await scan();
  expect(screen.getByTestId('scan').getAttribute('data-can-scan')).toBe(
    'false',
  );
  expect(scanned).toEqual([]);
});
