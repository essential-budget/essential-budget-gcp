import { it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const { mockUseApp, mockIsNative, mockUseHasCamera } = vi.hoisted(() => ({
  mockUseApp: vi.fn(),
  mockIsNative: vi.fn(),
  mockUseHasCamera: vi.fn(),
}));

vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: mockUseApp,
}));
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: mockIsNative },
}));
vi.mock('../hooks/useHasCamera', () => ({ useHasCamera: mockUseHasCamera }));
vi.mock('@/core/components/Icon', () => ({ Icon: () => null }));
vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ isOpen, title, children }: any) =>
    isOpen ? (
      <div data-testid="dialog">
        <div>{title}</div>
        {children}
      </div>
    ) : null,
}));
vi.mock('@ionic/react', () => ({
  IonActionSheet: ({ isOpen, header, buttons }: any) =>
    isOpen ? (
      <div data-testid="action-sheet">
        <div>{header}</div>
        {buttons.map((b: any) => (
          <button key={b.text} onClick={b.handler}>
            {b.text}
          </button>
        ))}
      </div>
    ) : null,
  IonItem: ({ children, onClick }: any) => (
    <button onClick={onClick}>{children}</button>
  ),
  IonLabel: ({ children }: any) => <span>{children}</span>,
  IonList: ({ children }: any) => <div>{children}</div>,
}));
vi.mock('ionicons/icons', () => ({
  cameraOutline: 'cam',
  imagesOutline: 'img',
  documentOutline: 'doc',
  cloudUploadOutline: 'cloud',
}));

import ScanReceiptMenu from './ScanReceiptMenu';

const props = () => ({
  isOpen: true,
  onClose: vi.fn(),
  title: 'Scan Receipt',
  onTakePhoto: vi.fn(),
  onChooseLibrary: vi.fn(),
  onPickFiles: vi.fn(),
  onLongReceipt: vi.fn(),
  onDropFiles: vi.fn(),
});

beforeEach(() => {
  mockUseApp.mockReset();
  mockIsNative.mockReset();
  mockUseHasCamera.mockReset();
});

it('shows all four sources in the drawer on a native phone', () => {
  mockUseApp.mockReturnValue({ isMobile: true });
  mockIsNative.mockReturnValue(true);
  mockUseHasCamera.mockReturnValue(true);
  render(<ScanReceiptMenu {...props()} />);
  expect(screen.getByTestId('action-sheet')).toBeTruthy();
  [
    'Take Photo',
    'Choose from Library',
    'Upload File or PDF',
    'Long Receipt (several photos)',
    'Cancel',
  ].forEach((text) => expect(screen.getByText(text)).toBeTruthy());
});

it('drops "Choose from Library" on mobile web (same picker as Upload)', () => {
  mockUseApp.mockReturnValue({ isMobile: true });
  mockIsNative.mockReturnValue(false);
  mockUseHasCamera.mockReturnValue(true);
  render(<ScanReceiptMenu {...props()} />);
  expect(screen.queryByText('Choose from Library')).toBeNull();
  expect(screen.getByText('Take Photo')).toBeTruthy();
  expect(screen.getByText('Upload File or PDF')).toBeTruthy();
});

it('hides the camera options on a phone with no camera', () => {
  mockUseApp.mockReturnValue({ isMobile: true });
  mockIsNative.mockReturnValue(false);
  mockUseHasCamera.mockReturnValue(false);
  render(<ScanReceiptMenu {...props()} />);
  expect(screen.queryByText('Take Photo')).toBeNull();
  expect(screen.queryByText('Long Receipt (several photos)')).toBeNull();
  expect(screen.getByText('Upload File or PDF')).toBeTruthy();
});

it('shows the sweep entry only with a camera and a sweep handler', () => {
  mockUseApp.mockReturnValue({ isMobile: true });
  mockIsNative.mockReturnValue(false);
  const withSweep = { ...props(), onLongReceiptSweep: vi.fn() };

  mockUseHasCamera.mockReturnValue(true);
  const { unmount } = render(<ScanReceiptMenu {...withSweep} />);
  expect(screen.getByText('Long Receipt (sweep)')).toBeTruthy();
  unmount();

  // No camera: gated out like the other camera actions, not left to fail on open.
  mockUseHasCamera.mockReturnValue(false);
  render(<ScanReceiptMenu {...withSweep} />);
  expect(screen.queryByText('Long Receipt (sweep)')).toBeNull();
});

