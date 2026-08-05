/**
 * DOM-identity gate for the ConfirmDeleteDialog extraction.
 *
 * Snapshots were captured BEFORE the three delete dialogs were refactored
 * onto the shared ConfirmDeleteDialog base. The refactor must not change
 * rendered output, so these snapshots must pass WITHOUT --update. If a
 * snapshot ever needs updating, the change is by definition not
 * behavior-preserving; treat that as a bug in the refactor, not the test.
 *
 * All Ionic/layout dependencies are mocked identically pre and post
 * refactor, so any snapshot diff is attributable to the dialogs themselves.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { of } from 'rxjs';
import type {
  Category,
  Flow,
  FlowEvent,
} from '@my-eb-app/shared/types/budget-tracker';

vi.mock('firebase/app', () => ({ initializeApp: vi.fn(() => ({})) }));
vi.mock('firebase/auth', () => ({
  getAuth: vi.fn(() => ({})),
  GoogleAuthProvider: class {
    setCustomParameters = vi.fn();
  },
  connectAuthEmulator: vi.fn(),
}));
vi.mock('firebase/storage', () => ({ getStorage: vi.fn(() => ({})) }));

const mockBudgetTrackerService = {
  getChangesCountForFlow: vi.fn().mockReturnValue(0),
  flowEventChanges$: of([]),
  // `flows$` is the current stream name (the Item -> Flow rename). This mock
  // still said `items$`, so the delete dialogs read undefined and threw; that
  // went unnoticed only because their impact analysis used to swallow any
  // failure into a count of zero, which happens to look like the empty state
  // these snapshots capture. The dialogs now surface the failure instead, so
  // the stream has to be named correctly for the empty state to be reached.
  flows$: of<Flow[]>([]),
  categories$: of<Category[]>([]),
};

vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({ budgetTrackerService: mockBudgetTrackerService }),
}));

vi.mock('@/core/components/StandardModalLayout', () => ({
  __esModule: true,
  default: ({ children, isOpen, title, useReadableFonts }: any) =>
    isOpen ? (
      <div
        data-testid="modal-layout"
        data-title={title}
        data-readable={String(!!useReadableFonts)}
      >
        {children}
      </div>
    ) : null,
}));

vi.mock('@/core/components/Icon', () => ({
  Icon: ({ slot, icon, ionIcon, color, style }: any) => (
    <span
      data-testid="icon"
      data-slot={slot}
      data-icon={icon ?? String(ionIcon)}
      data-color={color}
      style={style}
    />
  ),
}));

vi.mock('@ionic/react', () => ({
  IonContent: ({ children }: any) => <div data-ion="content">{children}</div>,
  IonText: ({ children, color }: any) => (
    <span data-ion="text" data-color={color}>
      {children}
    </span>
  ),
  IonButton: ({ children, onClick, disabled, fill, color, className }: any) => (
    <button
      onClick={onClick}
      disabled={disabled}
      data-fill={fill}
      data-color={color}
      className={className}
    >
      {children}
    </button>
  ),
  IonItem: ({ children }: any) => <div data-ion="item">{children}</div>,
  IonLabel: ({ children }: any) => <label data-ion="label">{children}</label>,
  IonSelect: ({ children, value, placeholder }: any) => (
    <div data-ion="select" data-value={value} data-placeholder={placeholder}>
      {children}
    </div>
  ),
  IonSelectOption: ({ children, value }: any) => (
    <div data-ion="select-option" data-value={value}>
      {children}
    </div>
  ),
}));

vi.mock('ionicons/icons', () => ({ walletOutline: 'wallet-outline' }));

import FlowDeleteConfirmDialog from './items-mgmt/components/FlowDeleteConfirmDialog';
import CategoryDeleteConfirmDialog from './categories-mgmt/components/CategoryDeleteConfirmDialog';
import FlowEventDeleteConfirmDialog from './planner/components/FlowEventDeleteConfirmDialog';

const sampleFlow: Flow = {
  id: 'item-1',
  bgt: 'budget-1',
  nm: 'Banner Life Insurance',
  act: 'acc-1',
  cat: 'cat-1',
  auto: false,
  sort: 1,
  upd: '2026-05-01',
  sch: [
    {
      id: 'sch-1',
      amt: 9791,
      rep: true,
      weekly: false,
      evy: 1,
      dts: [1],
      res: [1, 2],
      del: [3],
    },
  ],
} as Flow;

const sampleCategory: Category = {
  id: 'cat-1',
  bgt: 'budget-1',
  typ: 'E',
  nm: 'Groceries',
  sort: 1,
  upd: '2026-05-01',
} as Category;

const sampleEvent = {
  header: false,
  id: 'evt1',
  index: 0,
  schId: '00000000-0000-0000-0000-000000000001',
  pos: 1,
  nm: 'Groceries',
  displayName: 'Groceries (1)',
  sort: 0,
  amt: 30000,
  effAmt: 30000,
  remAmt: 30000,
  actAmt: 30000,
  txTotal: 0,
  sts: 'S',
  dueOn: new Date('2026-05-01T12:00:00Z'),
  payOn: new Date('2026-05-01T12:00:00Z'),
  adj: 0,
  totals: [],
  item: {
    id: 'item-1',
    nm: 'Groceries',
    trk: true,
    act: 'a1',
    cat: 'c1',
    account: { id: 'a1', nm: 'Checking', bal: 0 },
    category: { id: 'c1', nm: 'Food', typ: 'E' },
  },
  schedule: { id: 's1', amt: 30000, rep: true },
  change: {
    id: 'c1',
    budgetId: 'b1',
    itemId: 'item-1',
    pos: 1,
    txs: [{ id: 't1', amount: 4000, date: new Date('2026-05-01T12:00:00Z') }],
  },
} as unknown as FlowEvent;

describe('delete dialogs render identical DOM before and after the ConfirmDeleteDialog extraction', () => {
  it('FlowDeleteConfirmDialog (with payment history)', async () => {
    const { container } = render(
      <FlowDeleteConfirmDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={vi.fn()}
        flow={sampleFlow}
      />,
    );
    // analysis resolves synchronously via of([]); wait for the button to be sure
    await screen.findByRole('button');
    expect(container.innerHTML).toMatchSnapshot();
  });

  it('CategoryDeleteConfirmDialog (simple confirm, no items affected)', async () => {
    const { container } = render(
      <CategoryDeleteConfirmDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={vi.fn()}
        category={sampleCategory}
      />,
    );
    await screen.findByRole('button');
    expect(container.innerHTML).toMatchSnapshot();
  });

  it('FlowEventDeleteConfirmDialog (tracked event with transactions warning)', () => {
    const { container } = render(
      <FlowEventDeleteConfirmDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={vi.fn()}
        flowEvent={sampleEvent}
      />,
    );
    expect(container.innerHTML).toMatchSnapshot();
  });

  it('all three render nothing when closed', () => {
    const a = render(
      <FlowDeleteConfirmDialog
        isOpen={false}
        onClose={vi.fn()}
        onConfirm={vi.fn()}
        flow={sampleFlow}
      />,
    );
    const b = render(
      <CategoryDeleteConfirmDialog
        isOpen={false}
        onClose={vi.fn()}
        onConfirm={vi.fn()}
        category={sampleCategory}
      />,
    );
    const c = render(
      <FlowEventDeleteConfirmDialog
        isOpen={false}
        onClose={vi.fn()}
        onConfirm={vi.fn()}
        flowEvent={sampleEvent}
      />,
    );
    expect(a.container.innerHTML).toBe('');
    expect(b.container.innerHTML).toBe('');
    expect(c.container.innerHTML).toBe('');
  });
});
