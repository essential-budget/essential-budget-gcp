/**
 * Tests for BalanceChangeToastMount (D9 / slice 7b-2).
 *
 * The headless mount renders nothing and just activates the global balance
 * toast hook. The hook's own behaviour is covered in useBalanceChangeToast.test.tsx;
 * here we only assert the wiring: it invokes the hook and renders no DOM.
 */

import { describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';

const { hookSpy } = vi.hoisted(() => ({ hookSpy: vi.fn() }));

vi.mock('./useBalanceChangeToast', () => ({
  useBalanceChangeToast: hookSpy,
}));

import { BalanceChangeToastMount } from './BalanceChangeToastMount';

describe('BalanceChangeToastMount', () => {
  it('invokes the balance-toast hook and renders nothing', () => {
    const { container } = render(<BalanceChangeToastMount />);
    expect(hookSpy).toHaveBeenCalledTimes(1);
    expect(container).toBeEmptyDOMElement();
  });
});