it('renders a desktop upload dialog: drop zone + Take Photo, no Long Receipt', () => {
  mockUseApp.mockReturnValue({ isMobile: false });
  mockIsNative.mockReturnValue(false);
  mockUseHasCamera.mockReturnValue(true);
  render(<ScanReceiptMenu {...props()} />);
  expect(screen.getByTestId('dialog')).toBeTruthy();
  expect(screen.queryByTestId('action-sheet')).toBeNull();
  expect(screen.getByText('Drag a receipt or PDF here')).toBeTruthy();
  expect(screen.getByText('Take Photo')).toBeTruthy();
  // Long Receipt is a multi-photo phone flow; it never appears on desktop.
  expect(screen.queryByText('Long Receipt (several photos)')).toBeNull();
  // The drop zone IS the upload action, so no separate/redundant rows.
  expect(screen.queryByText('Upload File or PDF')).toBeNull();
  expect(screen.queryByText('Choose from Library')).toBeNull();
});

it('shows only the drop zone on a desktop with no camera', () => {
  mockUseApp.mockReturnValue({ isMobile: false });
  mockIsNative.mockReturnValue(false);
  mockUseHasCamera.mockReturnValue(false);
  render(<ScanReceiptMenu {...props()} />);
  expect(screen.getByText('Drag a receipt or PDF here')).toBeTruthy();
  expect(screen.queryByText('Take Photo')).toBeNull();
  expect(screen.queryByText('Long Receipt (several photos)')).toBeNull();
});

it('keeps the drawer rows put when the camera check resolves late', () => {
  // useHasCamera starts false on the web and flips when enumerateDevices
  // resolves, which can be seconds later on a loaded machine. If the drawer
  // rebuilt itself then, "Take Photo" would appear above "Upload File or PDF"
  // and a tap already aimed at Upload would open the camera instead (seen for
  // real: an e2e capture run tapped Upload and got the camera error screen).
  mockUseApp.mockReturnValue({ isMobile: true });
  mockIsNative.mockReturnValue(false);
  mockUseHasCamera.mockReturnValue(false);
  const p = props();
  const { rerender } = render(<ScanReceiptMenu {...p} />);
  expect(screen.queryByText('Take Photo')).toBeNull();
  expect(screen.getByText('Upload File or PDF')).toBeTruthy();

  // The camera check resolves while the drawer is already on screen.
  mockUseHasCamera.mockReturnValue(true);
  rerender(<ScanReceiptMenu {...p} />);
  expect(screen.queryByText('Take Photo')).toBeNull();
  expect(screen.getByText('Upload File or PDF')).toBeTruthy();

  // Reopening picks up the camera options.
  rerender(<ScanReceiptMenu {...p} isOpen={false} />);
  rerender(<ScanReceiptMenu {...p} isOpen />);
  expect(screen.getByText('Take Photo')).toBeTruthy();
});

it('invokes the upload handler when "Upload File or PDF" is chosen on mobile', () => {
  mockUseApp.mockReturnValue({ isMobile: true });
  mockIsNative.mockReturnValue(true);
  mockUseHasCamera.mockReturnValue(true);
  const p = props();
  render(<ScanReceiptMenu {...p} />);
  fireEvent.click(screen.getByText('Upload File or PDF'));
  expect(p.onPickFiles).toHaveBeenCalled();
});

it('opens the file picker and closes when the desktop drop zone is clicked', () => {
  mockUseApp.mockReturnValue({ isMobile: false });
  mockIsNative.mockReturnValue(false);
  mockUseHasCamera.mockReturnValue(true);
  const p = props();
  render(<ScanReceiptMenu {...p} />);
  fireEvent.click(screen.getByText('Drag a receipt or PDF here'));
  expect(p.onPickFiles).toHaveBeenCalled();
  expect(p.onClose).toHaveBeenCalled();
});
