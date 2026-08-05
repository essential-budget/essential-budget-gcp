/**
 * CaptureMenu's desktop dialog (slice P.8c).
 *
 * The phone drawer is covered by ScanReceiptMenu's own suite. This covers the
 * desktop half: the option list, and that choosing one both acts and closes.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({ isMobile: false }),
}));
vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({
    children,
    title,
  }: {
    children: React.ReactNode;
    title: string;
  }) => (
    <div data-testid="dialog">
      <span>{title}</span>
      {children}
    </div>
  ),
}));

import CaptureMenu from './CaptureMenu';

const dropzone = {
  title: 'Drag here',
  hint: 'or browse',
  onPickFiles: vi.fn(),
  onDropFiles: vi.fn(),
  isDragging: false,
  dragProps: {},
  testId: 'dropzone',
};

describe('the desktop dialog', () => {
  it('lists only the options marked for desktop', () => {
    // Phone-only flows (a multi-photo sweep) must not appear in a dialog where
    // they cannot work.
    render(
      <CaptureMenu
        isOpen
        onClose={vi.fn()}
        title="Add Photos"
        dropzone={dropzone}
        options={[
          {
            id: 'a',
            text: 'Take Photo',
            icon: 'x',
            showOnDesktop: true,
            onSelect: vi.fn(),
          },
          { id: 'b', text: 'Phone only', icon: 'x', onSelect: vi.fn() },
        ]}
      />,
    );
    expect(screen.getByText('Take Photo')).toBeTruthy();
    expect(screen.queryByText('Phone only')).toBeNull();
  });

  it('acts and then closes when an option is chosen', () => {
    const onSelect = vi.fn();
    const onClose = vi.fn();
    render(
      <CaptureMenu
        isOpen
        onClose={onClose}
        title="Add Photos"
        dropzone={dropzone}
        options={[
          {
            id: 'a',
            text: 'Take Photo',
            icon: 'x',
            showOnDesktop: true,
            onSelect,
          },
        ]}
      />,
    );
    fireEvent.click(screen.getByText('Take Photo'));
    expect(onSelect).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('hides an unavailable option entirely', () => {
    render(
      <CaptureMenu
        isOpen
        onClose={vi.fn()}
        title="Add Photos"
        dropzone={dropzone}
        options={[
          {
            id: 'a',
            text: 'No camera here',
            icon: 'x',
            available: false,
            showOnDesktop: true,
            onSelect: vi.fn(),
          },
        ]}
      />,
    );
    expect(screen.queryByText('No camera here')).toBeNull();
  });
});
