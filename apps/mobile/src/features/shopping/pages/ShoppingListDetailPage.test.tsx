/**
 * ShoppingListDetailPage: one list with its priced items + insights (plan
 * sections 7.1, 11). Covers loading/error/empty states, item rendering + the row
 * actions (check off / edit / delete) over `useShoppingListDetail`, and the
 * drag-and-drop add-source surface (D16): the "Add from recipe or receipt" button
 * opens AddToListSheet, whose recipe / receipt confirm handlers are wired to the
 * hook's `addRecipes` / `addReceipts`. Child components + hooks are mocked.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type {
  ShoppingListDetail,
  EnrichedShoppingListItem,
} from '@my-eb-app/shared/schemas/budget-tracker';

const h = vi.hoisted(() => ({
  navigate: vi.fn(),
  goBack: vi.fn(),
  useShoppingListDetail: vi.fn(),
  useProductMappings: vi.fn(),
  useAssignableMembers: vi.fn(),
  useTripPlan: vi.fn(),
  setPlan: vi.fn(),
  publishList: vi.fn(async () => ({ slug: 's', title: 't' })),
  sharePublished: vi.fn(),
}));

vi.mock('react-router', () => ({
  useParams: () => ({ budgetId: 'b1', listId: 'l1' }),
}));
vi.mock('@/core/hooks/useNavigation', () => ({
  useNavigation: () => ({ navigate: h.navigate, goBack: h.goBack }),
}));
vi.mock('@/core/components/AppHeader/AppHeaderContext', () => ({
  useSetAppHeaderConfig: () => vi.fn(),
}));
vi.mock('@/core/components/DelayedSpinner', () => ({
  default: () => <div>loading</div>,
}));
vi.mock('@/core/components/ConfirmDeleteDialog', () => ({
  default: ({ isOpen, onConfirm, onClose, confirmLabel }: any) =>
    isOpen ? (
      <div>
        <button onClick={() => void onConfirm()}>{confirmLabel}</button>
        <button onClick={onClose}>cancel-delete</button>
      </div>
    ) : null,
}));
vi.mock('@/core/features/app/Routes', () => ({
  ROUTES: {
    BUDGET_TRACKER_RECEIPTS: '/tracker/budget/:budgetId/receipts',
    BUDGET_TRACKER_SHOPPING_LISTS: '/tracker/budget/:budgetId/shopping-lists',
  },
}));
vi.mock('../hooks/useShoppingListDetail', () => ({
  useShoppingListDetail: h.useShoppingListDetail,
}));
vi.mock('../hooks/useProductMappings', () => ({
  useProductMappings: h.useProductMappings,
}));
vi.mock('../hooks/useAssignableMembers', () => ({
  useAssignableMembers: h.useAssignableMembers,
}));
vi.mock('../hooks/useTripPlan', () => ({
  useTripPlan: h.useTripPlan,
  basketSignature: (items: EnrichedShoppingListItem[]) =>
    items.map((i) => i.id).join('|'),
}));
vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({ settings: { id: 'me' } }),
}));
vi.mock('../components/groupItems', () => ({
  groupItemsByAisle: (items: EnrichedShoppingListItem[]) =>
    items.length ? [{ key: 'g', label: 'Aisle', title: 'Aisle', items }] : [],
  groupItemsByStore: (items: EnrichedShoppingListItem[]) =>
    items.length ? [{ key: 's', label: 'Store', title: 'Store', items }] : [],
}));
vi.mock('../components/TripPlanBar', () => ({
  default: ({ plan, onChange }: any) => (
    <div>
      <div>trip-plan-{String(plan)}</div>
      <button onClick={() => onChange('split')}>choose-split</button>
    </div>
  ),
  splitStoreCount: () => 2,
}));
// Child components reduced to markers / minimal interactive stand-ins.
vi.mock('../components/AisleSection', () => ({
  default: ({
    group,
    onToggle,
    onEdit,
    onDelete,
    onAssign,
    resolveAssignee,
  }: any) => (
    <div>
      {group.items.map((it: EnrichedShoppingListItem) => (
        <div key={it.id}>
          <span>{it.nm}</span>
          <button onClick={() => onToggle(it, true)}>check-{it.nm}</button>
          <button onClick={() => onEdit(it)}>edit-{it.nm}</button>
          <button onClick={() => onDelete(it)}>delete-{it.nm}</button>
          <button onClick={() => onAssign(it)}>assign-{it.nm}</button>
          <span>
            label-{it.nm}-{String(resolveAssignee(it))}
          </span>
        </div>
      ))}
    </div>
  ),
}));
vi.mock('../components/AddItemBar', () => ({
  default: ({ onAdd }: any) => (
    <button onClick={() => onAdd({ nm: 'typed' })}>add-bar</button>
  ),
}));
vi.mock('../components/BasketTotalBar', () => ({
  default: ({ plan }: any) => (
    <div>basket-bar-{plan ? `${plan.label}-${plan.total}` : 'estimate'}</div>
  ),
}));
// ItemEditModal (product editor): expose the budget-flow mapping wiring so the
// page's setBudgetFlow / editMappedFlowId paths are exercised (slice 3.2).
vi.mock('../components/ItemEditModal', () => ({
  default: ({ isOpen, mappedFlowId, onSetBudgetFlow }: any) =>
    isOpen ? (
      <div>
        <div>edit-modal</div>
        <div>mapped-{String(mappedFlowId)}</div>
        <button onClick={() => onSetBudgetFlow('f-2')}>map-to-f2</button>
        <button onClick={() => onSetBudgetFlow(null)}>map-to-none</button>
      </div>
    ) : null,
}));
// AssigneePickerSheet: expose buttons firing onAssign(memberId) / onAssign(null)
// + the close affordance.
vi.mock('../components/AssigneePickerSheet', () => ({
  default: ({ isOpen, onAssign, onClose, currentAssignee }: any) =>
    isOpen ? (
      <div>
        <div>assignee-sheet</div>
        <div>cur-{String(currentAssignee)}</div>
        <button onClick={() => onAssign('u-sam')}>pick-sam</button>
        <button onClick={() => onAssign(null)}>pick-unassign</button>
        <button onClick={onClose}>assignee-close</button>
      </div>
    ) : null,
}));
vi.mock('../components/ListInsights', () => ({
  default: () => <div>insights</div>,
}));
vi.mock('../components/CloseoutSummaryBanner', () => ({
  default: () => <div>closeout</div>,
}));
// AddToListSheet: expose buttons firing the two confirm handlers + onClose.
vi.mock('../components/AddToListSheet', () => ({
  default: ({ isOpen, onConfirmRecipes, onConfirmReceipts, onClose }: any) =>
    isOpen ? (
      <div>
        <div>add-source-sheet</div>
        <button onClick={() => void onConfirmRecipes([{ recipeId: 'r1' }])}>
          confirm-recipes
        </button>
        <button onClick={() => void onConfirmReceipts(['rc1'])}>
          confirm-receipts
        </button>
        <button onClick={onClose}>sheet-close</button>
      </div>
    ) : null,
}));
vi.mock('@/features/publishing/hooks/usePublishing', () => ({
  usePublishing: () => ({
    publishList: h.publishList,
    sharePublished: h.sharePublished,
  }),
}));
vi.mock('@/features/publishing/components/PublishSheet', () => ({
  default: ({ isOpen, onPublish, onClose, kind }: any) =>
    isOpen ? (
      <div>
        <div>publish-sheet-{kind}</div>
        <button onClick={() => void onPublish({})}>publish-confirm</button>
        <button onClick={onClose}>publish-close</button>
      </div>
    ) : null,
}));
vi.mock('@ionic/react', () => ({
  IonPage: ({ children }: any) => <div>{children}</div>,
  IonHeader: ({ children }: any) => <div>{children}</div>,
  IonContent: ({ children }: any) => <div>{children}</div>,
  IonList: ({ children }: any) => <div>{children}</div>,
  IonText: ({ children }: any) => <span>{children}</span>,
  IonButtons: ({ children }: any) => <div>{children}</div>,
  IonButton: ({ children, onClick, ...rest }: any) => (
    <button aria-label={rest['aria-label']} onClick={onClick}>
      {children}
    </button>
  ),
  IonIcon: () => <span />,
}));
// Mock the toolbar (like ShoppingListsPage.test) so its action buttons render
// directly, rather than exercising the real overflow measurement in jsdom.
vi.mock('@/core/components/EBToolbar', () => ({
  EBToolbar: ({ leftContent, rightItems = [] }: any) => (
    <div>
      {leftContent}
      {/* Icon-only like the real IconButton: aria-label, no visible text (so it
          doesn't collide with same-named dialog buttons). */}
      {rightItems.map((it: any) => (
        <button key={it.id} aria-label={it.label} onClick={it.onClick} />
      ))}
    </div>
  ),
}));
vi.mock('@/core/components/IconButton', () => ({
  IconButton: ({ ariaLabel, onClick }: any) => (
    <button aria-label={ariaLabel} onClick={onClick}>
      {ariaLabel}
    </button>
  ),
}));

