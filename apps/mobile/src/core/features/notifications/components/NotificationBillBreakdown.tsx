/**
 * NotificationBillBreakdown - the per-budget bill list for a bill-due digest.
 *
 * Shared by every surface that shows a digest:
 *  - `compact`  the inline mobile row (NotificationItem) and the bell dialog
 *  - `detail`   the roomy right pane of the desktop two-pane page
 *
 * Bills are grouped by budget, each group carrying its OWN subtotal; budget
 * amounts are never summed together. Group headers and rows deep-link into the
 * relevant budget planner.
 */

import { format, parseISO } from 'date-fns';
import type { BillDueDigestData } from '@my-eb-app/shared/schemas';
import { useNavigation } from '@/core/hooks/useNavigation';
import {
  formatCents,
  groupBillsByBudget,
} from '../utils/notificationPresentation';
import './NotificationBillBreakdown.scss';

interface NotificationBillBreakdownProps {
  bills: BillDueDigestData['bills'];
  /** `compact` for the mobile row/dialog, `detail` for the desktop pane. */
  variant?: 'compact' | 'detail';
}

const NotificationBillBreakdown: React.FC<NotificationBillBreakdownProps> = ({
  bills,
  variant = 'compact',
}) => {
  const { navigate } = useNavigation();
  const groups = groupBillsByBudget(bills);

  const goToBudget = (budgetId: string) => {
    navigate(`/tracker/budget/${budgetId}/planner`);
  };

  // Deep-link to the specific occurrence so the planner selects and scrolls to
  // that row (PlannerPage resolves itemId + dueDate to the matching event).
  const goToBill = (bill: BillDueDigestData['bills'][number]) => {
    navigate(
      `/tracker/budget/${bill.budgetId}/planner?itemId=${bill.itemId}&dueDate=${bill.dueDate}`,
    );
  };

  return (
    <div
      className={`bill-digest${variant === 'detail' ? ' bill-digest--detail' : ''}`}
    >
      {groups.map((group) => (
        <div className="bill-digest-group" key={group.budgetId}>
          <button
            type="button"
            className="bill-digest-group-header"
            onClick={(e) => {
              e.stopPropagation();
              goToBudget(group.budgetId);
            }}
          >
            <span className="bill-digest-budget-name">{group.budgetName}</span>
            <span className="bill-digest-budget-total">
              {formatCents(group.total)}
            </span>
          </button>
          <ul className="bill-digest-list">
            {group.bills.map((bill) => (
              <li key={`${bill.itemId}-${bill.dueDate}`}>
                <button
                  type="button"
                  className="bill-digest-row"
                  onClick={(e) => {
                    e.stopPropagation();
                    goToBill(bill);
                  }}
                >
                  <span className="bill-digest-name">{bill.itemName}</span>
                  <span className="bill-digest-due">
                    {format(parseISO(bill.dueDate), 'MMM d')}
                  </span>
                  <span className="bill-digest-amount">
                    {formatCents(bill.amount)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
};

export default NotificationBillBreakdown;
