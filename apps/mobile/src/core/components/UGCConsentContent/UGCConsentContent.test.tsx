import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const { mockAcceptConsent } = vi.hoisted(() => ({
  mockAcceptConsent: vi.fn(),
}));

vi.mock('@/services/api/entities/UGCConsentApiService', () => ({
  ugcConsentApi: { acceptConsent: mockAcceptConsent },
}));

vi.mock('@/core/components/Icon', () => ({ Icon: () => <span /> }));

import { UGCConsentContent } from './UGCConsentContent';

describe('UGCConsentContent', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('grants access after acceptance is recorded', async () => {
    const onAccept = vi.fn();
    mockAcceptConsent.mockResolvedValue(undefined);
    render(<UGCConsentContent onAccept={onAccept} />);

    fireEvent.click(screen.getByText('I Understand'));

    await waitFor(() => expect(onAccept).toHaveBeenCalledTimes(1));
  });

  it('does not grant access when recording acceptance fails', async () => {
    const onAccept = vi.fn();
    mockAcceptConsent.mockRejectedValue(new Error('network unavailable'));
    render(<UGCConsentContent onAccept={onAccept} />);

    fireEvent.click(screen.getByText('I Understand'));

    expect(
      await screen.findByText(
        'We could not record your acceptance. Please try again.',
      ),
    ).toBeInTheDocument();
    expect(onAccept).not.toHaveBeenCalled();
  });
});
