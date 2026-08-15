/**
 * ReceiptCameraProvider: the promise seam between a caller that wants the
 * camera and the full-screen camera the app mounts once.
 *
 * The scan session (barcode identity B.3, R9) is the case that matters here,
 * because it is the one whose promise must NOT resolve per result: a session
 * that resolved on each barcode would end the camera after the first package,
 * which is exactly the behaviour R9 forbids. So these tests drive the modal
 * stub through several reads and assert the caller is answered once, at the
 * end, with all of them.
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
import type { DecodedBarcode } from '../utils/decoder/barcodeDecoder';

const BARCODE_A: DecodedBarcode = {
  gtin: '00012345000065',
  format: 'ean_13',
  rawValue: '0012345000065',
};
const BARCODE_B: DecodedBarcode = {
  gtin: '00087654000037',
  format: 'upc_a',
  rawValue: '087654000037',
};

/** Resolved by the consumer below once its scan session finishes. */
let resolved: DecodedBarcode[] | null | undefined;

function Consumer() {
  const camera = useReceiptCamera();
  return (
    <button
      data-testid="start-scan"
      onClick={() => {
        void camera?.openScanSession().then((barcodes) => {
          resolved = barcodes;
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
async function finishSession(barcodes: DecodedBarcode[]) {
  const onScanResult = modalProps.current?.onScanResult as (
    b: DecodedBarcode[],
  ) => void;
  await act(async () => {
    onScanResult(barcodes);
  });
}

beforeEach(() => {
  modalProps.current = null;
  resolved = undefined;
});

it('opens the camera in scan mode and resolves ONCE with every barcode read', async () => {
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
  // Still open, and the caller still waiting, after the session has begun.
  expect(resolved).toBeUndefined();

  await finishSession([BARCODE_A, BARCODE_B]);
  expect(resolved).toEqual([BARCODE_A, BARCODE_B]);
  expect(screen.getByTestId('camera-stub').getAttribute('data-open')).toBe(
    'false',
  );
});

it('reads a session that scanned nothing as a cancel', async () => {
  renderProvider();
  await act(async () => {
    fireEvent.click(screen.getByTestId('start-scan'));
  });
  await finishSession([]);
  expect(resolved).toBeNull();
});
