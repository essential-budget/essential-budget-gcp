/**
 * ReceiptCameraProvider: the promise seam between a caller that wants the
 * camera and the full-screen camera the app mounts once.
 *
 * The scan session (barcode identity B.3, R9; photo-first capture C.2) is the
 * case that matters here, because it is the one whose promise must NOT resolve
 * per result: a session that resolved on each package would end the camera
 * after the first one, which is exactly the behaviour R9 forbids. So these
 * tests drive the modal stub through several packages and assert the caller is
 * answered once, at the end, with all of them, and that the session's options
 * (the budget, the expected barcode) reach the modal untouched.
 */

import React from 'react';
import { it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act, fireEvent } from '@testing-library/react';

const { modalProps } = vi.hoisted(() => ({
  modalProps: { current: null as Record<string, unknown> | null },
}));

// The camera itself is covered by ReceiptCameraModal.test.tsx; here it is a
// stub that lets a test play the part of the user finishing a session.
vi.mock('./ReceiptCameraModal', () => ({
  default: (props: Record<string, unknown>) => {
    modalProps.current = props;
    return (
      <div data-testid="camera-stub" data-open={String(props.isOpen)}>
        {String(props.mode)}
      </div>
    );
  },
}));

import {
  ReceiptCameraProvider,
  useReceiptCamera,
} from './ReceiptCameraProvider';
import type { CapturedPackage } from './ReceiptCameraModal';

const PACKAGE_A: CapturedPackage = {
  gtin: '00012345000065',
  format: 'ean_13',
  rawValue: '0012345000065',
  capture: {
    photoData: { base64: 'AAAA', mimeType: 'image/jpeg' },
    readId: '4d1a2f7c-6d0e-4b0e-9a1a-2f6f1e0c9b11',
    nm: 'Coke Zero',
  },
};
const PACKAGE_B: CapturedPackage = {
  gtin: '00087654000037',
  format: 'upc_a',
  rawValue: '087654000037',
};

/** Resolved by the consumer below once its scan session finishes. */
let resolved: CapturedPackage[] | null | undefined;

function Consumer() {
  const camera = useReceiptCamera();
  return (
    <button
      data-testid="start-scan"
      onClick={() => {
        void camera
          ?.openScanSession({
            budgetId: 'budget-1',
            expectedGtin: PACKAGE_A.gtin,
          })
          .then((packages) => {
            resolved = packages;
          });
      }}
    >
      scan
    </button>
  );
}

function renderProvider() {
  render(
    <ReceiptCameraProvider>
      <Consumer />
    </ReceiptCameraProvider>,
  );
}

/** Play the modal's `onScanResult` callback, the way the camera would. */
async function finishSession(packages: CapturedPackage[]) {
  const onScanResult = modalProps.current?.onScanResult as (
    p: CapturedPackage[],
  ) => void;
  await act(async () => {
    onScanResult(packages);
  });
}

beforeEach(() => {
  modalProps.current = null;
  resolved = undefined;
});

it('opens the camera in scan mode with the session options and resolves ONCE with every package captured', async () => {
  renderProvider();
  expect(screen.getByTestId('camera-stub').getAttribute('data-open')).toBe(
    'false',
  );

  await act(async () => {
    fireEvent.click(screen.getByTestId('start-scan'));
  });
  expect(screen.getByTestId('camera-stub').getAttribute('data-open')).toBe(
    'true',
  );
  expect(screen.getByTestId('camera-stub').textContent).toBe('scan');
  // The options reach the modal as given: the budget the reads are held
  // under, and the one barcode a Scan again expects.
  expect(modalProps.current?.scan).toEqual({
    budgetId: 'budget-1',
    expectedGtin: PACKAGE_A.gtin,
  });
  // Still open, and the caller still waiting, after the session has begun.
  expect(resolved).toBeUndefined();

  await finishSession([PACKAGE_A, PACKAGE_B]);
  expect(resolved).toEqual([PACKAGE_A, PACKAGE_B]);
  expect(screen.getByTestId('camera-stub').getAttribute('data-open')).toBe(
    'false',
  );
  // And the options are cleared with the session, so the next one cannot
  // inherit a barcode it was not opened for.
  expect(modalProps.current?.scan).toBeUndefined();
});

it('reads a session that scanned nothing as a cancel', async () => {
  renderProvider();
  await act(async () => {
    fireEvent.click(screen.getByTestId('start-scan'));
  });
  await finishSession([]);
  expect(resolved).toBeNull();
});
