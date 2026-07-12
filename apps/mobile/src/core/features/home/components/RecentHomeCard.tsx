import React, { useState } from 'react';
import { useHistory } from 'react-router-dom';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { SelectionModal } from '@/core/components/SelectionModal';
import HomeCard, { HomeCardItem } from './HomeCard';
import { makeRecentId, splitRecentId } from '../utils/recentItems';
import type { RecentHomeItem } from '@my-eb-app/shared/schemas/budget-tracker';

interface RecentHomeCardProps {
  title: string;
  icon: string;
  ariaLabel: string;
  emptyTitle: string;
  emptyMessage: string;
  /** Route (with :budgetId) opened when a budget is picked from the header menu. */
  headerRoute: string;
  /** Label for the "Open <X>" header-menu title. */
  headerLabel: string;
  /** Builds an item's budget-scoped detail route from its budget + item id. */
  buildDetailRoute: (budgetId: string, itemId: string) => string;
  recent: RecentHomeItem[] | null;
}

/**
 * One home "Recent" card (receipts / shopping lists / recipes). HomePage owns
 * the single dashboard request and passes each card its slice. The header menu's
 * budget list comes from the shared, app-cached useApp().budgets.
 */
const RecentHomeCard: React.FC<RecentHomeCardProps> = ({
  title,
  icon,
  ariaLabel,
  emptyTitle,
  emptyMessage,
  headerRoute,
  headerLabel,
  buildDetailRoute,
  recent,
}) => {
  const history = useHistory();
  const { budgets } = useApp();
  const [menuOpen, setMenuOpen] = useState(false);

  const items: HomeCardItem[] | null =
    recent === null
      ? null
      : recent.map((r) => ({
          id: makeRecentId(r.budgetId, r.id),
          label: r.label,
          sublabel: r.budgetName,
        }));

  const handleItemClick = (item: HomeCardItem) => {
    const { budgetId, itemId } = splitRecentId(item.id);
    history.push(buildDetailRoute(budgetId, itemId));
  };

  return (
    <>
      <HomeCard
        title={title}
        icon={icon}
        count={recent?.length ?? 0}
        items={items}
        emptyTitle={emptyTitle}
        emptyMessage={emptyMessage}
        onItemClick={handleItemClick}
        onHeaderClick={() => setMenuOpen(true)}
        ariaLabel={ariaLabel}
      />
      <SelectionModal
        isOpen={menuOpen}
        onClose={() => setMenuOpen(false)}
        title={`Open ${headerLabel}`}
        options={[...(budgets ?? [])]
          .sort((a, b) => a.nm.localeCompare(b.nm))
          .map((b) => ({ id: b.id, label: b.nm }))}
        onSelect={(id) => {
          history.push(headerRoute.replace(':budgetId', id));
          setMenuOpen(false);
        }}
      />
    </>
  );
};

export default RecentHomeCard;
