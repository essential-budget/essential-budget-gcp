/**
 * The consultants desk over a faked transport: add a contract (then
 * re-read the list, because a rate bump closes the previous row), load a
 * statement, and download the CSV the operator can send.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Consultant, ConsultantEquity } from '@my-eb-app/admin-shared';
import { CONSULTANT_STRINGS } from './strings';

const { proxyFetch } = vi.hoisted(() => ({
  proxyFetch: vi.fn(),
}));
vi.mock('@/lib/proxy-client', () => ({
  proxyFetch,
  proxyFetchBlob: vi.fn(),
}));

import { ConsultantsDesk } from './consultants-desk';

const ID = '77777777-7777-4777-8777-777777777777';
const ID_NEW = '88888888-8888-4888-8888-888888888888';
const NOW = '2026-09-20T16:00:00.000Z';
const LIST_PATH = 'api/admin/support/consultants';

const jordan: Consultant = {
  id: ID,
  name: 'Jordan Lee',
  consultantType: 'social_media',
  startsOn: '2026-09-20',
  endsOn: null,
  equityPercent: 5,
  notes: null,
  createdAt: NOW,
  updatedAt: NOW,
};

const raised: Consultant = {
  ...jordan,
  id: ID_NEW,
  startsOn: '2027-01-01',
  equityPercent: 8,
};

const closed: Consultant = {
  ...jordan,
  endsOn: '2026-12-31',
};

const equity: ConsultantEquity = {
  consultantId: ID,
  consultantName: 'Jordan Lee',
  consultantType: 'social_media',
  contractStartsOn: '2026-09-20',
  contractEndsOn: null,
  equityPercent: 5,
  rangeFrom: '2026-09-01',
  rangeTo: '2026-09-30',
  bookSubscriptions: 3,
  revenueCents: 3597,
  aiCostCents: 120,
  plaidCostCents: 90,
  paddleFeeCents: 297,
  hostingCostCents: 0,
  totalCostCents: 507,
  profitCents: 3090,
  equityOwedCents: 155,
};

function answers(status: number, json: unknown) {
  proxyFetch.mockResolvedValueOnce({ status, json });
}

function requestPath(index: number): string {
  return String(proxyFetch.mock.calls[index][0]);
}

beforeEach(() => {
  proxyFetch.mockReset();
  vi.stubGlobal(
    'confirm',
    vi.fn(() => true),
  );
});

describe('ConsultantsDesk', () => {
  it('lists contracts, then a create re-reads because a prior row may have closed', async () => {
    answers(200, { consultants: [jordan] });
    answers(201, { consultant: raised });
    answers(200, { consultants: [raised, closed] });
    render(<ConsultantsDesk />);

    expect(
      await screen.findByRole('heading', {
        level: 3,
        name: 'Jordan Lee',
      }),
    ).toBeInTheDocument();
    expect(screen.getByText('5%')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(CONSULTANT_STRINGS.add.name), {
      target: { value: 'Jordan Lee' },
    });
    fireEvent.change(screen.getByLabelText(CONSULTANT_STRINGS.add.startsOn), {
      target: { value: '2027-01-01' },
    });
    fireEvent.change(
      screen.getByLabelText(CONSULTANT_STRINGS.add.equityPercent),
      { target: { value: '8' } },
    );
    fireEvent.click(
      screen.getByRole('button', { name: CONSULTANT_STRINGS.add.submit }),
    );

    await waitFor(() => expect(proxyFetch.mock.calls.length).toBe(3));
    expect(requestPath(0)).toBe(LIST_PATH);
    expect(requestPath(1)).toBe(LIST_PATH);
    expect(proxyFetch.mock.calls[1][1]).toMatchObject({ method: 'POST' });
    expect(JSON.parse(String(proxyFetch.mock.calls[1][1]?.body))).toEqual({
      name: 'Jordan Lee',
      consultantType: 'social_media',
      startsOn: '2027-01-01',
      endsOn: null,
      equityPercent: 8,
      notes: null,
    });
    expect(requestPath(2)).toBe(LIST_PATH);
    expect(screen.getByText('8%')).toBeInTheDocument();
    expect(screen.getByText('2026-12-31')).toBeInTheDocument();
    expect(window.confirm).toHaveBeenCalledTimes(1);
  });

  it('keeps Add disabled when the percent field is blank', async () => {
    answers(200, { consultants: [] });
    render(<ConsultantsDesk />);
    await screen.findByText(CONSULTANT_STRINGS.list.empty);

    fireEvent.change(screen.getByLabelText(CONSULTANT_STRINGS.add.name), {
      target: { value: 'Jordan Lee' },
    });
    fireEvent.change(screen.getByLabelText(CONSULTANT_STRINGS.add.startsOn), {
      target: { value: '2026-09-20' },
    });
    fireEvent.change(
      screen.getByLabelText(CONSULTANT_STRINGS.add.equityPercent),
      { target: { value: '' } },
    );

    expect(
      screen.getByRole('button', { name: CONSULTANT_STRINGS.add.submit }),
    ).toBeDisabled();
  });

  it('does not create when the operator declines closing a live window', async () => {
    answers(200, { consultants: [jordan] });
    vi.stubGlobal(
      'confirm',
      vi.fn(() => false),
    );
    render(<ConsultantsDesk />);
    expect(
      await screen.findByRole('heading', { level: 3, name: 'Jordan Lee' }),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(CONSULTANT_STRINGS.add.name), {
      target: { value: 'Jordan Lee' },
    });
    fireEvent.change(screen.getByLabelText(CONSULTANT_STRINGS.add.startsOn), {
      target: { value: '2027-01-01' },
    });
    fireEvent.click(
      screen.getByRole('button', { name: CONSULTANT_STRINGS.add.submit }),
    );

    await waitFor(() => expect(window.confirm).toHaveBeenCalled());
    expect(proxyFetch.mock.calls.length).toBe(1);
  });

  it('loads a statement for the selected contract and downloads CSV', async () => {
    answers(200, { consultants: [jordan] });
    answers(200, { equity });
    const href = 'blob:statement';
    const create = vi.fn(() => href);
    const revoke = vi.fn();
    vi.stubGlobal('URL', {
      createObjectURL: create,
      revokeObjectURL: revoke,
    });
    const click = vi.fn();
    const remove = vi.fn();
    const link = {
      href: '',
      download: '',
      rel: '',
      click,
      remove,
    } as unknown as HTMLAnchorElement;
    const originalCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation(((
      tagName: string,
      options?: ElementCreationOptions,
    ) => {
      if (tagName === 'a') return link;
      return originalCreateElement(tagName, options);
    }) as typeof document.createElement);
    vi.spyOn(document.body, 'append').mockImplementation(() => {});

    render(<ConsultantsDesk />);
    fireEvent.click(
      await screen.findByRole('button', {
        name: CONSULTANT_STRINGS.list.select,
      }),
    );
    fireEvent.click(
      screen.getByRole('button', { name: CONSULTANT_STRINGS.statement.load }),
    );

    await screen.findByRole('button', {
      name: CONSULTANT_STRINGS.statement.downloadCsv,
    });
    expect(requestPath(1)).toContain(`${LIST_PATH}/${ID}/equity?`);

    fireEvent.click(
      screen.getByRole('button', {
        name: CONSULTANT_STRINGS.statement.downloadCsv,
      }),
    );
    expect(link.download).toBe(
      'jordan-lee-social-media-equity-2026-09-01-2026-09-30.csv',
    );
    expect(click).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