import ShoppingListDetailPage from './ShoppingListDetailPage';

const anItem = (
  over: Partial<EnrichedShoppingListItem> = {},
): EnrichedShoppingListItem => ({
  id: 'i1',
  listId: 'l1',
  bgt: 'b1',
  nm: 'milk',
  qty: 1,
  taxonomyVer: 1,
  chk: false,
  sort: 0,
  cre: new Date(),
  upd: new Date(),
  ver: 1,
  estSource: 'none',
  ...over,
});

const detail = (
  over: Partial<ShoppingListDetail> = {},
): ShoppingListDetail => ({
  list: {
    id: 'l1',
    bgt: 'b1',
    nm: 'Groceries',
    arch: false,
    sort: 0,
    itemCount: 1,
    cre: new Date(),
    upd: new Date(),
    ver: 1,
  },
  items: [anItem()],
  basket: { total: 0, pricedCount: 0, unpricedCount: 1, cur: 'USD' },
  ...over,
});

function mockHook(over: Record<string, unknown> = {}) {
  const base = {
    detail: detail(),
    isLoading: false,
    error: null,
    reload: vi.fn(),
    addItem: vi.fn(async () => {}),
    setItemChecked: vi.fn(async () => {}),
    assignItem: vi.fn(async () => {}),
    editItem: vi.fn(async () => {}),
    deleteItem: vi.fn(async () => {}),
    deleteList: vi.fn(async () => {}),
    addRecipes: vi.fn(async () => {}),
    addReceipts: vi.fn(async () => {}),
    ...over,
  };
  h.useShoppingListDetail.mockReturnValue(base);
  return base;
}

