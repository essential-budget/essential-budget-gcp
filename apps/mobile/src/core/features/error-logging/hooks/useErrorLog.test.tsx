/**
 * useErrorLog: a component reading the hook re-renders when an error is
 * recorded, when an entry is marked reported, and when the user changes.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { useErrorLog } from './useErrorLog';
import {
  recordError,
  markErrorReported,
  setErrorLogUser,
  _resetErrorLogForTesting,
} from '../store/errorLog.store';

function Probe() {
  const errors = useErrorLog();
  return (
    <div>
      <span data-testid="count">{errors.length}</span>
      <ul>
        {errors.map((e) => (
          <li key={e.id} data-testid="row">
            {e.message}
            {e.reportedAt ? ' (reported)' : ''}
          </li>
        ))}
      </ul>
    </div>
  );
}

beforeEach(() => {
  _resetErrorLogForTesting();
});

describe('useErrorLog', () => {
  it('starts empty and re-renders when an error is recorded', () => {
    render(<Probe />);
    expect(screen.getByTestId('count')).toHaveTextContent('0');

    act(() => {
      recordError({
        message: 'Failed to save: boom',
        name: 'Error',
        detail: null,
      });
    });

    expect(screen.getByTestId('count')).toHaveTextContent('1');
    expect(screen.getByTestId('row')).toHaveTextContent('Failed to save: boom');
  });

  it('renders newest first and re-renders on mark-reported and sign-out', () => {
    render(<Probe />);
    let firstId = '';
    act(() => {
      firstId = recordError({
        message: 'first',
        name: 'Error',
        detail: null,
      }).id;
      recordError({ message: 'second', name: 'Error', detail: null });
    });
    expect(screen.getAllByTestId('row').map((el) => el.textContent)).toEqual([
      'second',
      'first',
    ]);

    act(() => {
      markErrorReported(firstId);
    });
    expect(screen.getAllByTestId('row')[1]).toHaveTextContent(
      'first (reported)',
    );

    act(() => {
      setErrorLogUser('someone-else');
    });
    expect(screen.getByTestId('count')).toHaveTextContent('0');
    expect(screen.queryAllByTestId('row')).toHaveLength(0);
  });
});
