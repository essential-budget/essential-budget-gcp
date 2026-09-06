/**
 * R6's second proof (Amendment A1 #7): the sentinel render.
 *
 * `supportStrings.test.ts` scans the feature's sources for a stray literal;
 * this renders the modal with EVERY entry of the string table replaced by a
 * sentinel and asserts that nothing else reaches the screen. A word the
 * scanner's regexes could miss (one built in a helper, one inside a
 * template) surfaces here as text that is neither a sentinel nor one of the
 * two sources the modal is allowed to show from: the shared category labels
 * and the values it is handed (the version and platform of R5's facts line).
 */
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { SUPPORT_CATEGORY_LABELS } from '@my-eb-app/shared/schemas/support';

const { sentinelise, sentinels } = vi.hoisted(() => {
  const sentinels: string[] = [];
  /** Every leaf of the table becomes `S<n>`; a template becomes `() => S<n>`. */
  const sentinelise = (source: unknown): unknown => {
    if (typeof source === 'string' || typeof source === 'function') {
      const sentinel = `S${sentinels.length}`;
      sentinels.push(sentinel);
      return typeof source === 'string' ? sentinel : () => sentinel;
    }
    return Object.fromEntries(
      Object.entries(source as Record<string, unknown>).map(([key, value]) => [
        key,
        sentinelise(value),
      ]),
    );
  };
  return { sentinelise, sentinels };
});

vi.mock('./supportStrings', async () => {
  const actual =
    await vi.importActual<typeof import('./supportStrings')>(
      './supportStrings',
    );
  return { ...actual, SUPPORT_STRINGS: sentinelise(actual.SUPPORT_STRINGS) };
});

vi.mock('./services/SupportApiService', () => ({
  supportApiService: {
    createTicket: vi.fn(),
    getProfile: vi.fn().mockResolvedValue({ providedName: null }),
    uploadAttachment: vi.fn(),
  },
}));
vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({ requestOrThrow: vi.fn() }),
}));
vi.mock('@/core/hooks/useAppToast', () => ({
  useAppToast: () => ({ present: vi.fn() }),
}));
vi.mock('@/core/utils/VersionUtils', () => ({
  getCurrentVersion: () => '9.9.9',
}));
vi.mock('@/core/features/platform/services/PlatformService', () => ({
  PlatformService: { getPlatform: () => 'ios' },
}));
vi.mock('@/core/components/Icon', () => ({ Icon: () => null }));
vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({
    title,
    children,
  }: {
    title: React.ReactNode;
    children: React.ReactNode;
  }) => (
    <div data-testid="modal">
      <span>{title}</span>
      {children}
    </div>
  ),
}));

// Every Ionic element the modal and its picker use renders as a plain
// wrapper: the text the user would see is preserved, which is all this test
// looks at.
vi.mock('@ionic/react', () => {
  const wrapper =
    (name: string) =>
    ({ children }: { children?: React.ReactNode }) => (
      <div data-ion={name}>{children}</div>
    );
  return {
    IonButton: wrapper('IonButton'),
    IonInput: wrapper('IonInput'),
    IonItem: wrapper('IonItem'),
    IonLabel: wrapper('IonLabel'),
    IonList: wrapper('IonList'),
    IonNote: wrapper('IonNote'),
    IonRadio: wrapper('IonRadio'),
    IonRadioGroup: wrapper('IonRadioGroup'),
    IonSpinner: wrapper('IonSpinner'),
    IonTextarea: wrapper('IonTextarea'),
  };
});

import SupportTicketModal from './SupportTicketModal';

/** What the modal may show besides the (sentinelised) table's own words. */
const ALLOWED = new Set<string>(Object.values(SUPPORT_CATEGORY_LABELS));

function visibleTexts(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll('*'))
    .flatMap((element) =>
      Array.from(element.childNodes)
        .filter((node) => node.nodeType === Node.TEXT_NODE)
        .map((node) => (node.textContent ?? '').trim()),
    )
    .filter((text) => text.length > 0);
}

describe('the modal renders only from the string table (R6)', () => {
  it('replaces every leaf of the table, so the render below is not vacuous', () => {
    expect(sentinels.length).toBeGreaterThan(20);
  });

  it('shows no word the table did not give it', () => {
    const { container } = render(
      <SupportTicketModal isOpen preset={{}} onClose={vi.fn()} />,
    );

    const texts = visibleTexts(container);
    expect(texts.length).toBeGreaterThan(0);
    expect(
      texts.filter((text) => !/^S\d+$/.test(text) && !ALLOWED.has(text)),
    ).toEqual([]);
  });

  it('catches a literal the scanner could miss (self-check)', () => {
    const Leaky: React.FC = () => <div>{`Sorry about ${'that'}`}</div>;
    const { container } = render(<Leaky />);
    expect(
      visibleTexts(container).filter(
        (text) => !/^S\d+$/.test(text) && !ALLOWED.has(text),
      ),
    ).toEqual(['Sorry about that']);
  });
});