let mappingMock: {
  flows: unknown[];
  categories: unknown[];
  resolve: ReturnType<typeof vi.fn>;
  ruleFor: ReturnType<typeof vi.fn>;
  setAlways: ReturnType<typeof vi.fn>;
  setJustThisTime: ReturnType<typeof vi.fn>;
  unmap: ReturnType<typeof vi.fn>;
};

beforeEach(() => {
  vi.clearAllMocks();
  mappingMock = {
    flows: [],
    categories: [],
    resolve: vi.fn(() => null),
    ruleFor: vi.fn(() => undefined),
    setAlways: vi.fn(),
    setJustThisTime: vi.fn(),
    unmap: vi.fn(),
  };
  h.useProductMappings.mockReturnValue(mappingMock);
  h.useAssignableMembers.mockReturnValue({
    members: [{ pgUserId: 'u-sam', label: 'Sam' }],
    isLoading: false,
    labelFor: (id: string | undefined) => (id === 'u-sam' ? 'Sam' : undefined),
    reload: vi.fn(),
  });
  h.useTripPlan.mockReturnValue({
    comparison: null,
    plan: null,
    setPlan: h.setPlan,
  });
});

/** A ready trip plan: Kroger covers the basket in one stop, or split for less. */
const readyComparison = (over: Record<string, unknown> = {}) => ({
  state: 'ready' as const,
  cur: 'USD',
  basketCount: 2,
  pricedCount: 2,
  cheapestStore: 'Kroger',
  cheapestStoreTotal: 5840,
  cheapestStoreCoverage: 2,
  splitTotal: 5410,
  savedBySplitting: 430,
  perItem: [],
  stores: [],
  ...over,
});

describe('ShoppingListDetailPage', () => {
  it('shows the spinner while first loading', () => {
    mockHook({ detail: null, isLoading: true });
    render(<ShoppingListDetailPage />);
    expect(screen.getByText('loading')).toBeInTheDocument();
  });

  it('shows the error state with a retry', () => {
    const hook = mockHook({ detail: null, error: 'nope' });
    render(<ShoppingListDetailPage />);
    expect(screen.getByText('nope')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Try again'));
    expect(hook.reload).toHaveBeenCalledOnce();
  });

  it('shows the empty state when the list has no items', () => {
    mockHook({
      detail: detail({
        items: [],
        basket: { total: 0, pricedCount: 0, unpricedCount: 0, cur: 'USD' },
      }),
    });
    render(<ShoppingListDetailPage />);
    expect(screen.getByText('This list is empty')).toBeInTheDocument();
  });

  it('renders items and fires the row actions', async () => {
    const hook = mockHook();
    render(<ShoppingListDetailPage />);
    expect(screen.getByText('milk')).toBeInTheDocument();

    fireEvent.click(screen.getByText('check-milk'));
    await waitFor(() => expect(hook.setItemChecked).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByText('delete-milk'));
    await waitFor(() => expect(hook.deleteItem).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByText('edit-milk'));
    expect(screen.getByText('edit-modal')).toBeInTheDocument();
  });

  it('hides the trip plan and keeps the plain estimate when no plan is available', () => {
    mockHook();
    render(<ShoppingListDetailPage />);
    expect(screen.queryByText(/^trip-plan-/)).not.toBeInTheDocument();
    expect(screen.getByText('basket-bar-estimate')).toBeInTheDocument();
  });

  it('offers the trip plan once a comparison is ready', () => {
    h.useTripPlan.mockReturnValue({
      comparison: readyComparison(),
      plan: null,
      setPlan: h.setPlan,
    });
    mockHook();
    render(<ShoppingListDetailPage />);
    expect(screen.getByText('trip-plan-null')).toBeInTheDocument();
    // No plan chosen yet, so the bar still shows the plain estimate.
    expect(screen.getByText('basket-bar-estimate')).toBeInTheDocument();
  });

  it('choosing a plan hands it to the hook', () => {
    h.useTripPlan.mockReturnValue({
      comparison: readyComparison(),
      plan: null,
      setPlan: h.setPlan,
    });
    mockHook();
    render(<ShoppingListDetailPage />);
    fireEvent.click(screen.getByText('choose-split'));
    expect(h.setPlan).toHaveBeenCalledWith('split');
  });

  it('the one-stop plan shows that store total on the basket bar', () => {
    h.useTripPlan.mockReturnValue({
      comparison: readyComparison(),
      plan: 'onestop',
      setPlan: h.setPlan,
    });
    mockHook();
    render(<ShoppingListDetailPage />);
    expect(screen.getByText('basket-bar-At Kroger-5840')).toBeInTheDocument();
  });

  it('the split plan shows the split total on the basket bar', () => {
    h.useTripPlan.mockReturnValue({
      comparison: readyComparison(),
      plan: 'split',
      setPlan: h.setPlan,
    });
    mockHook();
    render(<ShoppingListDetailPage />);
    expect(
      screen.getByText('basket-bar-Buying at 2 stores-5410'),
    ).toBeInTheDocument();
  });

  it('maps the edited product to a budget flow, and unmaps via its saved rule (slice 3.2)', () => {
    mockHook({
      detail: detail({ items: [anItem({ prod: 'milk-canon' })] }),
    });
    mappingMock.resolve.mockReturnValue({
      flow: { id: 'f-1', nm: 'Groceries' },
      viaOverride: false,
    });
    mappingMock.ruleFor.mockReturnValue({ id: 'rule-1' });
    render(<ShoppingListDetailPage />);

    fireEvent.click(screen.getByText('edit-milk'));
    // The edited product's current mapping resolves to the Flow id.
    expect(screen.getByText('mapped-f-1')).toBeInTheDocument();
    expect(mappingMock.resolve).toHaveBeenCalledWith('milk-canon', 1);

    // Picking a flow persists the "always" rule for the product's canonical.
    fireEvent.click(screen.getByText('map-to-f2'));
    expect(mappingMock.setAlways).toHaveBeenCalledWith('milk-canon', 1, 'f-2');

    // Picking "None" unmaps via the saved rule's id.
    fireEvent.click(screen.getByText('map-to-none'));
    expect(mappingMock.unmap).toHaveBeenCalledWith('rule-1');
  });

  it('adds a typed item via the add bar', async () => {
    const hook = mockHook();
    render(<ShoppingListDetailPage />);
    fireEvent.click(screen.getByText('add-bar'));
    await waitFor(() =>
      expect(hook.addItem).toHaveBeenCalledWith({ nm: 'typed' }),
    );
  });

  it('opens the add-source sheet and materializes selected recipes (D16)', async () => {
    const hook = mockHook();
    render(<ShoppingListDetailPage />);
    fireEvent.click(screen.getByLabelText('Add from recipe or receipt'));
    expect(screen.getByText('add-source-sheet')).toBeInTheDocument();

    fireEvent.click(screen.getByText('confirm-recipes'));
    await waitFor(() =>
      expect(hook.addRecipes).toHaveBeenCalledWith([{ recipeId: 'r1' }]),
    );
  });

  it('materializes selected past receipts from the sheet (D16)', async () => {
    const hook = mockHook();
    render(<ShoppingListDetailPage />);
    fireEvent.click(screen.getByLabelText('Add from recipe or receipt'));
    fireEvent.click(screen.getByText('confirm-receipts'));
    await waitFor(() => expect(hook.addReceipts).toHaveBeenCalledWith(['rc1']));
  });

  it('closes the add-source sheet', () => {
    mockHook();
    render(<ShoppingListDetailPage />);
    fireEvent.click(screen.getByLabelText('Add from recipe or receipt'));
    fireEvent.click(screen.getByText('sheet-close'));
    expect(screen.queryByText('add-source-sheet')).not.toBeInTheDocument();
  });

  it('opens the publish sheet, publishes this list, and closes it', async () => {
    mockHook();
    render(<ShoppingListDetailPage />);
    fireEvent.click(screen.getByLabelText('Publish list'));
    expect(screen.getByText('publish-sheet-list')).toBeInTheDocument();
    fireEvent.click(screen.getByText('publish-confirm'));
    await waitFor(() => expect(h.publishList).toHaveBeenCalledWith('l1', {}));
    fireEvent.click(screen.getByText('publish-close'));
    expect(screen.queryByText('publish-sheet-list')).not.toBeInTheDocument();
  });

  it('deletes this list from the toolbar and returns to the lists page', async () => {
    const hook = mockHook();
    render(<ShoppingListDetailPage />);
    // Toolbar trash button opens the confirm dialog; confirming deletes + leaves.
    fireEvent.click(screen.getByLabelText('Delete list'));
    fireEvent.click(screen.getByText('Delete list', { selector: 'button' }));
    await waitFor(() => expect(hook.deleteList).toHaveBeenCalledOnce());
    expect(h.navigate).toHaveBeenCalledWith(
      '/tracker/budget/b1/shopping-lists',
    );
  });

  describe('assignment (7.1b, D12 model C)', () => {
    // The row renders this label as "For {label}", so the viewer's own items
    // must resolve to "you" ("For you"). Returning "Mine" here read as
    // "For Mine" on screen.
    it('resolves "you" for the viewer\'s own items and a name for others', () => {
      mockHook({
        detail: detail({
          items: [anItem({ id: 'i1', nm: 'mine', asgn: 'me' })],
        }),
      });
      render(<ShoppingListDetailPage />);
      expect(screen.getByText('label-mine-you')).toBeInTheDocument();

      mockHook({
        detail: detail({
          items: [anItem({ id: 'i2', nm: 'theirs', asgn: 'u-sam' })],
        }),
      });
      render(<ShoppingListDetailPage />);
      expect(screen.getByText('label-theirs-Sam')).toBeInTheDocument();
    });

    it('assigns an item to a member via the toast-surfacing assignItem path (guardrail 4)', async () => {
      const hook = mockHook();
      render(<ShoppingListDetailPage />);
      fireEvent.click(screen.getByText('assign-milk'));
      expect(screen.getByText('assignee-sheet')).toBeInTheDocument();

      fireEvent.click(screen.getByText('pick-sam'));
      await waitFor(() =>
        expect(hook.assignItem).toHaveBeenCalledWith(
          expect.objectContaining({ id: 'i1' }),
          'u-sam',
        ),
      );
      // The modal-only editItem path is NOT borrowed for tap-to-act assignment
      // (that path would swallow a real failure with no toast).
      expect(hook.editItem).not.toHaveBeenCalled();
    });

    it('unassigns an item via assignItem(item, null)', async () => {
      const hook = mockHook({
        detail: detail({
          items: [anItem({ id: 'i1', nm: 'milk', asgn: 'u-sam' })],
        }),
      });
      render(<ShoppingListDetailPage />);
      fireEvent.click(screen.getByText('assign-milk'));
      fireEvent.click(screen.getByText('pick-unassign'));
      await waitFor(() =>
        expect(hook.assignItem).toHaveBeenCalledWith(
          expect.objectContaining({ id: 'i1' }),
          null,
        ),
      );
    });

    it("passes the open item's current assignee into the picker", () => {
      mockHook({
        detail: detail({
          items: [anItem({ id: 'i1', nm: 'milk', asgn: 'u-sam' })],
        }),
      });
      render(<ShoppingListDetailPage />);
      fireEvent.click(screen.getByText('assign-milk'));
      expect(screen.getByText('cur-u-sam')).toBeInTheDocument();
    });

    it('closes the assignee picker', () => {
      mockHook();
      render(<ShoppingListDetailPage />);
      fireEvent.click(screen.getByText('assign-milk'));
      expect(screen.getByText('assignee-sheet')).toBeInTheDocument();
      fireEvent.click(screen.getByText('assignee-close'));
      expect(screen.queryByText('assignee-sheet')).not.toBeInTheDocument();
    });
  });
});
